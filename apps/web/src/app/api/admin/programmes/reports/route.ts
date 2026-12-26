// GET /api/admin/programmes/reports -- the programme report as a CSV (spec 172,
// R7: AR-02): the rows of /admin/programmes/reports, for the same ?programme=
// &cohort= &district= &zone= filters, so the file is what the page shows.
// Programme admins and super admins; audited with the filters it was cut by;
// a byte order mark so Excel reads Hindi and Bhoti names as UTF-8.

import { db } from "@gml/db";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { programmeReport, reportFilter, shown } from "@/lib/programmes/reports";
import { csvDownload } from "@/lib/teaching/csv";

export const dynamic = "force-dynamic";

const FIELDS = [
  "programme",
  "cohort",
  "phase",
  "enrolments_active",
  "enrolments_paused",
  "enrolments_withdrawn",
  "enrolments_completed",
  "enrolments_not_completed",
  "sessions_held",
  "attended",
  "possible",
  "certificate_tasks_done",
  "certificate_tasks",
  "phase_not_started",
  "phase_in_progress",
  "phase_completed",
  "phase_incomplete",
  "phase_exempt",
];

export async function GET(req: Request) {
  const gate = await requireApiRole(["programme_admin", "super_admin"]);
  if (gate.response) return gate.response;
  const limited = await apiRateLimit("programme-reports", gate.session.user.id, 30, 10 * 60_000);
  if (limited) return limited;
  const q = new URL(req.url).searchParams;
  const filter = reportFilter({
    programme: q.get("programme") ?? undefined,
    cohort: q.get("cohort") ?? undefined,
    district: q.get("district") ?? undefined,
    zone: q.get("zone") ?? undefined,
  });

  const rows = await programmeReport(db, filter);
  // Blank where the page shows "—" (lib/programmes/reports.ts shown), so every column adds up.
  const data = shown(rows).map(({ row: r, cohort, sessions, phase }) => {
    const n = (v: number, on: boolean) => (on ? String(v) : "");
    return {
      programme: r.programme,
      cohort: r.cohort,
      phase: r.phase ?? "",
      enrolments_active: n(r.enrolments.active, cohort),
      enrolments_paused: n(r.enrolments.paused, cohort),
      enrolments_withdrawn: n(r.enrolments.withdrawn, cohort),
      enrolments_completed: n(r.enrolments.completed, cohort),
      enrolments_not_completed: n(r.enrolments.not_completed, cohort),
      sessions_held: n(r.sessionsHeld, sessions),
      attended: n(r.attended, sessions),
      possible: n(r.possible, sessions),
      certificate_tasks_done: n(r.tasksDone, cohort),
      certificate_tasks: n(r.tasksRequired, cohort),
      phase_not_started: n(r.phaseStatus.not_started, phase),
      phase_in_progress: n(r.phaseStatus.in_progress, phase),
      phase_completed: n(r.phaseStatus.completed, phase),
      phase_incomplete: n(r.phaseStatus.incomplete, phase),
      phase_exempt: n(r.phaseStatus.exempt, phase),
    };
  });
  await recordAudit({
    action: "programme_report.exported",
    entityType: "programme_report",
    userId: gate.session.user.id,
    metadata: { rowCount: data.length, ...filter },
  });
  return csvDownload("programme-report.csv", FIELDS, data);
}
