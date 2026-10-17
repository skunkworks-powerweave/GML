// GET /api/admin/programmes/cohorts/[id]/report -- one cohort's standing as a
// CSV (spec 172, R7: AR-02): each enrolment by name with its status, sessions
// attended of those held, minutes, phases, consent and required tasks -- the
// same figures as the cohort page (lib/programmes/progress.ts, completion.ts),
// so the two always agree. Programme admins and super admins; audited; a byte
// order mark so Excel reads Hindi and Bhoti names as UTF-8.

import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { cohorts } from "@gml/db/schema";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { requiredTasks } from "@/lib/programmes/completion";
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

  const progress = await cohortProgress(db, id);
  const tasks = await requiredTasks(db, progress.enrolments.map((e) => e.enrolmentId));
  const data = progress.enrolments.map((e) => ({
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
  }));
  await recordAudit({
    action: "programme.report_exported",
    entityType: "cohort",
    entityId: id,
    userId: gate.session.user.id,
    metadata: { rowCount: data.length },
  });
  return csvDownload(`cohort-${cohort.code.replace(/[^\w-]+/g, "_")}-report.csv`, FIELDS, data);
}
