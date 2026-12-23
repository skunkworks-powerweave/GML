// GET /api/admin/programmes/workbook/export -- the workbook progress list as a CSV (spec 174; plan E7), for the
// same ?cohort= &module= &district= &zone= the progress page applied. One row for each enrolment and activity:
// the reference (the enrolment id), the participant's name, place, the activity, its state and its dates. No
// answer, note, feedback, exemption reason, phone or email.
//
// Programme admins and super admins only; a filter it does not recognise is a 400, not "everyone"; audited with
// the filters and the row count, and refused (503) when that audit row cannot be written. Every cell goes through
// the shared formula-injection escaping.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { csvDownload } from "@/lib/teaching/csv";
import { filterQuery, progressFilter, progressRows } from "@/lib/workbook/metrics";

export const dynamic = "force-dynamic";

const FILTER_KEYS = ["cohort", "module", "district", "zone"];
const FIELDS = ["enrolment_ref", "participant_name", "cohort", "district", "zone", "enrolment_status", "module_code", "activity_code", "activity_title", "version_no", "required", "state", "submitted_on", "due_on", "overdue"];

export async function GET(req: Request) {
  const gate = await requireApiRole(["programme_admin", "super_admin"]);
  if (gate.response) return gate.response;
  const limited = await apiRateLimit("workbook-export", gate.session.user.id, 30, 10 * 60_000);
  if (limited) return limited;
  const q = new URL(req.url).searchParams;
  // A mistyped name would be ignored and export everyone: refuse it.
  const raw: Record<string, string | string[]> = {};
  for (const k of new Set(q.keys())) {
    if (!FILTER_KEYS.includes(k)) return NextResponse.json({ error: "invalid_filter", param: "unknown" }, { status: 400 });
    raw[k] = q.getAll(k).length > 1 ? q.getAll(k) : q.get(k)!;
  }
  const { ok, filter } = progressFilter(raw);
  if (!ok) return NextResponse.json({ error: "invalid_filter" }, { status: 400 });

  const data = (await progressRows(db, filter)).map((r) => ({
    enrolment_ref: r.enrolmentId,
    participant_name: r.name,
    cohort: r.cohort,
    district: r.district ?? "",
    zone: r.zone ?? "",
    enrolment_status: r.enrolmentStatus,
    module_code: r.moduleCode,
    activity_code: r.activityCode,
    activity_title: r.title.en,
    version_no: String(r.versionNo),
    required: r.required ? "yes" : "no",
    state: r.state,
    submitted_on: r.submittedOn ?? "",
    due_on: r.dueOn ?? "",
    overdue: r.overdue ? "yes" : "no",
  }));
  // FAIL CLOSED: a file with names leaves only if it was recorded.
  const audited = await recordAudit({
    action: "workbook.progress_export",
    entityType: "workbook_progress_export",
    userId: gate.session.user.id,
    metadata: { rows: data.length, filters: Object.fromEntries(filterQuery(filter)) },
  });
  if (!audited) return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  return csvDownload("ascend-workbook-progress.csv", FIELDS, data);
}
