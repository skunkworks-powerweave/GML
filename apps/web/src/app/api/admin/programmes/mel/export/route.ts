// GET /api/admin/programmes/mel/export -- the MEL data as a CSV (MEL M5), for the
// same ?cohort= &district= &zone= &consent= &baseline= &endline= filters the
// dashboard applied, so the file is what the page counted. Two sets:
//
//   ?set=responses  one row per SUBMITTED questionnaire: the reference
//                   (the enrolment id), the participant's name, cohort, district, zone,
//                   baseline or endline, the instrument version, when it was
//                   submitted, and the fifteen answers 1-5. Nobody whose
//                   consent is withdrawn or erased appears
//   ?set=tracking   one row per enrolment: the same reference and name, place,
//                   her enrolment status, consent state, each questionnaire's state,
//                   and the counts of the page's line (lib/mel/dashboard.ts trackingLines)
//
// The name is the one the dashboard page already shows these administrators.
// Neither file carries a phone, email, signature, consent text or document.
// Programme admins and super admins only; GET only (anything else is 405);
// a filter it does not recognise is a 400, not "everyone"; audited AFTER the
// rows are read, with the set, the filters and the row count, and refused (503)
// when that audit row cannot be written. Every cell goes through the shared formula-injection escaping.

import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { QUESTION_IDS } from "@gml/shared/mel/questionnaire";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { filterQuery, melFilterStrict, responseExport, trackingLines, trackingRows, type TrackingLine } from "@/lib/mel/dashboard";
import { csvDownload } from "@/lib/teaching/csv";

export const dynamic = "force-dynamic";

const FILTER_KEYS = ["cohort", "district", "zone", "consent", "baseline", "endline"];
const RESPONSE_FIELDS = ["participant_ref", "participant_name", "cohort", "district", "zone", "questionnaire", "version", "submitted_at", ...QUESTION_IDS];
const TRACKING_FIELDS = ["participant_ref", "participant_name", "cohort", "district", "zone", "enrolment_status", "consent", "baseline", "baseline_submitted_at", "endline", "endline_submitted_at",
  "login_used", "attendance_present", "attendance_late", "attendance_absent", "attendance_excused", "sessions_cancelled", "tasks_done", "tasks_assigned", "tasks_reviewed", "quizzes_taken", "quizzes_passed"];

function lineCells({ loginUsed, attendance: a, tasks, quiz }: TrackingLine): Record<string, string> {
  return {
    login_used: loginUsed ? "yes" : "no",
    attendance_present: String(a.present),
    attendance_late: String(a.late),
    attendance_absent: String(a.absent),
    attendance_excused: String(a.excused),
    sessions_cancelled: String(a.cancelled),
    tasks_done: String(tasks?.done ?? ""),
    tasks_assigned: String(tasks?.assigned ?? ""),
    tasks_reviewed: String(tasks?.reviewed ?? ""),
    quizzes_taken: String(quiz.taken),
    quizzes_passed: String(quiz.passed),
  };
}

export async function GET(req: Request) {
  const gate = await requireApiRole(["programme_admin", "super_admin"]);
  if (gate.response) return gate.response;
  const limited = await apiRateLimit("mel-export", gate.session.user.id, 30, 10 * 60_000);
  if (limited) return limited;
  const q = new URL(req.url).searchParams;
  // A filter value it does not recognise is refused, never read as "everything" (melFilterStrict).
  // A parameter name it does not know (a mistyped "Cohort=", "cohort_id=") would be ignored and export everyone: refuse that too.
  const raw: Record<string, string | string[]> = {};
  for (const k of new Set(q.keys())) {
    if (k !== "set" && !FILTER_KEYS.includes(k)) return NextResponse.json({ error: "invalid_filter", param: "unknown" }, { status: 400 });
    raw[k] = q.getAll(k).length > 1 ? q.getAll(k) : q.get(k)!;
  }
  const parsed = melFilterStrict(raw);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_filter", param: parsed.param }, { status: 400 });
  const filter = parsed.filter;
  const set = q.get("set") === "tracking" ? "tracking" : "responses";

  let data: Array<Record<string, string>>;
  if (set === "responses") {
    data = (await responseExport(db, filter)).map((r) => ({
      participant_ref: r.ref,
      participant_name: r.name,
      cohort: r.cohort,
      district: r.district,
      zone: r.zone,
      questionnaire: r.kind,
      version: r.version,
      submitted_at: r.submittedAt,
      ...Object.fromEntries(QUESTION_IDS.map((id) => [id, String(r.answers[id] ?? "")])),
    }));
  } else {
    const rows = await trackingRows(db, filter);
    const lines = await trackingLines(db, filter, rows);
    data = rows.map((r) => ({
      participant_ref: r.enrolmentId,
      participant_name: r.name,
      cohort: r.cohort,
      district: r.district ?? "",
      zone: r.zone ?? "",
      enrolment_status: r.enrolmentStatus,
      consent: r.consent,
      baseline: r.baseline,
      baseline_submitted_at: r.baselineAt?.toISOString().slice(0, 10) ?? "",
      endline: r.endline,
      endline_submitted_at: r.endlineAt?.toISOString().slice(0, 10) ?? "",
      ...lineCells(lines.get(r.enrolmentId)!),
    }));
  }
  // FAIL CLOSED: the file leaves only if the audit row was written. recordAudit never throws
  // and answers false when the insert failed; a named-data export with no record is refused.
  const audited = await recordAudit({
    action: "mel.export",
    entityType: "ascend_mel_export",
    userId: gate.session.user.id,
    metadata: { set, rows: data.length, filters: Object.fromEntries(filterQuery(filter)) },
  });
  if (!audited) return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  return csvDownload(`ascend-mel-${set}.csv`, set === "responses" ? RESPONSE_FIELDS : TRACKING_FIELDS, data);
}
