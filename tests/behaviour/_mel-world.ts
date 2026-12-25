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
    f.defer(`DELETE FROM ascend_sign_in_codes WHERE participant_id = $1`, [participant]);
    f.defer(`UPDATE consent_documents SET supersedes_id = NULL WHERE participant_id = $1`, [participant]);
    f.defer(`DELETE FROM consent_documents WHERE participant_id = $1`, [participant]);
    return { user, participant, enrolment, cohort: cohortId, name: `${name} Person ${t}` };
  };

  /** A paper consent form on file with `status`; `programme` null is a general consent (not tied to a programme). */
  let k = 0;
  const consent = async (p: Person, status: "received" | "verified" | "rejected" | "withdrawn" = "received", programme: string | null = ASCEND) => {
    const file = await f.row("files", { bucket: "documents", object_key: `consent/${t}/${++k}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
    const extra = status === "received" ? {} : status === "withdrawn" ? { withdrawn_at: new Date().toISOString() } : { reviewed_at: new Date().toISOString() };
    return f.row("consent_documents", { participant_id: p.participant, programme_id: programme, file_id: file, status, ...extra });
  };

  /** A State, a district in it and two zones, for the place filters. */
  const place = async () => {
    const state = await f.row("states", { name: `State ${t}`, code: t.slice(-8) });
    const district = await f.row("districts", { name: `District ${t}`, code: t.slice(-12), state_id: state });
    const zone1 = await f.row("zones", { district_id: district, name: `Zone one ${t}` });
    const zone2 = await f.row("zones", { district_id: district, name: `Zone two ${t}` });
    return { state, district, zone1, zone2, at: (zone: string) => ({ zone_id: zone, district_id: district, state_id: state }) };
  };

  /**
   * A response of `p` for `kind`, as the app leaves it: all 15 answers `value` (or the given map) and submitted,
   * or a draft with just those answers. Straight SQL: the lib that makes real ones is tested in mel-survey.
   */
  const respond = async (p: Person, kind: "baseline" | "endline", values: number | Record<string, number>, submit = true) => {
    const { ensureInstrument } = await import("../../apps/web/src/lib/mel/instruments.ts");
    const { appDb } = await import("./_review-world.js");
    const instrument = await ensureInstrument(appDb(), "questionnaire");
    const answers = typeof values === "number" ? allAnswers(values) : values;
    const { rows } = await c.query(`INSERT INTO ascend_survey_responses (programme_id, enrolment_id, kind, instrument_id) VALUES ($1, $2, $3, $4) RETURNING id`, [ASCEND, p.enrolment, kind, instrument.id]);
    const id = rows[0].id as string;
    for (const [q, v] of Object.entries(answers)) await c.query(`INSERT INTO ascend_survey_answers (response_id, question_id, value) VALUES ($1, $2, $3)`, [id, q, v]);
    if (submit) await c.query(`UPDATE ascend_survey_responses SET status = 'submitted', submitted_at = now(), submitted_by_user_id = $2 WHERE id = $1`, [id, p.user]);
    return id;
  };

  /** A window row, as an administrator would leave it (the lib's setWindow is tested separately). */
  const openWindow = async (cohortId: string, kind: "baseline" | "endline", extra: Record<string, unknown> = {}) =>
    f.row("ascend_survey_windows", { programme_id: ASCEND, cohort_id: cohortId, kind, status: "open", ...extra });

  const finish = async () => {
    f.defer("SET session_replication_role = replica", []);
    await f.cleanup();
  };
  return { t, f, c, cohort: defaultCohort, newCohort: cohort, person, consent, place, respond, openWindow, finish };
}
