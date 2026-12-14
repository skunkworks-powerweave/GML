// Committed fixtures for the MEL behaviour tests (survey, windows, dashboard).
//
// People are real rows on the app's own pool; every row is removed again by
// `finish`. The evidence and survey tables refuse DELETE by design, so cleanup
// runs in session_replication_role = replica on the test's own connection
// (triggers off for that connection only, and reset at the end). audit_log is
// append-only and stays, tagged by entity.

import type { Client } from "pg";
import { tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";

export const ASCEND = "00000000-0000-0000-0000-000000000102";
export const QUESTION_IDS = Array.from({ length: 15 }, (_, i) => `Q${i + 1}`);
export const allAnswers = (value = 3) => Object.fromEntries(QUESTION_IDS.map((q) => [q, value]));

export type Person = { user: string; participant: string; enrolment: string; cohort: string; name: string };

export async function melWorld(c: Client, label: string) {
  const t = tag(label);
  const f: Fixture = fixture(c, t);
  f.defer("RESET session_replication_role", []);
  let n = 0;
  const cohort = async (name = "main", extra: Record<string, unknown> = {}) => {
    const id = await f.row("cohorts", { programme_id: ASCEND, code: `${name.slice(0, 3)}${++n}${t.slice(-8)}`.slice(0, 24), label: `Cohort ${name} ${t}`, ...extra });
    // Windows made through the lib are not registered by f.row: go with their cohort.
    f.defer(`DELETE FROM ascend_survey_windows WHERE cohort_id = $1`, [id]);
    return id;
  };
  const defaultCohort = await cohort("main");

  const person = async (
    name: string,
    opts: { enrol?: boolean; cohortId?: string; role?: string; district?: string | null; zone?: string | null; profile?: Record<string, unknown> } = {},
  ): Promise<Person> => {
    const user = await f.user(opts.role ?? "member", name);
    await c.query(`UPDATE users SET email = $2, name = $3 WHERE id = $1`, [user, `${name}.${t}@example.test`, `${name} Person ${t}`]);
    const participant = await f.row("ascend_participants", { full_name: `${name} Person ${t}`, institution_kind: "na", user_id: user, ...(opts.profile ?? {}) });
    const cohortId = opts.cohortId ?? defaultCohort;
    const enrolment = opts.enrol === false ? "" : await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohortId, ascend_participant_id: participant });
    // Registered after the enrolment, so they run before its delete (their subqueries need it); the answers last-registered so they go before their responses.
    f.defer(`DELETE FROM ascend_survey_responses WHERE enrolment_id IN (SELECT id FROM programme_enrolments WHERE ascend_participant_id = $1)`, [participant]);
    f.defer(`DELETE FROM ascend_survey_answers WHERE response_id IN (SELECT r.id FROM ascend_survey_responses r JOIN programme_enrolments e ON e.id = r.enrolment_id WHERE e.ascend_participant_id = $1)`, [participant]);
    f.defer(`DELETE FROM ascend_consent_submissions WHERE participant_id = $1`, [participant]);
    f.defer(`UPDATE consent_documents SET supersedes_id = NULL WHERE participant_id = $1`, [participant]);
    f.defer(`DELETE FROM consent_documents WHERE participant_id = $1`, [participant]);
    return { user, participant, enrolment, cohort: cohortId, name: `${name} Person ${t}` };
  };

  /** A paper consent form on file with `status` (received or verified). */
  let k = 0;
  const consent = async (p: Person, status: "received" | "verified" | "rejected" = "received") => {
    const file = await f.row("files", { bucket: "documents", object_key: `consent/${t}/${++k}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
    const reviewed = status === "received" ? {} : { reviewed_at: new Date().toISOString() };
    return f.row("consent_documents", { participant_id: p.participant, programme_id: ASCEND, file_id: file, status, ...reviewed });
  };

  /** A window row, as an administrator would leave it (the lib's setWindow is tested separately). */
  const openWindow = async (cohortId: string, kind: "baseline" | "endline", extra: Record<string, unknown> = {}) =>
    f.row("ascend_survey_windows", { programme_id: ASCEND, cohort_id: cohortId, kind, status: "open", ...extra });

  const finish = async () => {
    f.defer("SET session_replication_role = replica", []);
    await f.cleanup();
  };
  return { t, f, c, cohort: defaultCohort, newCohort: cohort, person, consent, openWindow, finish };
}
