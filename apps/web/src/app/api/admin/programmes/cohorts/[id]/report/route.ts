// GET /api/admin/programmes/cohorts/[id]/report -- one cohort's standing as a
// CSV (spec 172, R7: AR-02): each enrolment by name with its status, sessions
// attended of those held, minutes, phases, consent and required tasks -- the
// same figures as the cohort page (lib/programmes/progress.ts, completion.ts),
// so the two always agree. Programme admins and super admins; audited; a byte
// order mark so Excel reads Hindi and Bhoti names as UTF-8.
//
// The columns after `required_tasks` came later and are appended, so a file
// read by its first columns still reads (AP-H, AP-J): her designation, then
// her completion rule as the page shows it first -- the closing rule that
// holds her completion, else the active closing rule, else the first -- with
// its figures, what is still needed, and when and how it was
// completed (else an administrator's completion under no rule). Her other
// rules' completions follow the date as `label: date`.

import { NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db } from "@gml/db";
import { ascendParticipants, cohorts } from "@gml/db/schema";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { completionStatus, requiredTasks } from "@/lib/programmes/completion";
import { cohortProgress } from "@/lib/programmes/progress";
import { csvDownload } from "@/lib/teaching/csv";

export const dynamic = "force-dynamic";

const FIELDS = [
  "name",
  "status",
  "sessions_held",
  "attended",
  "absent",
  "excused",
  "unmarked",
  "minutes_attended",
  "phases",
  "consent",
  "required_tasks_done",
  "required_tasks",
  "designation",
  "completion_rule",
  "required_sessions",
  "required_sessions_attended",
  "required_attendance_pct",
  "required_phases_done",
  "required_phases",
  "required_tasks_approved",
  "required_tasks_rule",
  "outstanding",
  "completed_on",
  "completion_method",
];

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireApiRole(["programme_admin", "super_admin"]);
  if (gate.response) return gate.response;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const limited = await apiRateLimit("programme-report", gate.session.user.id, 30, 10 * 60_000);
  if (limited) return limited;
  const [cohort] = await db.select({ code: cohorts.code }).from(cohorts).where(eq(cohorts.id, id)).limit(1);
  if (!cohort) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // One clock, as on the page.
  const now = new Date();
  const progress = await cohortProgress(db, id, now);
  const enrolmentIds = progress.enrolments.map((e) => e.enrolmentId);
  const tasks = await requiredTasks(db, enrolmentIds);
  const completion = await completionStatus(db, enrolmentIds, now);
  const participantIds = progress.enrolments.flatMap((e) => (e.participantId ? [e.participantId] : []));
  const designations = new Map(
    participantIds.length
      ? (
          await db
            .select({ id: ascendParticipants.id, designation: ascendParticipants.designation })
            .from(ascendParticipants)
            .where(inArray(ascendParticipants.id, participantIds))
        ).map((p) => [p.id, p.designation])
      : [],
  );
  const data = progress.enrolments.map((e) => {
    const status = completion.get(e.enrolmentId);
    const rules = status?.rules ?? [];
    // The closing rule that holds her completion, else the active one, else the first (completionStatus's order).
    const rule = rules[0];
    const record = rule?.completion ?? status?.noRule;
    const cycles = rules.filter((r) => r !== rule && r.completion).map((r) => `${r.label}: ${r.completion!.completedOn}`);
    return {
      name: e.name,
      status: e.status,
      sessions_held: String(e.sessions.held),
      attended: String(e.attended),
      absent: String(e.absent),
      excused: String(e.excused),
      unmarked: String(e.unmarked),
      minutes_attended: String(e.minutesAttended),
      phases: e.phases.map((p) => `${p.label}: ${p.status}`).join("; "),
      consent: e.consent.state,
      required_tasks_done: String(tasks.get(e.enrolmentId)?.done ?? 0),
      required_tasks: String(tasks.get(e.enrolmentId)?.required ?? 0),
      designation: (e.participantId ? designations.get(e.participantId) : null) ?? "",
      completion_rule: rule?.label ?? "",
      required_sessions: rule ? String(rule.sessions.required) : "",
      required_sessions_attended: rule ? String(rule.sessions.attended) : "",
      required_attendance_pct: rule ? String(rule.minAttendancePct) : "",
      required_phases_done: rule ? String(rule.phases.done) : "",
      required_phases: rule ? String(rule.phases.required) : "",
      required_tasks_approved: rule ? String(rule.tasks.done) : "",
      required_tasks_rule: rule ? String(rule.tasks.required) : "",
      outstanding: rule ? [...rule.phases.missing, ...rule.tasks.missing].join("; ") : "",
      completed_on: [record?.completedOn, ...cycles].filter(Boolean).join("; "),
      completion_method: record?.method ?? "",
    };
  });
  await recordAudit({
    action: "programme.report_exported",
    entityType: "cohort",
    entityId: id,
    userId: gate.session.user.id,
    metadata: { rowCount: data.length },
  });
  return csvDownload(`cohort-${cohort.code.replace(/[^\w-]+/g, "_")}-report.csv`, FIELDS, data);
}
