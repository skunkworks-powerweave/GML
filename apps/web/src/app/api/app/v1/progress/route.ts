// Workbook progress for administrators, read only: the figures of
// /admin/programmes/workbook/progress (lib/workbook/metrics.ts) and, for one
// cohort, its attendance totals. Counts only: no person leaves the server.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import type { ProgressResponse } from "@gml/shared/api-contracts/app/ascend";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { cohortProgress } from "@/lib/programmes/progress";
import { ascendCohorts } from "@/lib/workbook/admin-view";
import { enrolmentCounts, progressFilter, progressRows, summarise } from "@/lib/workbook/metrics";
import { answered } from "../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const gate = await requireApiRole(["programme_admin", "super_admin"], request);
  if (gate.response) return gate.response;
  const limited = await apiRateLimit("app-progress", gate.session.user.id, 30, 60_000);
  if (limited) return limited;

  return answered("progress", async () => {
    const { filter } = progressFilter({ cohort: new URL(request.url).searchParams.get("cohort") ?? undefined });
    const [cohorts, rows, beside, attendance] = await Promise.all([
      ascendCohorts(db),
      progressRows(db, filter),
      enrolmentCounts(db, filter),
      filter.cohortId ? cohortProgress(db, filter.cohortId) : null,
    ]);
    const s = summarise(rows);
    const body: ProgressResponse = {
      cohorts: cohorts.map((c) => ({ id: c.id, label: c.label })),
      cohortId: filter.cohortId,
      enrolments: s.enrolments,
      people: s.people,
      withdrawn: beside.withdrawn,
      completedEnrolments: beside.completed,
      total: s.total,
      modules: s.modules.map((m) => ({ code: m.code, title: m.title, of: m.of, completed: m.completed })),
      activities: s.activities.map((a) => ({ id: a.activityId, code: a.activityCode, title: a.title, reviewed: a.reviewed, figures: a.figures })),
      sessions: attendance && { held: attendance.totals.sessions.held, attended: attendance.totals.attended, possible: attendance.totals.possible },
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
