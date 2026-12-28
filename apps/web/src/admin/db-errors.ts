// A database refusal, in one sentence an administrator can act on, naming the
// FIELD it is about -- never the driver's own text.
//
// The grid's create and update, and the CSV import, returned
// `Insert failed: ${String(err)}` / `bulk_insert failed: ...`: constraint and
// table names ("duplicate key value violates unique constraint
// \"schools_code_unique\"") on a page programme_admin can reach, and nothing
// that says which column of which row to fix. deleteRowAction already refused
// to show raw driver text; this is the same rule for writes.
//
// Postgres puts the offending column in the error's `detail` ("Key
// (code)=(GPS-CHU) already exists.", "Key (zone_id)=(...) is not present in
// table \"zones\".") or `column`; it is mapped back to the form's field name.
// The sentence is in the viewer's language (adminData.dbError).

import { getTableColumns } from "drizzle-orm";
import { lookupOwn } from "@/lib/lookup";
import type { Translate } from "./labels";
import type { AdminEntity } from "./types";

type PgError = { code?: string; detail?: string; column?: string; constraint?: string; message?: string };

/**
 * Constraints that name the rule broken: constraint -> adminData message key (a
 * sentence of its own). The unique keys that only make a composite foreign key
 * possible (`*_id_user_uq` and the like) cannot be broken and are not here; a
 * plain duplicate (a certificate number, a State's name) is the generic
 * "field: a row with this value already exists".
 */
export const CONSTRAINT_MESSAGES: Record<string, string> = {
  teacher_postings_no_overlap: "dbError.postingOverlap",
  teacher_postings_one_open_uq: "dbError.postingOneOpen",
  teacher_postings_years_check: "dbError.postingYears",
  // Migration 0055: a practice quiz has no cap on tries and no clock.
  quizzes_practice_unlimited: "dbError.quizPracticeLimited",
  // Migration 0047: certifications, programme staff, session duties, observations, sessions, attendance.
  certifications_kind_check: "dbError.certificationKind",
  certifications_teacher_check: "dbError.certificationTeacher",
  certifications_dates_check: "dbError.certificationDates",
  certifications_revoke_check: "dbError.revokeNeedsReason",
  certifications_live_uq: "dbError.certificationLive",
  programme_staff_role_check: "dbError.staffRoleUnknown",
  programme_staff_engagement_check: "dbError.staffEngagementUnknown",
  programme_staff_certified_check: "dbError.staffNeedsCertification",
  programme_staff_dates_check: "dbError.staffDates",
  programme_staff_revoke_check: "dbError.revokeNeedsReason",
  programme_staff_cohort_fk: "dbError.staffCohort",
  programme_staff_certification_fk: "dbError.staffCertificationPerson",
  session_staff_responsibility_check: "dbError.dutyUnknown",
  session_staff_removal_check: "dbError.removalNeedsReason",
  session_staff_programme_staff_fk: "dbError.dutyRolePerson",
  session_staff_live_uq: "dbError.dutyAlreadyOnSession",
  training_observations_status_check: "dbError.observationStatus",
  training_observations_distinct_check: "dbError.observationDistinct",
  training_observations_submitted_check: "dbError.observationSubmittedAt",
  training_observations_pair_uq: "dbError.observationPair",
  training_observations_observer_fk: "dbError.observationStaffed",
  training_observations_observed_fk: "dbError.observationStaffed",
  rtt_sessions_programme_shape: "dbError.sessionShape",
  rtt_sessions_status_check: "dbError.sessionStatus",
  rtt_sessions_cancel_check: "dbError.sessionCancel",
  rtt_sessions_cohort_fk: "dbError.sessionCohort",
  rtt_sessions_phase_fk: "dbError.sessionPhase",
  rtt_attendance_one_participant: "dbError.attendanceOneParticipant",
  rtt_attendance_minutes_check: "dbError.attendanceMinutes",
  rtt_attendance_session_enrolment_uq: "dbError.attendanceEnrolmentTwice",
  // Migration 0048: ASCEND participants, consent, enrolments of participants.
  ascend_participants_institution_shape: "dbError.participantShape",
  ascend_participants_place_check: "dbError.participantPlace",
  ascend_participants_years_check: "dbError.participantYears",
  ascend_participants_language_check: "dbError.participantLanguage",
  ascend_participants_kind_check: "dbError.participantKind",
  ascend_participants_user_uq: "dbError.participantLoginTaken",
  // _post/033 (spec 175): raised by triggers under their own names.
  ascend_login_fixed: "dbError.participantLoginFixed",
  ascend_access_id_kept: "dbError.participantUsernameKept",
  ascend_participants_school_fk: "dbError.participantSchoolZone",
  ascend_participants_zone_fk: "dbError.participantZoneDistrict",
  ascend_participants_district_fk: "dbError.participantDistrictState",
  consent_documents_status_check: "dbError.consentStatus",
  consent_documents_reviewed_check: "dbError.consentReviewed",
  consent_documents_withdrawn_check: "dbError.consentWithdrawn",
  consent_documents_erased_check: "dbError.consentErased",
  consent_documents_current_uq: "dbError.consentCurrent",
  consent_documents_supersedes_fk: "dbError.consentSupersedes",
  consent_documents_file_id_unique: "dbError.consentFileUsed",
  programme_enrolments_participant_check: "dbError.enrolmentParticipant",
  programme_enrolments_cohort_participant_uq: "dbError.enrolmentParticipantCohort",
  programme_enrolments_open_participant_uq: "dbError.enrolmentParticipantOpen",
  // Migration 0051: the reviewer flag, ASCEND designations, completion rules and the records they write.
  programme_staff_reviews_check: "dbError.staffReviewsRole",
  ascend_participants_designation_check: "dbError.participantDesignation",
  completion_rules_rtt_cycle_check: "dbError.completionRttCycle",
  completion_rules_programme_label_uq: "dbError.completionRuleLabel",
  completion_rules_pct_check: "dbError.completionRulePct",
  completion_rules_cohort_fk: "dbError.sessionCohort",
  completion_rule_items_one_kind: "dbError.completionItemOneKind",
  completion_rule_items_phase_uq: "dbError.completionItemTwice",
  completion_rule_items_assignment_uq: "dbError.completionItemTwice",
  completion_rule_items_session_uq: "dbError.completionItemTwice",
  // Raised by a wrong-programme insert and by deleting a phase, task or session a rule lists. The rule's key
  // (rule_fk) is raised only when a rule's programme is changed while it lists items: an item takes its
  // programme from its rule on every grid and CSV write (PLAN L-10; entities/completion-rule-items.ts).
  completion_rule_items_rule_fk: "dbError.completionItemLink",
  completion_rule_items_phase_fk: "dbError.completionItemLink",
  completion_rule_items_assignment_fk: "dbError.completionItemLink",
  completion_rule_items_session_fk: "dbError.completionItemLink",
  enrolment_completions_enrolment_fk: "dbError.enrolmentHasCompletion",
  // _post/030 (spec 174): a constraint trigger, so it is catalogued like a constraint.
  workbook_assignment_agrees: "dbError.workbookTask",
};

/**
 * The rules _post/019's triggers hold, raised under one constraint name for
 * several reasons. The reason is the trigger's own English text, matched here
 * as a pattern (so it is not mistaken for interface copy) and never shown:
 * each is said in the viewer's language, and an unlisted one falls back to the
 * rule's general sentence.
 */
export const TRIGGER_RULES: Record<string, { fallback: string; reasons: ReadonlyArray<readonly [RegExp, string]> }> = {
  quiz_programme_approved: { fallback: "dbError.quizNotApproved", reasons: [] },
  session_staff_consistent: {
    fallback: "dbError.dutyRefused",
    reasons: [
      [/the session is cancelled/, "dbError.dutySessionCancelled"],
      [/in another programme/, "dbError.dutyOtherProgramme"],
      [/for another cohort/, "dbError.dutyOtherCohort"],
      // Before the role's: "the certification is not live on the session date" contains it.
      [/certification is not live/, "dbError.dutyCertificationNotLive"],
      [/not live on the session date/, "dbError.dutyRoleNotLive"],
      [/does not fit the role/, "dbError.dutyDoesNotFit"],
      [/login is not active/, "dbError.dutyLoginInactive"],
      [/remove the duty first/, "dbError.dutyKeepsRoleScheduled"],
      [/adjust the staffing first/, "dbError.dutyKeepsSessionStaffed"],
    ],
  },
  programme_staff_certified: {
    fallback: "dbError.staffCertificationLive",
    reasons: [[/starts before it was awarded/, "dbError.staffStartsBeforeAward"]],
  },
  certification_teacher_matches: { fallback: "dbError.certificationTeacherMatches", reasons: [] },
  rtt_attendance_consistent: {
    fallback: "dbError.attendanceRefused",
    reasons: [
      [/the session is cancelled/, "dbError.attendanceSessionCancelled"],
      [/is for a teacher/, "dbError.attendanceRttTeacher"],
      [/enrolment in the session/, "dbError.attendanceEnrolmentCohort"],
      [/marks on the session that no longer fit/, "dbError.attendanceSessionHasMarks"],
      [/marks of the enrolment on sessions/, "dbError.attendanceEnrolmentHasMarks"],
    ],
  },
  // _post/022: the attempts' rule, raised when an enrolment's cohort moves from under them; its other reasons keep the general sentence.
  assignment_submission_rules: {
    fallback: "dbError.check",
    reasons: [[/tasks of another cohort/, "dbError.enrolmentHasAttempts"]],
  },
  // _post/022: a task and an enrolment are fixed once records were made under them (one reason each).
  assignment_keeps_submissions: { fallback: "dbError.assignmentKeepsRules", reasons: [] },
  programme_enrolment_person_fixed: { fallback: "dbError.enrolmentHasRecords", reasons: [] },
  // _post/030 (spec 174): an enrolment with workbook records is not handed on or deleted.
  workbook_enrolment_person_fixed: { fallback: "dbError.enrolmentHasRecords", reasons: [] },
  workbook_enrolment_kept: { fallback: "dbError.workbookEnrolmentKept", reasons: [] },
  training_observation_consistent: {
    fallback: "dbError.observationRefused",
    reasons: [[/cannot change/, "dbError.observationSubmitted"]],
  },
};

/** The form field whose SQL column is `sqlName`, or the SQL name if none. */
function fieldFor(entity: AdminEntity, sqlName: string): string {
  const cols = getTableColumns(entity.table) as Record<string, { name?: string }>;
  return Object.entries(cols).find(([, c]) => c.name === sqlName)?.[0] ?? sqlName;
}

/** The columns named in a "Key (a, b)=(...)" detail. */
function keyColumns(detail: string | undefined): string[] {
  const m = detail ? /Key \(([^)]+)\)=/.exec(detail) : null;
  return m ? m[1]!.split(",").map((s) => s.trim().replace(/^"|"$/g, "")) : [];
}

/**
 * What a write error was, as the fields it names and a message key: with
 * fields, the key is the clause that follows "field: "; without, a sentence
 * of its own.
 */
function writeProblem(entity: AdminEntity, err: unknown): { fields: string[]; key: string } {
  const e = (err ?? {}) as PgError;
  const fields = () => keyColumns(e.detail).map((c) => fieldFor(entity, c));
  // A rule the database holds that is worth its own sentence (postings, training, ASCEND), before the generic ones below.
  const trigger = lookupOwn(TRIGGER_RULES, e.constraint);
  if (trigger) {
    return { fields: [], key: trigger.reasons.find(([part]) => part.test(e.message ?? ""))?.[1] ?? trigger.fallback };
  }
  const named = lookupOwn(CONSTRAINT_MESSAGES, e.constraint);
  if (named) return { fields: [], key: named };
  switch (e.code) {
    case "23505": {
      const f = fields();
      return { fields: f, key: f.length ? "dbError.duplicate" : "dbError.duplicateNoField" };
    }
    case "23503":
      return { fields: fields(), key: "dbError.missingRef" };
    case "23502":
      return e.column
        ? { fields: [fieldFor(entity, e.column)], key: "dbError.required" }
        : { fields: [], key: "dbError.requiredNoField" };
    case "23514":
      return { fields: [], key: "dbError.check" };
    case "22P02":
    case "22007":
    case "22008":
      return { fields: [], key: "dbError.format" };
    case "22001":
      return { fields: [], key: "dbError.tooLong" };
    default:
      return { fields: [], key: "dbError.unknown" };
  }
}

/**
 * `field: what is wrong`, from a Postgres error; a generic sentence for
 * anything unrecognised (the full error still goes to the server log).
 * `field` / `fieldMessage` are set when exactly one field is named, for the
 * form to show under that input.
 */
export function describeWriteError(
  t: Translate,
  entity: AdminEntity,
  err: unknown,
): { text: string; field?: string; fieldMessage?: string } {
  const { fields, key } = writeProblem(entity, err);
  const message = t(key);
  if (fields.length === 0) return { text: message };
  const text = t("fieldMessage", { field: fields.join(", "), message });
  return fields.length === 1 ? { text, field: fields[0], fieldMessage: message } : { text };
}
