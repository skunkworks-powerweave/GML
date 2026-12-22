// The workbook rules every user of an activity shares: what is visible, what
// an answer may be, how far a person has got, what moves to a new version, and
// what must be true before publishing. Pure functions over a parsed Activity.
//
// Answers and progress come from outside (a browser, a phone, a database), so
// they are never trusted: lookups use own properties only (an id such as
// `constructor` is legal and must not find Object.prototype), and results are
// built with Object.fromEntries so a key called `__proto__` stays a plain key.

import { MAX_ANSWER_CHARS, type Activity, type Answer, type Answers, type Block, type Part, type Problem, type Question } from "./schema";

/** What jsonb cannot store: NUL, and half of a surrogate pair (with `u`, a whole pair does not match). */
const UNSTORABLE = /[\u0000\ud800-\udfff]/u;
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (v === null || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
/** An answer exists when it has a non-blank text or at least one choice. */
const filled = (v: unknown) => (typeof v === "string" ? v.trim() !== "" : Array.isArray(v) && v.length > 0);
const questionsOf = (a: Activity) =>
  new Map(a.parts.flatMap((p) => p.blocks).flatMap((b): [string, Question][] => (b.type === "choice" || b.type === "longText" ? [[b.id, b]] : [])));

// ---- visibility ----------------------------------------------------------------

function selected(answers: unknown, id: string): string[] {
  if (!isPlain(answers) || !has(answers, id) || !Array.isArray(answers[id])) return [];
  return (answers[id] as unknown[]).filter((x): x is string => typeof x === "string");
}
const shown = (b: Block, answers: unknown) => !b.showIf || selected(answers, b.showIf.block).some((o) => b.showIf!.is.includes(o));

/** Parts that still have a block to show, each with its shown blocks. */
export function visibleParts(activity: Activity, answers: unknown): { part: Part; blocks: Block[] }[] {
  return activity.parts.map((part) => ({ part, blocks: part.blocks.filter((b) => shown(b, answers)) })).filter((p) => p.blocks.length > 0);
}

/** Blocks in order, those whose condition is not met removed. */
export function visibleBlocks(activity: Activity, answers: unknown): Block[] {
  return visibleParts(activity, answers).flatMap((p) => p.blocks);
}

// ---- answers -------------------------------------------------------------------

export type AnswerCode = "required" | "unknown" | "bad_option" | "too_many" | "too_long" | "wrong_type" | "empty";
export type AnswerProblem = { block: string; code: AnswerCode };
export type AnswerCheck = { ok: true; answers: Answers; hidden: Answers } | { ok: false; problems: AnswerProblem[] };

/** Why one value cannot be the answer to one question; null when it can. Empty answers pass. */
function fault(q: Question, v: unknown): AnswerCode | null {
  if (q.type === "longText") {
    if (typeof v !== "string" || UNSTORABLE.test(v)) return "wrong_type";
    const limit = q.max ?? MAX_ANSWER_CHARS;
    return v.length > limit && Array.from(v).length > limit ? "too_long" : null; // characters, not UTF-16 units
  }
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return "wrong_type";
  const known = new Set(q.options.map((o) => o.id));
  if (v.some((x) => !known.has(x))) return "bad_option";
  if (v.length > (q.multiple ? (q.max ?? v.length) : 1)) return "too_many";
  return new Set(v).size === v.length ? null : "bad_option";
}

/**
 * Check a person's answers against the activity. `draft`: shapes, option ids,
 * lengths and ids are checked; missing required answers are fine and hidden
 * answers stay where they are. `submit`: also every shown required question is
 * answered and something is answered; `answers` keeps the shown ones and
 * `hidden` the answers to questions that are now hidden. Nothing is ever cut.
 */
export function checkAnswers(activity: Activity, answers: unknown, mode: "draft" | "submit"): AnswerCheck {
  if (!isPlain(answers)) return { ok: false, problems: [{ block: "", code: "wrong_type" }] };
  const questions = questionsOf(activity);
  const problems: AnswerProblem[] = [];
  const clean: [string, Answer][] = [];
  for (const [id, v] of Object.entries(answers)) {
    const q = questions.get(id);
    const code = q ? fault(q, v) : "unknown";
    if (code) problems.push({ block: id, code });
    else if (filled(v)) clean.push([id, Array.isArray(v) ? v.slice() : (v as string)]);
  }
  if (mode === "draft") return problems.length ? { ok: false, problems } : { ok: true, answers: Object.fromEntries(clean), hidden: {} };

  const visible = new Set(visibleBlocks(activity, Object.fromEntries(clean)).map((b) => b.id));
  const refused = new Set(problems.map((p) => p.block));
  const given = new Set(clean.map(([id]) => id));
  for (const q of questions.values()) {
    if (q.required && visible.has(q.id) && !given.has(q.id) && !refused.has(q.id)) problems.push({ block: q.id, code: "required" });
  }
  const mine = clean.filter(([id]) => visible.has(id));
  if (!problems.length && !mine.length) problems.push({ block: "", code: "empty" });
  if (problems.length) return { ok: false, problems };
  return { ok: true, answers: Object.fromEntries(mine), hidden: Object.fromEntries(clean.filter(([id]) => !visible.has(id))) };
}

/**
 * "Move my answers to the new version": an answer moves only when the target
 * has the same block id and type and accepts it as it stands. Everything else
 * is returned in `left`; nothing disappears.
 */
export function moveAnswers(from: Activity, to: Activity, answers: unknown): { moved: Record<string, unknown>; left: Record<string, unknown> } {
  const was = questionsOf(from);
  const now = questionsOf(to);
  const moved: [string, unknown][] = [];
  const left: [string, unknown][] = [];
  for (const [id, v] of isPlain(answers) ? Object.entries(answers) : []) {
    const a = was.get(id);
    const b = now.get(id);
    (a && b && a.type === b.type && !fault(b, v) ? moved : left).push([id, v]);
  }
  return { moved: Object.fromEntries(moved), left: Object.fromEntries(left) };
}

// ---- progress ------------------------------------------------------------------

export type PartsProgress = { parts: { id: string; finished: boolean }[]; finished: number; total: number };

/**
 * Progress over the parts shown to this person (a part whose blocks are all
 * hidden is not counted). `done` is the stored set of passed part ids and
 * ticked acknowledge ids. A part is finished when it was passed, every shown
 * required question in it is answered and every shown required tick is done.
 */
export function partsProgress(activity: Activity, answers: unknown, done: readonly string[]): PartsProgress {
  const ticked = new Set(Array.isArray(done) ? done : []);
  const given = (id: string) => isPlain(answers) && has(answers, id) && filled(answers[id]);
  const parts = visibleParts(activity, answers).map(({ part, blocks }) => ({
    id: part.id,
    finished:
      ticked.has(part.id) &&
      blocks.every((b) => {
        if (b.type === "acknowledge") return !b.required || ticked.has(b.id);
        if (b.type === "choice" || b.type === "longText") return !b.required || given(b.id);
        return true;
      }),
  }));
  const finished = parts.filter((p) => p.finished).length;
  return { parts, finished, total: parts.length };
}

/** Every shown part is finished. Nothing to show is never ready. */
export function readyToFinish(activity: Activity, answers: unknown, done: readonly string[]): boolean {
  const p = partsProgress(activity, answers, done);
  return p.total > 0 && p.finished === p.total;
}

/**
 * Set union of two stored progress lists. With the activity, only ids it can
 * hold (its parts and acknowledge blocks) stay, in the order of the definition,
 * so the result does not depend on which device merged first. Without it: first-seen order.
 */
export function mergeParts(a: readonly string[], b: readonly string[], activity?: Activity): string[] {
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  const union = new Set([...strings(a), ...strings(b)]);
  if (!activity) return [...union];
  const order = activity.parts.flatMap((p) => [p.id, ...p.blocks.flatMap((x) => (x.type === "acknowledge" ? [x.id] : []))]);
  return order.filter((id) => union.has(id));
}

// ---- publishing ----------------------------------------------------------------

export type MediaFacts = { rights: string; kind: string };

/** What stops a version being published: blank English, a choice with no options, media that is missing, not approved or of the wrong kind. */
export function publishProblems(activity: Activity, media: ReadonlyMap<string, MediaFacts>): Problem[] {
  const out: Problem[] = [];
  const walk = (v: unknown, path: string[]) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, String(i)]));
    else if (v !== null && typeof v === "object") {
      if (Object.keys(v).every((k) => k === "en" || k === "hi" || k === "bo")) {
        const en = (v as { en?: unknown }).en; // a Text
        if (typeof en !== "string" || en.trim() === "") out.push({ where: [...path, "en"].join("."), code: "missing_en" });
      } else for (const [k, x] of Object.entries(v)) walk(x, [...path, k]);
    }
  };
  walk(activity, []);
  activity.parts.forEach((p, i) =>
    p.blocks.forEach((b, j) => {
      const at = `parts.${i}.blocks.${j}`;
      if (b.type === "choice" && b.options.length === 0) out.push({ where: `${at}.options`, code: "empty_choice" });
      if ((b.type !== "video" && b.type !== "reading") || b.mediaId === undefined) return;
      const m = media.get(b.mediaId);
      if (!m) out.push({ where: `${at}.mediaId`, code: "media_absent" });
      else {
        if (m.rights !== "approved") out.push({ where: `${at}.mediaId`, code: "media_not_approved" });
        if (m.kind !== (b.type === "video" ? "video" : "text")) out.push({ where: `${at}.mediaId`, code: "media_wrong_kind" });
      }
    }),
  );
  return out;
}
