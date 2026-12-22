// The baseline / endline questionnaire (MEL M3, M4): what a participant sees,
// saves as a draft, and submits; and when it is available to her.
//
// One instrument (QUESTIONNAIRE_INSTRUMENT) is administered twice. A response
// is one row per enrolment and kind (baseline, endline): the unique index makes
// a second tab or a double click land on the same row. A draft is edited; a
// submitted response never changes again (the database refuses, _post/029).
// Answers are 1..5, stored one row per question; nothing is defaulted, a
// missing answer is missing (never zero), and there is no score, no pass mark.
//
// Who: ONLY the participant's own login (member or teacher), found from the
// session. No participant, enrolment or response id is accepted from the caller.
//
// When: availability is the cohort's window for that kind (ascend_survey_windows)
// AND the consent the window requires. Both are checked on every save and every
// submit, under lock, on the database clock; the page and the server action are
// two doors to the same check, so a URL or a direct call cannot get round it.
// A window that was never opened, is closed, or is outside its dates is not
// available. Nothing a participant sees depends on another participant.
//
// Lock order (the same everywhere, so a save, a submit and an administrator
// closing the window cannot deadlock): her login (SHARE) -> her profile (KEY
// SHARE) -> the cohort's window for this kind (SHARE) -> her enrolment (SHARE)
// -> her current consent (SHARE) -> her response (UPDATE). Closing a window
// takes the window row UPDATE, so it waits for the saves and submits in flight
// and every later one sees it closed.
//
// Audit: submitting is recorded (ids, kind, version; never an answer). A draft
// save is not: it would only be noise, and holds no decision.

import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  ASCEND_PROGRAMME_ID,
  ascendParticipants,
  ascendSurveyAnswers,
  ascendSurveyResponses,
  programmeEnrolments,
  users,
} from "@gml/db/schema";
import { checkAnswers, isSurveyKind, QUESTION_COUNT, QUESTION_IDS, type AnswerMap, type SurveyKind } from "@gml/shared/mel/questionnaire";
import { ASCEND_LOGIN_ROLES } from "@/admin/entities/ascend-participants";
import { recordAuditTx } from "@/lib/audit";
import { notWithdrawnSince } from "@/lib/mel/consent-rule";
import { ensureInstrument } from "@/lib/mel/instruments";
import type { ConsentState } from "@/lib/programmes/progress";
import type { Actor, Db } from "@/lib/visibility";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type DbOrTx = Db | Tx;

export type ConsentRequirement = "received" | "verified";
/** Why a questionnaire cannot be filled in right now. */
export type SurveyBlock = "not_enrolled" | "not_yet_available" | "closed" | "consent_needed";
export type SurveyError =
  | "forbidden"
  | "invalid"
  | "not_found"
  | SurveyBlock
  | "already_submitted"
  | "incomplete"
  | "version_changed"
  | "failed";

export type ResponseView = { id: string; status: "draft" | "submitted"; answers: AnswerMap; submittedAt: Date | null; updatedAt: Date };
export type WindowInfo = { status: string; opensAt: Date | null; closesAt: Date | null; requiresConsent: ConsentRequirement };
export type SurveyView =
  | { state: "no_profile" }
  | { state: "blocked"; reason: SurveyBlock; consent: ConsentState; requires: ConsentRequirement | null; window: WindowInfo | null; response: ResponseView | null }
  | { state: "open"; window: WindowInfo; response: ResponseView | null }
  | { state: "submitted"; response: ResponseView };

const OPEN = ["active", "paused"];
const rowsOf = async (db: DbOrTx, q: ReturnType<typeof sql>) => (await db.execute(q)).rows as Array<Record<string, unknown>>;
const asDate = (v: unknown) => (v instanceof Date ? v : v ? new Date(String(v)) : null);

class Refused extends Error {
  constructor(readonly error: SurveyError) {
    super(error);
  }
}

/** The window of `cohortId` for `kind`, with what the database clock says about it. `lock` takes it FOR SHARE. */
async function windowOf(db: DbOrTx, cohortId: string, kind: SurveyKind, lock: boolean) {
  const [w] = await rowsOf(
    db,
    sql`SELECT w.status, w.opens_at, w.closes_at, w.requires_consent,
               (w.opens_at IS NOT NULL AND clock_timestamp() < w.opens_at) AS before_opens,
               (w.closes_at IS NOT NULL AND clock_timestamp() >= w.closes_at) AS after_closes
        FROM ascend_survey_windows w
        WHERE w.cohort_id = ${cohortId}::uuid AND w.kind = ${kind}
        ${lock ? sql`FOR SHARE` : sql``}`,
  );
  if (!w) return null;
  return {
    info: {
      status: w.status as string,
      opensAt: asDate(w.opens_at),
      closesAt: asDate(w.closes_at),
      requiresConsent: w.requires_consent as ConsentRequirement,
    } satisfies WindowInfo,
    beforeOpens: w.before_opens === true,
    afterCloses: w.after_closes === true,
  };
}

/** Open now? Else why not. */
function windowBlock(w: Awaited<ReturnType<typeof windowOf>>): SurveyBlock | null {
  if (!w) return "not_yet_available";
  if (w.info.status !== "open") return "closed";
  if (w.beforeOpens) return "not_yet_available";
  if (w.afterCloses) return "closed";
  return null;
}

/** Her current consent: the programme's own or a general one, received or verified, and not withdrawn since (consent-rule.ts). `lock` takes it FOR SHARE. */
export async function currentConsent(db: DbOrTx, participantId: string, lock: boolean): Promise<"verified" | "received" | null> {
  const rows = await rowsOf(
    db,
    // Every received or verified row is read (and locked), in force or not: a withdrawal of one the rule has already set aside
    // must still wait for this transaction, or it could land between the gate and the answer.
    sql`SELECT c.status, ${notWithdrawnSince("c")} AS in_force FROM consent_documents c
        WHERE c.participant_id = ${participantId}::uuid
          AND (c.programme_id = ${ASCEND_PROGRAMME_ID}::uuid OR c.programme_id IS NULL)
          AND c.status IN ('received', 'verified')
        ${lock ? sql`FOR SHARE` : sql``}`,
  );
  const live = rows.filter((r) => r.in_force === true);
  if (live.some((r) => r.status === "verified")) return "verified";
  return live.length ? "received" : null;
}
const consentMeets = (have: "verified" | "received" | null, need: ConsentRequirement) => (need === "verified" ? have === "verified" : have !== null);

async function responseOf(db: DbOrTx, enrolmentId: string, kind: SurveyKind): Promise<ResponseView | null> {
  const [r] = await db
    .select({ id: ascendSurveyResponses.id, status: ascendSurveyResponses.status, submittedAt: ascendSurveyResponses.submittedAt, updatedAt: ascendSurveyResponses.updatedAt })
    .from(ascendSurveyResponses)
    .where(and(eq(ascendSurveyResponses.enrolmentId, enrolmentId), eq(ascendSurveyResponses.kind, kind)));
  if (!r) return null;
  const answers: AnswerMap = {};
  for (const a of await db
    .select({ q: ascendSurveyAnswers.questionId, v: ascendSurveyAnswers.value })
    .from(ascendSurveyAnswers)
    .where(eq(ascendSurveyAnswers.responseId, r.id))) {
    answers[a.q] = a.v;
  }
  return { id: r.id, status: r.status as "draft" | "submitted", answers, submittedAt: r.submittedAt, updatedAt: r.updatedAt };
}

/** Her enrolment for the questionnaire: her open ASCEND one, else her latest. */
async function enrolmentFor(db: DbOrTx, participantId: string) {
  const [e] = await rowsOf(
    db,
    sql`SELECT id, cohort_id, status FROM programme_enrolments
        WHERE programme_id = ${ASCEND_PROGRAMME_ID}::uuid AND ascend_participant_id = ${participantId}::uuid
        ORDER BY (status IN ('active', 'paused')) DESC, enrolled_on DESC, created_at DESC LIMIT 1`,
  );
  return e ? { id: e.id as string, cohortId: e.cohort_id as string, open: OPEN.includes(e.status as string) } : null;
}

/** What the participant page shows for `kind`: read-only, no writes. */
export async function surveyView(db: Db, userId: string, kind: SurveyKind): Promise<SurveyView> {
  const [participant] = await db
    .select({ id: ascendParticipants.id })
    .from(ascendParticipants)
    .where(and(eq(ascendParticipants.userId, userId), eq(ascendParticipants.active, true)));
  if (!participant) return { state: "no_profile" };
  const enrolment = await enrolmentFor(db, participant.id);
  const consentNow = await currentConsent(db, participant.id, false);
  const consent: ConsentState = consentNow ?? "none";
  if (!enrolment) return { state: "blocked", reason: "not_enrolled", consent, requires: null, window: null, response: null };
  const response = await responseOf(db, enrolment.id, kind);
  if (response?.status === "submitted") return { state: "submitted", response };
  if (!enrolment.open) return { state: "blocked", reason: "not_enrolled", consent, requires: null, window: null, response };
  const w = await windowOf(db, enrolment.cohortId, kind, false);
  const block = windowBlock(w);
  if (block) return { state: "blocked", reason: block, consent, requires: w?.info.requiresConsent ?? null, window: w?.info ?? null, response };
  if (!consentMeets(consentNow, w!.info.requiresConsent)) {
    return { state: "blocked", reason: "consent_needed", consent, requires: w!.info.requiresConsent, window: w!.info, response };
  }
  return { state: "open", window: w!.info, response };
}

/** Take the locks in order and check she may answer `kind` now. Returns what the write needs. */
async function lockAndGate(tx: Tx, actor: Actor, kind: SurveyKind) {
  const [login] = await tx
    .select({ role: users.role, active: users.active, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, actor.id))
    .for("share");
  if (!login || !login.active || login.deletedAt || !ASCEND_LOGIN_ROLES.includes(login.role)) throw new Refused("forbidden");
  const [participant] = await tx
    .select({ id: ascendParticipants.id, active: ascendParticipants.active })
    .from(ascendParticipants)
    .where(eq(ascendParticipants.userId, actor.id))
    .for("key share"); // i18n-ignore: a Postgres lock strength, never shown
  if (!participant || !participant.active) throw new Refused("not_found");
  const probe = await enrolmentFor(tx, participant.id);
  if (!probe || !probe.open) throw new Refused("not_enrolled");

  const w = await windowOf(tx, probe.cohortId, kind, true);
  const block = windowBlock(w);
  if (block) throw new Refused(block);
  // Her enrolment, locked, and still open in the same cohort.
  const [enrolment] = await tx
    .select({ id: programmeEnrolments.id, cohortId: programmeEnrolments.cohortId })
    .from(programmeEnrolments)
    .where(and(eq(programmeEnrolments.id, probe.id), inArray(programmeEnrolments.status, OPEN)))
    .for("share");
  if (!enrolment || enrolment.cohortId !== probe.cohortId) throw new Refused("not_enrolled");
  const have = await currentConsent(tx, participant.id, true);
  if (!consentMeets(have, w!.info.requiresConsent)) throw new Refused("consent_needed");
  return { participantId: participant.id, enrolmentId: enrolment.id, cohortId: enrolment.cohortId };
}

/** Her response row for `kind`, created as a draft if she has none, and locked FOR UPDATE. */
async function lockedResponse(tx: Tx, enrolmentId: string, kind: SurveyKind, instrumentId: string) {
  await tx
    .insert(ascendSurveyResponses)
    .values({ programmeId: ASCEND_PROGRAMME_ID, enrolmentId, kind, instrumentId })
    .onConflictDoNothing({ target: [ascendSurveyResponses.enrolmentId, ascendSurveyResponses.kind] });
  const [row] = await tx
    .select({ id: ascendSurveyResponses.id, status: ascendSurveyResponses.status, instrumentId: ascendSurveyResponses.instrumentId })
    .from(ascendSurveyResponses)
    .where(and(eq(ascendSurveyResponses.enrolmentId, enrolmentId), eq(ascendSurveyResponses.kind, kind)))
    .for("update");
  if (!row) throw new Error("the survey response row vanished");
  return row;
}

async function writeAnswers(tx: Tx, responseId: string, answers: AnswerMap) {
  const rows = Object.entries(answers).map(([questionId, value]) => ({ responseId, questionId, value }));
  if (!rows.length) return;
  await tx
    .insert(ascendSurveyAnswers)
    .values(rows)
    .onConflictDoUpdate({
      target: [ascendSurveyAnswers.responseId, ascendSurveyAnswers.questionId],
      set: { value: sql`excluded.value`, updatedAt: new Date() },
    });
}

export type SaveResult = { ok: true; answered: number } | { ok: false; error: SurveyError };

/** Save answers into her draft (some or all). Refused once submitted, or when the questionnaire is not available. */
export async function saveDraft(db: Db, actor: Actor, kindRaw: unknown, input: unknown): Promise<SaveResult> {
  if (!isSurveyKind(kindRaw)) return { ok: false, error: "invalid" };
  const kind = kindRaw;
  const checked = checkAnswers(input, false);
  if (!checked.ok) return { ok: false, error: "invalid" };
  try {
    const instrument = await ensureInstrument(db, "questionnaire");
    return await db.transaction(async (tx: Tx) => {
      const gate = await lockAndGate(tx, actor, kind);
      const response = await lockedResponse(tx, gate.enrolmentId, kind, instrument.id);
      if (response.status === "submitted") throw new Refused("already_submitted");
      if (response.instrumentId !== instrument.id) throw new Refused("version_changed");
      await writeAnswers(tx, response.id, checked.answers);
      await tx.update(ascendSurveyResponses).set({ updatedAt: new Date() }).where(eq(ascendSurveyResponses.id, response.id));
      const [{ n }] = (await rowsOf(tx, sql`SELECT count(*)::int AS n FROM ascend_survey_answers WHERE response_id = ${response.id}::uuid`)) as Array<{ n: number }>;
      return { ok: true as const, answered: n };
    });
  } catch (err) {
    return failure(err, "save");
  }
}

export type SubmitResult = { ok: true; responseId: string } | { ok: false; error: SurveyError; missing?: string[] };

/**
 * Submit her questionnaire. `input` (optional) is her latest answers, saved first; the
 * response is submitted only with all 15. Final: no later call changes it.
 */
export async function submitSurvey(db: Db, actor: Actor, kindRaw: unknown, input?: unknown): Promise<SubmitResult> {
  if (!isSurveyKind(kindRaw)) return { ok: false, error: "invalid" };
  const kind = kindRaw;
  const checked = input === undefined ? null : checkAnswers(input, false);
  if (checked && !checked.ok) return { ok: false, error: "invalid" };
  try {
    const instrument = await ensureInstrument(db, "questionnaire");
    return await db.transaction(async (tx: Tx) => {
      const gate = await lockAndGate(tx, actor, kind);
      const response = await lockedResponse(tx, gate.enrolmentId, kind, instrument.id);
      if (response.status === "submitted") throw new Refused("already_submitted");
      if (response.instrumentId !== instrument.id) throw new Refused("version_changed");
      if (checked?.ok) await writeAnswers(tx, response.id, checked.answers);
      const have = await rowsOf(tx, sql`SELECT question_id FROM ascend_survey_answers WHERE response_id = ${response.id}::uuid`);
      const answered = new Set(have.map((r) => r.question_id as string));
      const missing = QUESTION_IDS.filter((q) => !answered.has(q));
      // What she sent stays saved as her draft; only the submit is refused.
      if (missing.length) return { ok: false as const, error: "incomplete" as const, missing };
      // The database clock, as the window check uses: one clock for "was it open" and "when was it sent".
      await tx
        .update(ascendSurveyResponses)
        .set({ status: "submitted", submittedAt: sql`clock_timestamp()`, submittedByUserId: actor.id, updatedAt: sql`clock_timestamp()` })
        .where(eq(ascendSurveyResponses.id, response.id));
      await recordAuditTx(tx, {
        action: "mel.survey_submitted",
        entityType: "ascend_survey_response",
        entityId: response.id,
        userId: actor.id,
        metadata: { participantId: gate.participantId, enrolmentId: gate.enrolmentId, cohortId: gate.cohortId, kind, instrument: instrument.version, answers: QUESTION_COUNT },
      });
      return { ok: true as const, responseId: response.id };
    });
  } catch (err) {
    return failure(err, "submit");
  }
}

function failure(err: unknown, what: string): { ok: false; error: SurveyError } {
  if (err instanceof Refused) return { ok: false, error: err.error };
  const c = err as { code?: string; constraint?: string } | null;
  // The database's own rules, reached only by a race the locks should already have settled: say it is final or closed, not "failed".
  if (c?.code === "23514" && c.constraint === "ascend_survey_response_rules") return { ok: false, error: "already_submitted" };
  console.error(`[mel.survey] ${what} failed`, err);
  return { ok: false, error: "failed" };
}
