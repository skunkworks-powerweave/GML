// The MEL dashboard's reads (MEL M5): who has consented, who has answered the
// baseline and endline, and what the submitted answers say in aggregate.
// Pure reads taking the database as a parameter, so the behaviour suite calls
// them directly; programme_admin and super_admin only (the page and the export
// route check the role, and the SQL here never returns a signature, a consent
// payload, a document or a file).
//
// What is counted, and what is not:
//   - one row per ASCEND enrolment (withdrawn ones included, labelled), through
//     her ASCEND profile's own district and zone;
//   - consent is read the way the questionnaire's own gate reads it (survey.ts
//     currentConsent): her ASCEND consent or a general one, not superseded;
//     verified if any is verified, else received if any is received, else the
//     latest of rejected / withdrawn / erased, else none. A participant with no
//     received or verified consent is still listed, but her answers are left out
//     of every average, comparison and export: withdrawing consent stops the use
//     of what she gave (R-05);
//   - a questionnaire is not_started (no response, or a draft with no answer),
//     in_progress (a draft with answers) or submitted. Only submitted ones are
//     analysed. A participant who did not answer is MISSING, never zero: an
//     average is over those who answered, shown with how many that is;
//   - an average is shown only from MIN_CELL submitted responses, so that no one
//     person's answers can be read out of it; below that the page says so. It is
//     also hidden when one of its parts has 1 to MIN_CELL - 1 people, or two
//     figures could be subtracted to find them. The parts are the cohorts, and in
//     each cohort those who answered both, only the baseline or only the endline.
//     Averages are for all cohorts or one whole cohort; any other filter gives
//     counts only (Cycle 1, plan 13.4).
//     The CSV export is the per-response file for those authorised, with the
//     participant's name beside her reference number (never phone, email or signature);
//   - a baseline-to-endline comparison pairs the SAME enrolment's two submitted
//     responses on the SAME instrument version. Nothing here is a score, a pass
//     mark or a ranking: the numbers are the participants' own 1-5 answers;
//   - the list's line for each person (Cycle 1, P7f) is counts only: login used,
//     attendance marks of ASCEND sessions with cancelled sessions apart (no
//     percentage: GML's rule for an excused absence is open), required tasks as
//     the progress page counts them, and quizzes of the LMS.

import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { ASCEND_PROGRAMME_ID } from "@gml/db/schema";
import { QUESTIONNAIRE_VERSION, QUESTION_IDS, SECTIONS, SURVEY_KINDS, type SurveyKind } from "@gml/shared/mel/questionnaire";
import { isUuid } from "@/lib/ids";
import { notWithdrawnSince } from "@/lib/mel/consent-rule";
import { progressCounts } from "@/lib/workbook/metrics";
import type { Db } from "@/lib/visibility";

/** An average needs at least this many submitted responses to be shown. */
export const MIN_CELL = 5;
/** Rows the page lists; the counts and the export cover all of them. */
export const LIST_LIMIT = 200;

export const CONSENT_STATES = ["none", "received", "verified", "rejected", "withdrawn", "erased"] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];
export const SURVEY_STATES = ["not_started", "in_progress", "submitted"] as const;
export type SurveyState = (typeof SURVEY_STATES)[number];

export type MelFilter = {
  cohortId: string | null;
  districtId: string | null;
  zoneId: string | null;
  consent: ConsentState | null;
  baseline: SurveyState | null;
  endline: SurveyState | null;
};

/** The filter a request asks for: anything not recognised is no filter. */
export function melFilter(raw: Record<string, string | string[] | undefined>): MelFilter {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const id = (k: string) => {
    const v = one(raw[k]);
    return isUuid(v) ? v.toLowerCase() : null;
  };
  const pick = <T extends string>(k: string, set: readonly T[]) => {
    const v = one(raw[k]);
    return set.find((s) => s === v) ?? null;
  };
  return {
    cohortId: id("cohort"),
    districtId: id("district"),
    zoneId: id("zone"),
    consent: pick("consent", CONSENT_STATES),
    baseline: pick("baseline", SURVEY_STATES),
    endline: pick("endline", SURVEY_STATES),
  };
}

const FILTER_PARAMS = ["cohort", "district", "zone", "consent", "baseline", "endline"] as const;

/**
 * The filter a DOWNLOAD asks for, strictly: a value that is present and not
 * recognised (a mistyped id, an unknown state) is refused by name, never read
 * as "no filter" -- that would hand back every participant's row for a request
 * that asked for a few. A blank value is no filter, as the page's own form
 * posts one.
 */
export function melFilterStrict(raw: Record<string, string | string[] | undefined>): { ok: true; filter: MelFilter } | { ok: false; param: string } {
  const filter = melFilter(raw);
  const got: Record<(typeof FILTER_PARAMS)[number], unknown> = {
    cohort: filter.cohortId,
    district: filter.districtId,
    zone: filter.zoneId,
    consent: filter.consent,
    baseline: filter.baseline,
    endline: filter.endline,
  };
  for (const p of FILTER_PARAMS) {
    const v = Array.isArray(raw[p]) ? raw[p]![0] : raw[p];
    if (typeof v === "string" && v !== "" && got[p] === null) return { ok: false, param: p };
    // A repeated parameter is ambiguous: refuse it rather than choose one.
    if (Array.isArray(raw[p]) && raw[p]!.length > 1) return { ok: false, param: p };
  }
  return { ok: true, filter };
}

/** The filter as the query string that reproduces it (page links, export links, the audit row). */
export function filterQuery(f: MelFilter): URLSearchParams {
  const q = new URLSearchParams();
  if (f.cohortId) q.set("cohort", f.cohortId);
  if (f.districtId) q.set("district", f.districtId);
  if (f.zoneId) q.set("zone", f.zoneId);
  if (f.consent) q.set("consent", f.consent);
  if (f.baseline) q.set("baseline", f.baseline);
  if (f.endline) q.set("endline", f.endline);
  return q;
}

export type TrackingRow = {
  enrolmentId: string;
  participantId: string;
  name: string;
  cohortId: string;
  cohort: string;
  district: string | null;
  zone: string | null;
  enrolmentStatus: string;
  consent: ConsentState;
  baseline: SurveyState;
  endline: SurveyState;
  baselineAt: Date | null;
  endlineAt: Date | null;
};

/** The filtered enrolments with their states, as a CTE body: the one definition every read below shares. */
function base(f: MelFilter): SQL {
  const where: SQL[] = [sql`true`];
  if (f.cohortId) where.push(sql`t.cohort_id = ${f.cohortId}`);
  if (f.districtId) where.push(sql`t.district_id = ${f.districtId}`);
  if (f.zoneId) where.push(sql`t.zone_id = ${f.zoneId}`);
  if (f.consent) where.push(sql`t.consent = ${f.consent}`);
  if (f.baseline) where.push(sql`t.baseline = ${f.baseline}`);
  if (f.endline) where.push(sql`t.endline = ${f.endline}`);
  const state = (kind: string) => sql`CASE WHEN ${sql.raw(kind)}.status = 'submitted' THEN 'submitted' WHEN ${sql.raw(kind)}.answered > 0 THEN 'in_progress' ELSE 'not_started' END`;
  return sql`
    SELECT * FROM (
      SELECT pe.id AS enrolment_id, ap.id AS participant_id, ap.full_name AS name,
             c.id AS cohort_id, c.label AS cohort, d.id AS district_id, d.name AS district, z.id AS zone_id, z.name AS zone,
             pe.status AS enrolment_status,
             coalesce(cd.status, 'none') AS consent,
             ${state("b")} AS baseline, ${state("e")} AS endline,
             b.submitted_at AS baseline_at, e.submitted_at AS endline_at
      FROM programme_enrolments pe
      JOIN ascend_participants ap ON ap.id = pe.ascend_participant_id
      JOIN cohorts c ON c.id = pe.cohort_id
      LEFT JOIN districts d ON d.id = ap.district_id
      LEFT JOIN zones z ON z.id = ap.zone_id
      LEFT JOIN (
        SELECT participant_id,
               CASE WHEN bool_or(status = 'verified' AND live) THEN 'verified'
                    WHEN bool_or(status = 'received' AND live) THEN 'received'
                    ELSE (array_agg(status ORDER BY created_at DESC, id) FILTER (WHERE status IN ('rejected', 'withdrawn', 'erased')))[1] END AS status
        FROM (
          SELECT cd0.participant_id, cd0.status, cd0.created_at, cd0.id, ${notWithdrawnSince("cd0")} AS live
          FROM consent_documents cd0
          WHERE (cd0.programme_id = ${ASCEND_PROGRAMME_ID} OR cd0.programme_id IS NULL) AND cd0.status <> 'superseded'
        ) cx
        GROUP BY participant_id
      ) cd ON cd.participant_id = ap.id
      LEFT JOIN LATERAL (
        SELECT r.status, r.submitted_at, (SELECT count(*) FROM ascend_survey_answers a WHERE a.response_id = r.id) AS answered
        FROM ascend_survey_responses r WHERE r.enrolment_id = pe.id AND r.kind = 'baseline'
      ) b ON true
      LEFT JOIN LATERAL (
        SELECT r.status, r.submitted_at, (SELECT count(*) FROM ascend_survey_answers a WHERE a.response_id = r.id) AS answered
        FROM ascend_survey_responses r WHERE r.enrolment_id = pe.id AND r.kind = 'endline'
      ) e ON true
      WHERE pe.programme_id = ${ASCEND_PROGRAMME_ID}
    ) t
    WHERE ${sql.join(where, sql` AND `)}`;
}

type Raw = Record<string, unknown>;

/** A timestamp from a raw query: the driver may give a string, not a Date. */
const toDate = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)));

/** Every filtered enrolment with its states, by cohort then name. */
export async function trackingRows(db: Db, f: MelFilter): Promise<TrackingRow[]> {
  const rows = (await db.execute(sql`WITH base AS (${base(f)}) SELECT * FROM base ORDER BY cohort, name, enrolment_id`)).rows as Raw[];
  return rows.map((r) => ({
    enrolmentId: r.enrolment_id as string,
    participantId: r.participant_id as string,
    name: r.name as string,
    cohortId: r.cohort_id as string,
    cohort: r.cohort as string,
    district: (r.district as string | null) ?? null,
    zone: (r.zone as string | null) ?? null,
    enrolmentStatus: r.enrolment_status as string,
    consent: r.consent as ConsentState,
    baseline: r.baseline as SurveyState,
    endline: r.endline as SurveyState,
    baselineAt: toDate(r.baseline_at),
    endlineAt: toDate(r.endline_at),
  }));
}

export type TrackingLine = {
  loginUsed: boolean;
  attendance: { present: number; late: number; absent: number; excused: number; cancelled: number };
  /** Null for a withdrawn enrolment: no task is counted for it. */
  tasks: { done: number; assigned: number; reviewed: number } | null;
  quiz: { taken: number; passed: number };
};

/** The rest of each listed person's line, by enrolment id. */
export async function trackingLines(db: Db, f: MelFilter, rows: readonly TrackingRow[]): Promise<Map<string, TrackingLine>> {
  if (rows.length === 0) return new Map();
  const ids = sql.join(rows.map((r) => sql`${r.enrolmentId}`), sql`, `);
  const [people, marks, progress] = await Promise.all([
    db.execute(sql`
      SELECT e.id, u.last_seen_at IS NOT NULL AS login,
             (SELECT count(*)::int FROM rtt_sessions s WHERE s.programme_id = ${ASCEND_PROGRAMME_ID} AND s.cohort_id = e.cohort_id AND s.status = 'cancelled') AS cancelled,
             (SELECT count(DISTINCT s.quiz_id)::int FROM quiz_submissions s JOIN quizzes q ON q.id = s.quiz_id
               WHERE q.programme_id = ${ASCEND_PROGRAMME_ID} AND NOT q.practice AND s.user_id = p.user_id) AS taken,
             (SELECT count(DISTINCT s.quiz_id)::int FROM quiz_submissions s JOIN quizzes q ON q.id = s.quiz_id
               WHERE q.programme_id = ${ASCEND_PROGRAMME_ID} AND NOT q.practice AND s.user_id = p.user_id AND s.passed) AS passed
        FROM programme_enrolments e
        JOIN ascend_participants p ON p.id = e.ascend_participant_id
        LEFT JOIN users u ON u.id = p.user_id
       WHERE e.id IN (${ids})`),
    db.execute(sql`
      SELECT a.enrolment_id, a.status, count(*)::int AS n FROM rtt_attendance a JOIN rtt_sessions s ON s.id = a.rtt_session_id
       WHERE s.programme_id = ${ASCEND_PROGRAMME_ID} AND s.status <> 'cancelled' AND a.enrolment_id IN (${ids})
       GROUP BY a.enrolment_id, a.status`),
    progressCounts(db, { cohortId: f.cohortId, moduleId: null, districtId: f.districtId, zoneId: f.zoneId }),
  ]);
  const found = new Map((people.rows as Raw[]).map((r) => [r.id as string, r]));
  const figures = new Map(progress.people.map((p) => [p.enrolmentId, p.figures]));
  const marked = new Map((marks.rows as Raw[]).map((r) => [`${r.enrolment_id}:${r.status}`, r.n as number]));
  return new Map(
    rows.map((r) => {
      const who = found.get(r.enrolmentId);
      const of = (status: string) => marked.get(`${r.enrolmentId}:${status}`) ?? 0;
      const done = figures.get(r.enrolmentId);
      return [
        r.enrolmentId,
        {
          loginUsed: Boolean(who?.login),
          attendance: { present: of("present"), late: of("late"), absent: of("absent"), excused: of("excused"), cancelled: (who?.cancelled as number | undefined) ?? 0 },
          tasks: r.enrolmentStatus === "withdrawn" ? null : { done: (done?.doneDigital ?? 0) + (done?.donePaper ?? 0), assigned: done?.assigned ?? 0, reviewed: done?.reviewed ?? 0 },
          quiz: { taken: (who?.taken as number | undefined) ?? 0, passed: (who?.passed as number | undefined) ?? 0 },
        },
      ];
    }),
  );
}

export type Counts = {
  enrolments: number;
  /** Not withdrawn: who is expected to answer. */
  expected: number;
  consent: Record<ConsentState, number>;
  baseline: Record<SurveyState, number>;
  endline: Record<SurveyState, number>;
};

const zero = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

/** The counts over `rows`; the questionnaire rates are over those still enrolled (a withdrawn enrolment is not expected to answer). */
export function countRows(rows: readonly TrackingRow[]): Counts {
  const c: Counts = { enrolments: rows.length, expected: 0, consent: zero(CONSENT_STATES), baseline: zero(SURVEY_STATES), endline: zero(SURVEY_STATES) };
  for (const r of rows) {
    c.consent[r.consent] += 1;
    if (r.enrolmentStatus === "withdrawn") continue;
    c.expected += 1;
    c.baseline[r.baseline] += 1;
    c.endline[r.endline] += 1;
  }
  return c;
}

/** One submitted answer, with whose response it belongs to. */
export type AnswerRow = { enrolmentId: string; cohortId: string; kind: SurveyKind; version: string; question: string; value: number };

/** The submitted answers of the filtered enrolments, without those of a participant who has no received or verified consent. */
export async function submittedAnswers(db: Db, f: MelFilter): Promise<AnswerRow[]> {
  const rows = (await db.execute(sql`
    WITH base AS (${base(f)})
    SELECT r.enrolment_id, base.cohort_id, r.kind, i.version, a.question_id, a.value
    FROM base
    JOIN ascend_survey_responses r ON r.enrolment_id = base.enrolment_id AND r.status = 'submitted'
    JOIN mel_instruments i ON i.id = r.instrument_id
    JOIN ascend_survey_answers a ON a.response_id = r.id
    WHERE base.consent IN ('received', 'verified')
    ORDER BY r.enrolment_id, r.kind, a.question_id`)).rows as Raw[];
  return rows.map((r) => ({ enrolmentId: r.enrolment_id as string, cohortId: r.cohort_id as string, kind: r.kind as SurveyKind, version: r.version as string, question: r.question_id as string, value: Number(r.value) }));
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export type Means = { overall: number | null; sections: Record<string, number | null>; questions: Record<string, number | null> };
/** Why an average is not given: another filter than the cohort, too few people, or a small part among them. */
export type Withheld = "filter" | "few" | "part";
export type KindSummary = {
  /** Submitted responses on the current version. */
  respondents: number;
  /** False when withheld: the means are null then. */
  shown: boolean;
  withheld: Withheld | null;
  means: Means;
  /** Submitted responses on any other instrument version (not averaged with these). */
  otherVersion: number;
};
export type Matched = {
  /** Enrolments with a submitted baseline AND a submitted endline, on the same version. */
  pairs: number;
  shown: boolean;
  withheld: Withheld | null;
  baseline: Means;
  endline: Means;
};
export type Analysis = { summary: Record<SurveyKind, KindSummary>; matched: Matched; version: string };

const SECTION_QUESTIONS = Object.fromEntries(SECTIONS.map((s) => [s.id, s.questions.map((q) => q.id)])) as Record<string, string[]>;

function meansOf(values: ReadonlyMap<string, number>[]): Means {
  // values: one question -> value map per response; a section or overall mean is over every answer given.
  const per = (qs: readonly string[]) => mean(values.flatMap((m) => qs.flatMap((q) => (m.has(q) ? [m.get(q)!] : []))));
  return {
    overall: per(QUESTION_IDS),
    sections: Object.fromEntries(SECTIONS.map((s) => [s.id, per(SECTION_QUESTIONS[s.id]!)])),
    questions: Object.fromEntries(QUESTION_IDS.map((q) => [q, per([q])])),
  };
}
const empty = (): Means => ({ overall: null, sections: Object.fromEntries(SECTIONS.map((s) => [s.id, null])), questions: Object.fromEntries(QUESTION_IDS.map((q) => [q, null])) });

/** True when the filter keeps whole cohorts, the only views that get averages. */
export const wholeCohorts = (f: MelFilter) => !(f.districtId || f.zoneId || f.consent || f.baseline || f.endline);

/** Why the average of these people is not given, or null. `parts`: for each person, the part she belongs to. */
function withheld(parts: readonly string[], filtered: boolean): Withheld | null {
  if (filtered) return "filter";
  if (parts.length < MIN_CELL) return "few";
  const sizes = new Map<string, number>();
  for (const p of parts) sizes.set(p, (sizes.get(p) ?? 0) + 1);
  return [...sizes.values()].some((n) => n < MIN_CELL) ? "part" : null;
}

/**
 * Pure: the averages and the matched comparison of `answers`, as `filter` chose
 * them. A response with fewer than 15 answers cannot be submitted, so none is partial.
 */
export function analyse(answers: readonly AnswerRow[], filter?: MelFilter): Analysis {
  const filtered = filter ? !wholeCohorts(filter) : false;
  // response key -> question -> value
  const responses = new Map<string, { enrolmentId: string; cohortId: string; kind: SurveyKind; version: string; values: Map<string, number> }>();
  for (const a of answers) {
    const key = `${a.enrolmentId}:${a.kind}`;
    const r = responses.get(key) ?? { enrolmentId: a.enrolmentId, cohortId: a.cohortId, kind: a.kind, version: a.version, values: new Map() };
    r.values.set(a.question, a.value);
    responses.set(key, r);
  }
  const summary = Object.fromEntries(
    SURVEY_KINDS.map((kind) => {
      const mine = [...responses.values()].filter((r) => r.kind === kind);
      const current = mine.filter((r) => r.version === QUESTIONNAIRE_VERSION);
      const other = kind === "baseline" ? "endline" : "baseline";
      const why = withheld(
        current.map((r) => `${r.cohortId}:${responses.get(`${r.enrolmentId}:${other}`)?.version === QUESTIONNAIRE_VERSION}`),
        filtered,
      );
      const k: KindSummary = { respondents: current.length, shown: !why, withheld: why, means: why ? empty() : meansOf(current.map((r) => r.values)), otherVersion: mine.length - current.length };
      return [kind, k];
    }),
  ) as Record<SurveyKind, KindSummary>;

  const pairs = [...responses.values()]
    .filter((r) => r.kind === "baseline")
    .flatMap((b) => {
      const e = responses.get(`${b.enrolmentId}:endline`);
      return e && e.version === b.version && b.version === QUESTIONNAIRE_VERSION ? [{ cohortId: b.cohortId, b: b.values, e: e.values }] : [];
    });
  const why = withheld(pairs.map((p) => p.cohortId), filtered);
  const matched: Matched = { pairs: pairs.length, shown: !why, withheld: why, baseline: why ? empty() : meansOf(pairs.map((p) => p.b)), endline: why ? empty() : meansOf(pairs.map((p) => p.e)) };
  return { summary, matched, version: QUESTIONNAIRE_VERSION };
}

/** The responses export: one row per submitted response, keyed by the enrolment id (a linkage key for administrators, not anonymous) beside the participant's name, the day it was submitted, no phone, email, signature or document. */
export type ResponseExportRow = { ref: string; name: string; cohort: string; district: string; zone: string; kind: SurveyKind; version: string; submittedAt: string; answers: Record<string, number> };

export async function responseExport(db: Db, f: MelFilter): Promise<ResponseExportRow[]> {
  const rows = (await db.execute(sql`
    WITH base AS (${base(f)})
    SELECT base.enrolment_id, base.name, base.cohort, base.district, base.zone, r.kind, i.version, r.submitted_at,
           (SELECT jsonb_object_agg(a.question_id, a.value) FROM ascend_survey_answers a WHERE a.response_id = r.id) AS answers
    FROM base
    JOIN ascend_survey_responses r ON r.enrolment_id = base.enrolment_id AND r.status = 'submitted'
    JOIN mel_instruments i ON i.id = r.instrument_id
    WHERE base.consent IN ('received', 'verified')
    ORDER BY base.cohort, base.enrolment_id, r.kind`)).rows as Raw[];
  return rows.map((r) => ({
    ref: r.enrolment_id as string,
    name: r.name as string,
    cohort: r.cohort as string,
    district: (r.district as string | null) ?? "",
    zone: (r.zone as string | null) ?? "",
    kind: r.kind as SurveyKind,
    version: r.version as string,
    submittedAt: toDate(r.submitted_at)!.toISOString().slice(0, 10),
    answers: r.answers as Record<string, number>,
  }));
}
