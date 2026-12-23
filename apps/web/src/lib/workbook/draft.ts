// Starting an activity and saving what she does in it (plan E3, F8).
//
// Every write is one transaction that takes the locks in the order of _post/030
// (task, attempt, enrolment, the attempts' advisory lock, release, then
// progress, note or copy), after its turn on the release, and decides again under
// them. Work that loses, to
// another of her devices or to a closing, becomes a saved copy in that same
// transaction. Autosaves write no audit row, and nothing here logs what she wrote.

import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  assignmentSubmissions,
  assignments,
  programmeEnrolments,
  workbookActivityVersions,
  workbookProgress,
  workbookReleases,
  workbookSavedCopies,
  type SAVED_COPY_KINDS,
  type SAVED_COPY_REASONS,
} from "@gml/db/schema";
import {
  canonicalJson,
  checkAnswers,
  mediaIds,
  mergeParts,
  moveAnswers,
  partsProgress,
  readyToFinish,
  visibleParts,
  type Activity,
  type Answer,
  type AnswerProblem,
  type Answers,
} from "@gml/shared/workbook";
import { isUuid } from "@/lib/ids";
import type { Db } from "../visibility";
import { definitionsOf, isOpenStatus, workbookAccess, type AttemptRow, type WorkbookAccess } from "./access";
import { refused, safely, type Refused, type WorkbookError } from "./errors";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type ProgressRow = typeof workbookProgress.$inferSelect;
/** Practice picks, by block id and item id. Her own, never scored, and not an answer. */
export type Practice = Record<string, Record<string, string>>;
export type Resume = { part?: string; video?: Record<string, number>; practice?: Practice };
/** Her work as the server holds it. `attempt` is the latest one's, `revision` the draft's; 0 when there is none. */
export type Work = { attempt: number; revision: number; answers: Answers; parts: string[]; resume: Resume };
export type SaveResult =
  | ({ ok: true } & Work)
  | ({ ok: false; error: WorkbookError; conflicts?: string[]; problems?: AnswerProblem[] } & Partial<Work>);

/**
 * One save. Whoever writes a client: send one request at a time; after a lost reply send the same request again
 * before newer text; after `revision_conflict` stop saving that question until she has chosen.
 */
export type SaveInput = {
  activityId: string;
  /** Which of her enrolments; the open one when not given. */
  enrolmentId?: string;
  /** The version whose questions she was looking at. */
  versionId: string;
  /** The `revision` she last saw. It decides nothing: it starts again with every attempt. `base` decides. */
  baseRevision: number;
  /** Only the questions this request changes; "" or [] clears one. */
  answers: unknown;
  /** What she saw, for each of those questions that had an answer then. Required with answers; no entry means it was empty. */
  base?: unknown;
  /** Passed parts and ticked blocks to add. */
  parts?: unknown;
  /** { part?, video?: { mediaId: seconds }, practice?: { blockId: { itemId: optionId } } } */
  resume?: unknown;
};

const MAX_BYTES = 1048576;
/** Well under the 65536 the database allows `parts` and `resume` together. */
const MAX_PRACTICE_BYTES = 32768;

/** What we locked is not what is there now (a new attempt, another cohort): start again. */
export const AGAIN = Symbol("again");

/**
 * Saves share the release, and new sharers overtake a waiting change, so a stop could wait for as long as a cohort
 * types. Whoever writes work takes this turn "shared", whoever changes the release takes it "alone", and both take it
 * before every lock of _post/030.
 */
export const releaseTurn = (tx: Tx, releaseId: string, how: "shared" | "alone") =>
  tx.execute(
    how === "alone"
      ? sql`SELECT pg_advisory_xact_lock(hashtextextended(${releaseId}::uuid::text, 0))`
      : sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${releaseId}::uuid::text, 0))`,
  );

// A withdrawal waits for the first, a stop for the second, or either is seen by this transaction.
export const lockEnrolment = (tx: Tx, a: WorkbookAccess) =>
  tx.select({ id: programmeEnrolments.id }).from(programmeEnrolments).where(eq(programmeEnrolments.id, a.enrolment.id)).for("share");
export const lockRelease = (tx: Tx, a: WorkbookAccess) =>
  tx.select({ id: workbookReleases.id }).from(workbookReleases).where(eq(workbookReleases.id, a.release.id)).for("share");

const progressWhere = (a: WorkbookAccess) => and(eq(workbookProgress.enrolmentId, a.enrolment.id), eq(workbookProgress.activityId, a.activity.id));

/** Takes the locks in the order of _post/030 and returns her latest attempt at the task, locked. */
async function lockActivity(tx: Tx, a: WorkbookAccess): Promise<AttemptRow | null | typeof AGAIN> {
  await releaseTurn(tx, a.release.id, "shared");
  const task = a.release.assignmentId;
  if (!task) {
    await lockEnrolment(tx, a);
    await lockRelease(tx, a);
    // No attempt to queue on here: her progress row is what a move of version and a write take turns on.
    await tx.select({ id: workbookProgress.id }).from(workbookProgress).where(progressWhere(a)).for("update");
    return null;
  }
  const latest = () =>
    tx
      .select()
      .from(assignmentSubmissions)
      .where(and(eq(assignmentSubmissions.assignmentId, task), eq(assignmentSubmissions.enrolmentId, a.enrolment.id)))
      .orderBy(desc(assignmentSubmissions.attempt))
      .limit(1);
  await tx.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, task)).for("share");
  const [held] = await latest().for("update");
  await lockEnrolment(tx, a);
  // The key of _post/022: one request at a time makes her next attempt.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${task}::text || ${a.enrolment.id}::text))`);
  await lockRelease(tx, a);
  // Locking it now, after the advisory lock, could deadlock with a request that holds it and waits for us.
  const [now] = await latest();
  return now?.id === held?.id ? (held ?? null) : AGAIN;
}

/**
 * One write on one activity: finds it for her, locks, and looks again, so what
 * `write` is told is still true when it writes. A refusal is returned, not
 * thrown, so that a saved copy made on the way to it is kept.
 */
export async function inActivity<R>(
  db: Db,
  userId: string,
  activityId: string,
  enrolmentId: string | undefined,
  write: (tx: Tx, a: WorkbookAccess, latest: AttemptRow | null) => Promise<R>,
): Promise<R | Refused> {
  for (;;) {
    const found = await workbookAccess(db, userId, activityId, { enrolmentId });
    if (!found) return refused("not_found");
    const result = await db.transaction(async (tx) => {
      const latest = await lockActivity(tx, found);
      if (latest === AGAIN) return AGAIN;
      const a = await workbookAccess(tx, userId, activityId, { enrolmentId: found.enrolment.id });
      // Moved to another cohort while we waited: what is locked is not her release.
      if (a && a.release.id !== found.release.id) return AGAIN;
      return a ? write(tx, a, latest) : refused("not_found");
    });
    if (result !== AGAIN) return result as R | Refused;
  }
}

/** Why she cannot add to her work here, or null. */
export function closedTo(a: WorkbookAccess): WorkbookError | null {
  if (a.mode === "work") return null;
  return isOpenStatus(a.enrolment.status) ? "closed" : "enrolment_closed";
}

/** Is this the version of her work? */
export const onVersion = (a: WorkbookAccess, versionId: unknown) => typeof versionId === "string" && versionId.toLowerCase() === a.version.id;

/** A published version of this activity that she says she was looking at, or null. */
export async function writtenFor(tx: Tx, a: WorkbookAccess, versionId: unknown): Promise<{ id: string; definition: Activity } | null> {
  if (!isUuid(versionId)) return null;
  const [row] = await tx
    .select({ id: workbookActivityVersions.id })
    .from(workbookActivityVersions)
    .where(and(eq(workbookActivityVersions.id, versionId), eq(workbookActivityVersions.activityId, a.activity.id), isNotNull(workbookActivityVersions.publishedAt)));
  return row ? { id: row.id, definition: (await definitionsOf(tx, [row.id])).get(row.id)! } : null;
}

/** Her progress here, locked; started now when this is the first thing she does. Only while she may write. */
export async function startedProgress(tx: Tx, a: WorkbookAccess): Promise<ProgressRow> {
  await tx
    .insert(workbookProgress)
    .values({ programmeId: a.enrolment.programmeId, enrolmentId: a.enrolment.id, activityId: a.activity.id, versionId: a.version.id, startedAt: sql`now()` })
    .onConflictDoNothing();
  const [p] = await tx.select().from(workbookProgress).where(progressWhere(a)).for("update");
  if (p!.startedAt) return p!;
  // Exempted before she started: the row is there without a start.
  const [started] = await tx
    .update(workbookProgress)
    .set({ startedAt: sql`now()`, versionId: a.version.id, revision: p!.revision + 1, updatedAt: sql`now()` })
    .where(progressWhere(a))
    .returning();
  return started!;
}

/**
 * Keeps work that is not becoming the current version. While the same text for the same version and question is open
 * for her, there is no second copy of it; one she has resolved or deleted does not count. Ids are random, so they say
 * nothing about what is in a copy.
 */
export async function keepCopy(
  tx: Tx,
  userId: string,
  a: WorkbookAccess,
  copy: {
    kind: (typeof SAVED_COPY_KINDS)[number];
    reason: (typeof SAVED_COPY_REASONS)[number];
    versionId: string;
    blockId?: string;
    payload: Record<string, unknown>;
  },
) {
  // One request at a time looks and adds: a request sent twice must not keep two.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`workbook-copy:${a.enrolment.id}:${a.activity.id}`}, 0))`);
  const [open] = await tx
    .select({ id: workbookSavedCopies.id })
    .from(workbookSavedCopies)
    .where(
      and(
        eq(workbookSavedCopies.userId, userId),
        eq(workbookSavedCopies.enrolmentId, a.enrolment.id),
        eq(workbookSavedCopies.activityId, a.activity.id),
        eq(workbookSavedCopies.versionId, copy.versionId),
        eq(workbookSavedCopies.reason, copy.reason),
        copy.blockId ? eq(workbookSavedCopies.blockId, copy.blockId) : isNull(workbookSavedCopies.blockId),
        isNull(workbookSavedCopies.resolvedAt),
        sql`${workbookSavedCopies.payload} = ${JSON.stringify(copy.payload)}::jsonb`,
      ),
    )
    .limit(1);
  if (open) return;
  await tx.insert(workbookSavedCopies).values({
    id: randomUUID(),
    userId,
    programmeId: a.enrolment.programmeId,
    enrolmentId: a.enrolment.id,
    activityId: a.activity.id,
    versionId: copy.versionId,
    blockId: copy.blockId,
    kind: copy.kind,
    reason: copy.reason,
    payload: copy.payload,
  });
}

const workOf = (attempt: AttemptRow | null, p: ProgressRow | undefined, answers = (attempt?.answers ?? {}) as Answers): Work => ({
  attempt: attempt?.attempt ?? 0,
  revision: attempt?.status === "draft" ? attempt.revision : 0,
  answers,
  parts: (p?.parts ?? []) as string[],
  resume: (p?.resume ?? {}) as Resume,
});

/** What her next attempt starts from: the answers that were sent back. `left` is what a newer version has no place for. */
export async function seedOf(tx: Tx, a: WorkbookAccess, sentBack: AttemptRow | null): Promise<{ answers: Answers; left: Record<string, unknown> }> {
  if (sentBack?.status !== "changes_requested") return { answers: {}, left: {} };
  const answers = (sentBack.answers ?? {}) as Answers;
  if (sentBack.activityVersionId === a.version.id) return { answers, left: {} };
  const was = (await definitionsOf(tx, [sentBack.activityVersionId!])).get(sentBack.activityVersionId!)!;
  const { moved, left } = moveAnswers(was, a.version.definition, answers);
  return { answers: moved as Answers, left };
}

/** The one place an attempt at a workbook task is started. */
export async function createDraft(tx: Tx, userId: string, a: WorkbookAccess, previous: AttemptRow | null, answers: Answers, left: Record<string, unknown>) {
  if (Object.keys(left).length) {
    await keepCopy(tx, userId, a, { kind: "answers", reason: "version_move", versionId: previous!.activityVersionId!, payload: left });
  }
  const [row] = await tx
    .insert(assignmentSubmissions)
    .values({
      assignmentId: a.release.assignmentId!,
      programmeId: a.enrolment.programmeId,
      enrolmentId: a.enrolment.id,
      attempt: (previous?.attempt ?? 0) + 1,
      activityVersionId: a.version.id,
      answers,
      revision: 1,
    })
    .returning();
  return row!;
}

/** "Start", or starting again on work sent back. Looking at a page does not call this. */
export function openActivity(db: Db, userId: string, activityId: string, opts: { versionId: string; enrolmentId?: string }): Promise<SaveResult> {
  return safely(() =>
    inActivity(db, userId, activityId, opts.enrolmentId, async (tx, a, latest): Promise<SaveResult> => {
      const why = closedTo(a) ?? (onVersion(a, opts.versionId) ? null : "version_unknown");
      if (why) return refused(why);
      const p = await startedProgress(tx, a);
      if (latest?.status !== "changes_requested") return { ok: true, ...workOf(latest, p) };
      const seed = await seedOf(tx, a, latest);
      return { ok: true, ...workOf(await createDraft(tx, userId, a, latest, seed.answers, seed.left), p) };
    }),
  );
}

// ── saving ──────────────────────────────────────────────────────────────────

const isPlain = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
/** Own properties only: `constructor` is a legal block id. */
const own = (o: Record<string, unknown>, k: string): Answer | undefined => {
  const v = Object.hasOwn(o, k) ? (o[k] as Answer) : undefined;
  return v === "" || (Array.isArray(v) && v.length === 0) ? undefined : v;
};
export const same = (x: unknown, y: unknown) =>
  Array.isArray(x) && Array.isArray(y) ? canonicalJson([...x].sort()) === canonicalJson([...y].sort()) : x === y;

/** The size the database measures. */
async function bytesOf(tx: Tx, value: unknown): Promise<number> {
  const { rows } = await tx.execute(sql`SELECT octet_length(${JSON.stringify(value)}::jsonb::text) AS n`);
  return Number((rows[0] as { n: number }).n);
}

const isPicks = (v: unknown): v is Practice => isPlain(v) && Object.values(v).every((x) => isPlain(x) && Object.values(x).every((o) => typeof o === "string"));

/** The picks that are of the definition: its practice blocks, their items and those items' options. */
function practiceOf(def: Activity, picks: Practice): Practice {
  return Object.fromEntries(
    def.parts
      .flatMap((p) => p.blocks)
      .flatMap((b) => {
        if (b.type !== "practice" || !Object.hasOwn(picks, b.id)) return [];
        const made = picks[b.id]!;
        const items = b.items.flatMap((i) => (Object.hasOwn(made, i.id) && i.options.some((o) => o.id === made[i.id]) ? [[i.id, made[i.id]!] as const] : []));
        return items.length ? [[b.id, Object.fromEntries(items)] as const] : [];
      }),
  );
}

/** The request, checked against the version she works on. null: not something a page of ours would send. */
function readResume(def: Activity, raw: unknown): Resume | null | undefined {
  if (raw === undefined) return undefined;
  if (!isPlain(raw) || (raw.part !== undefined && typeof raw.part !== "string") || (raw.video !== undefined && !isPlain(raw.video))) return null;
  if (raw.practice !== undefined && !isPicks(raw.practice)) return null;
  const video = Object.entries((raw.video ?? {}) as Record<string, unknown>);
  if (video.some(([, s]) => typeof s !== "number" || !Number.isFinite(s) || s < 0)) return null;
  const media = new Set(mediaIds(def));
  return {
    part: def.parts.some((p) => p.id === raw.part) ? (raw.part as string) : undefined,
    video: Object.fromEntries(video.map(([id, at]) => [id.toLowerCase(), at]).filter(([id]) => media.has(id as string))) as Record<string, number>,
    practice: raw.practice === undefined ? undefined : practiceOf(def, raw.practice as Practice),
  };
}

/** The part she is in is the latest one said; a video's position is the furthest reached (plan F8); a practice pick is the last one made. */
function mergeResume(def: Activity, was: Resume, now: Resume): Resume {
  const video = { ...was.video };
  for (const [id, seconds] of Object.entries(now.video ?? {})) video[id] = Math.max(video[id] ?? 0, seconds);
  const part = now.part ?? was.part;
  // A page that says nothing of practice leaves the picks as they are.
  let practice = was.practice;
  if (now.practice) {
    const all: Practice = { ...was.practice };
    for (const [block, items] of Object.entries(now.practice)) all[block] = { ...(Object.hasOwn(all, block) ? all[block] : {}), ...items };
    const next = practiceOf(def, all);
    // Over the limit the new picks are left out; the rest of the save stands.
    if (JSON.stringify(next).length <= MAX_PRACTICE_BYTES) practice = next;
  }
  return { ...(part ? { part } : {}), ...(Object.keys(video).length ? { video } : {}), ...(practice && Object.keys(practice).length ? { practice } : {}) };
}

async function writeProgress(tx: Tx, p: ProgressRow, add: string[], def: Activity, resume: Resume | undefined): Promise<ProgressRow> {
  const had = p.parts as string[];
  const parts = [...new Set([...had, ...add])];
  const next = resume ? mergeResume(def, p.resume as Resume, resume) : (p.resume as Resume);
  if (parts.length === had.length && canonicalJson(next) === canonicalJson(p.resume)) return p;
  const [row] = await tx
    .update(workbookProgress)
    .set({ parts, resume: next, revision: p.revision + 1, updatedAt: sql`now()` })
    .where(eq(workbookProgress.id, p.id))
    .returning();
  return row!;
}

/**
 * Saves the questions she changed, over what is there now. A question that is not
 * what she saw (`base`) keeps the server's answer, hers goes to a saved copy and
 * the request answers `revision_conflict`; her other questions are saved all the
 * same. Answers to hidden questions stay in the draft.
 */
export function saveAnswers(db: Db, userId: string, input: SaveInput): Promise<SaveResult> {
  return safely(() =>
    inActivity(db, userId, input.activityId, input.enrolmentId, async (tx, a, latest): Promise<SaveResult> => {
      // Withdrawn: nothing new is taken, and the database keeps no copy either.
      if (a.enrolment.status === "withdrawn") return refused("enrolment_closed");
      // What was typed is read against the version it was typed into.
      const sameVersion = onVersion(a, input.versionId);
      const written = sameVersion ? { id: a.version.id, definition: a.version.definition } : await writtenFor(tx, a, input.versionId);
      if (!written) return refused("version_unknown");
      const def = written.definition;
      const checked = checkAnswers(def, input.answers, "draft");
      if (!checked.ok) return { ok: false, error: "invalid_answers", problems: checked.problems };
      const resume = readResume(def, input.resume);
      const { base, baseRevision, parts = [] } = input;
      const sent = Object.keys(input.answers as object).map((k) => [k, own(checked.answers, k)] as const);
      if (
        !Number.isInteger(baseRevision) ||
        baseRevision < 0 ||
        (base === undefined ? sent.length > 0 : !isPlain(base)) ||
        !Array.isArray(parts) ||
        parts.some((x) => typeof x !== "string") ||
        resume === null
      ) {
        return refused("invalid_answers");
      }
      // A confirm activity has no task, so nowhere to put an answer.
      if (sent.length && !a.release.assignmentId) return refused("invalid_answers");
      if ((await bytesOf(tx, checked.answers)) > MAX_BYTES) return refused("too_large");
      if (!sameVersion) {
        // Nothing of another version is stored as an answer: what she typed is kept beside that version.
        const payload = Object.fromEntries(sent.filter(([, mine]) => mine !== undefined));
        if (Object.keys(payload).length) await keepCopy(tx, userId, a, { kind: "answers", reason: "version_move", versionId: written.id, payload });
        return refused("version_unknown");
      }

      const draft = latest?.status === "draft" ? latest : null;
      const submitted = latest && !draft && latest.status !== "changes_requested" ? latest : null;
      const seed = draft || submitted ? { answers: (latest!.answers ?? {}) as Answers, left: {} } : await seedOf(tx, a, latest);
      const current = seed.answers;
      const differing = sent.filter(([k, mine]) => !same(mine, own(current, k)));
      const keep = async (reason: "draft_conflict" | "second_submission", keys: string[]) => {
        const payload = Object.fromEntries(differing.filter(([k, mine]) => keys.includes(k) && mine !== undefined));
        if (Object.keys(payload).length === 0) return;
        await keepCopy(tx, userId, a, { kind: "answers", reason, versionId: a.version.id, payload });
      };
      const everything = differing.map(([k]) => k);
      const [had] = await tx.select().from(workbookProgress).where(progressWhere(a));
      if (submitted) {
        await keep("second_submission", everything);
        return { ok: false, error: "already_submitted", ...workOf(submitted, had) };
      }
      const why = closedTo(a);
      if (why) {
        await keep("draft_conflict", everything);
        return { ok: false, error: why, ...workOf(draft ?? latest, had, current) };
      }

      const merged: Answers = { ...current };
      const conflicts: string[] = [];
      let changed = false;
      for (const [k, mine] of differing) {
        // What she saw decides.
        if (!same(own(current, k), own(base as Record<string, unknown>, k))) {
          conflicts.push(k);
          continue;
        }
        changed = true;
        if (mine === undefined) delete merged[k];
        else merged[k] = mine;
      }
      if (changed && (await bytesOf(tx, merged)) > MAX_BYTES) return refused("too_large");

      const ticks = mergeParts([], parts as string[], def);
      let progress: ProgressRow | undefined = had;
      if (changed || ticks.length || resume) progress = await writeProgress(tx, await startedProgress(tx, a), ticks, def, resume);
      await keep("draft_conflict", conflicts);
      let attempt = draft;
      if (changed) {
        attempt = draft
          ? (
              await tx
                .update(assignmentSubmissions)
                .set({ answers: merged, revision: draft.revision + 1, updatedAt: sql`now()` })
                .where(eq(assignmentSubmissions.id, draft.id))
                .returning()
            )[0]!
          : await createDraft(tx, userId, a, latest, merged, seed.left);
      }
      const work = workOf(attempt ?? latest, progress, changed ? merged : current);
      return conflicts.length ? { ok: false, error: "revision_conflict", conflicts, ...work } : { ok: true, ...work };
    }),
  );
}

/** The ticks and passed parts as "Mark as done" counts them: the last part shown is passed by tapping it. */
export function withLastPart(def: Activity, had: readonly string[]): string[] {
  const last = visibleParts(def, {}).at(-1)?.part.id;
  return mergeParts(had, last ? [last] : [], def);
}

/** "Mark as done" on an activity that hands nothing in. Once done it stays done, so a repeat answers the same. */
export function finishConfirm(db: Db, userId: string, activityId: string, opts: { versionId: string; enrolmentId?: string }): Promise<SaveResult> {
  return safely(() =>
    inActivity(db, userId, activityId, opts.enrolmentId, async (tx, a): Promise<SaveResult> => {
      if (a.release.donePolicy !== "confirm") return refused("forbidden");
      if (!onVersion(a, opts.versionId)) return refused("version_unknown");
      const [had] = await tx.select().from(workbookProgress).where(progressWhere(a)).for("update");
      if (had?.doneAt) return { ok: true, ...workOf(null, had) };
      const why = closedTo(a);
      if (why) return refused(why);
      const def = a.version.definition;
      const done = withLastPart(def, (had?.parts ?? []) as string[]);
      if (!readyToFinish(def, {}, done)) {
        const unfinished = partsProgress(def, {}, done).parts.filter((x) => !x.finished);
        return { ok: false, error: "invalid_answers", problems: unfinished.map((x) => ({ block: x.id, code: "required" as const })) };
      }
      const p = await startedProgress(tx, a);
      // Another request finished it while this one waited for the row.
      if (p.doneAt) return { ok: true, ...workOf(null, p) };
      const [row] = await tx
        .update(workbookProgress)
        .set({ parts: [...new Set([...(p.parts as string[]), ...done])], doneAt: sql`now()`, revision: p.revision + 1, updatedAt: sql`now()` })
        .where(eq(workbookProgress.id, p.id))
        .returning();
      return { ok: true, ...workOf(null, row) };
    }),
  );
}
