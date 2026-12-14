// GET /api/admin/programmes/mel/export -- the MEL data as a CSV (MEL M5), for the
// same ?cohort= &district= &zone= &consent= &baseline= &endline= filters the
// dashboard applied, so the file is what the page counted. Two sets:
//
//   ?set=responses  one row per SUBMITTED questionnaire: a pseudonymous
//                   reference (the enrolment id), cohort, district, zone,
//                   baseline or endline, the instrument version, when it was
//                   submitted, and the fifteen answers 1-5. Nobody whose
//                   consent is withdrawn or erased appears
//   ?set=tracking   one row per enrolment: the same reference, place, her
//                   enrolment status, consent state and each questionnaire's state
//
// Neither carries a name, phone, email, signature, consent text or document.
// Programme admins and super admins only; GET only (anything else is 405);
// audited AFTER the rows are read, with the set, the filters and the row
// count. Every cell goes through the shared formula-injection escaping.

import { db } from "@gml/db";
import { QUESTION_IDS } from "@gml/shared/mel/questionnaire";
import { apiRateLimit, requireApiRole } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { filterQuery, melFilter, responseExport, trackingRows } from "@/lib/mel/dashboard";
import { csvDownload } from "@/lib/teaching/csv";

export const dynamic = "force-dynamic";

const RESPONSE_FIELDS = ["participant_ref", "cohort", "district", "zone", "questionnaire", "version", "submitted_at", ...QUESTION_IDS];
const TRACKING_FIELDS = ["participant_ref", "cohort", "district", "zone", "enrolment_status", "consent", "baseline", "baseline_submitted_at", "endline", "endline_submitted_at"];

export async function GET(req: Request) {
  const gate = await requireApiRole(["programme_admin", "super_admin"]);
  if (gate.response) return gate.response;
  const limited = await apiRateLimit("mel-export", gate.session.user.id, 30, 10 * 60_000);
  if (limited) return limited;
  const q = new URL(req.url).searchParams;
  const filter = melFilter(Object.fromEntries(q.entries()));
  const set = q.get("set") === "tracking" ? "tracking" : "responses";

  let data: Array<Record<string, string>>;
  if (set === "responses") {
    data = (await responseExport(db, filter)).map((r) => ({
      participant_ref: r.ref,
      cohort: r.cohort,
      district: r.district,
      zone: r.zone,
      questionnaire: r.kind,
      version: r.version,
      submitted_at: r.submittedAt,
      ...Object.fromEntries(QUESTION_IDS.map((id) => [id, String(r.answers[id] ?? "")])),
    }));
  } else {
    data = (await trackingRows(db, filter)).map((r) => ({
      participant_ref: r.enrolmentId,
      cohort: r.cohort,
      district: r.district ?? "",
      zone: r.zone ?? "",
      enrolment_status: r.enrolmentStatus,
      consent: r.consent,
      baseline: r.baseline,
      baseline_submitted_at: r.baselineAt?.toISOString().slice(0, 10) ?? "",
      endline: r.endline,
      endline_submitted_at: r.endlineAt?.toISOString().slice(0, 10) ?? "",
    }));
  }
  await recordAudit({
    action: "mel.export",
    entityType: "ascend_mel_export",
    userId: gate.session.user.id,
    metadata: { set, rows: data.length, filters: Object.fromEntries(filterQuery(filter)) },
  });
  return csvDownload(`ascend-mel-${set}.csv`, set === "responses" ? RESPONSE_FIELDS : TRACKING_FIELDS, data);
}
