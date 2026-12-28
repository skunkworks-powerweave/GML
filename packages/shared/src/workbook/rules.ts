// The workbook rules every user of an activity shares: which keys it is
// answered with, what is visible, what an answer may be, how far a person has
// got, what moves to a new version, and what must be true before publishing.
// Pure functions over a parsed Activity.
//
// Answers and progress come from outside (a browser, a phone, a database), so
// they are never trusted: lookups use own properties only (an id such as
// `constructor` is legal and must not find Object.prototype), and results are
// built with Object.fromEntries so a key called `__proto__` stays a plain key.

import {
  CELL_CHARS,
  MAX_ANSWER_CHARS,
  SHORT_ANSWER_CHARS,
  type Activity,
  type Answer,
  type Answers,
  type Block,
  type Part,
  type Problem,
  type Question,
  type Text,
} from "./schema";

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

// ---- what is answered ----------------------------------------------------------

/**
 * One thing that can be answered: a question, or one cell of a table with the
 * key `block.row.column` (a dot is in no id, so a cell's key is never a block's).
 * `labels` is the way to it in words; `max` counts characters, or choices.
 */
export type Field = {
  key: string;
  block: string;
  part: string;
  type: "text" | "choice";
  labels: Text[];
  required: boolean;
  max: number;
  options?: { id: string; label: Text }[];
  multiple?: boolean;
  showIf?: Block["showIf"];
};

/** A row that has a number for a name reads the same in every language. */
const numbered = (n: number): { id: string; label: Text } => ({ id: `r${n}`, label: { en: `${n}`, hi: `${n}`, bo: `${n}` } });

function fieldsIn(part: string, b: Block): Field[] {
  const at = { block: b.id, part, ...(b.showIf ? { showIf: b.showIf } : {}) };
  const written = (max: number, required: boolean, key: string, labels: Text[]): Field => ({ ...at, key, type: "text", labels, required, max });
  switch (b.type) {
    case "choice":
      return [{ ...at, key: b.id, type: "choice", labels: [b.label], required: b.required, max: b.multiple ? (b.max ?? b.options.length) : 1, options: b.options, multiple: b.multiple }];
    case "longText":
      return [written(b.max ?? MAX_ANSWER_CHARS, b.required, b.id, [b.label])];
    case "shortText":
      return [written(b.max ?? SHORT_ANSWER_CHARS, b.required, b.id, [b.label])];
    case "rows": {
      const rows = b.rows ?? Array.from({ length: b.slots ?? 0 }, (_, i) => numbered(i + 1));
      return rows.flatMap((row) => b.columns.map((c) => written(c.max ?? CELL_CHARS, false, `${b.id}.${row.id}.${c.id}`, [b.label, row.label, c.label])));
    }
    // Nothing of these is an answer. No default: a new type does not compile until it is placed.
    case "text":
    case "reading":
    case "cards":
    case "video":
    case "acknowledge":
    case "note":
    case "practice":
    case "classActivity":
    case "diagram":
    case "image":
    case "file":
    case "link":
    case "upload":
      return [];
  }
}

/** Every key an activity can be answered with, in the order of the definition. The one place that knows them. */
export const fieldsOf = (activity: Activity): Field[] => activity.parts.flatMap((p) => p.blocks.flatMap((b) => fieldsIn(p.id, b)));

/** A block that is answered. */
export const isQuestion = (b: Block): b is Question => fieldsIn("", b).length > 0;

/** The way to a field as one Text, in a language only when every step of it has that language. */
export function labelText(labels: readonly Text[]): Text {
  const join = (lang: keyof Text) => (labels.every((l) => l[lang] !== undefined) ? labels.map((l) => l[lang]).join(" – ") : undefined);
  const hi = join("hi");
  const bo = join("bo");
  return { en: join("en")!, ...(hi === undefined ? {} : { hi }), ...(bo === undefined ? {} : { bo }) };
}

/** Does the block still ask for something? A table asks for `minRows` rows with a cell filled. */
function lacks(b: Block, answered: (key: string) => boolean): boolean {
  const fields = fieldsIn("", b);
  if (b.type === "rows") return new Set(fields.filter((f) => answered(f.key)).map((f) => f.key.split(".")[1])).size < (b.minRows ?? 0);
  return fields.some((f) => f.required && !answered(f.key));
}

/** The lines of a list of someone's answers: each question; a table only its filled cells, or itself once when it has none. */
export function answerLines(blocks: readonly Block[], answers: unknown): { key: string; block: Question; labels: Text[] }[] {
  return blocks.filter(isQuestion).flatMap((b) => {
    const all = fieldsIn("", b);
    const used = b.type === "rows" ? all.filter((f) => isPlain(answers) && has(answers, f.key) && filled(answers[f.key])) : all;
    return used.length ? used.map((f) => ({ key: f.key, block: b, labels: f.labels })) : [{ key: b.id, block: b, labels: [b.label] }];
  });
}

// ---- a table on a screen, and the check page -----------------------------------

type Table = Extract<Block, { type: "rows" }>;
/** A row of a table: `name` of a named one, `number` of a numbered one. */
export type TableRow = { id: string; number?: number; name?: Text; cells: Field[] };

const rowOf = (key: string) => key.split(".")[1]!;

/**
 * The rows of a table on her screen, website and phone alike: the named ones, or of the numbered ones those up to
 * the last used one and one empty one (to read: the used ones, at least one). `kept`: a cell that shows something
 * beside its answer (a conflict, a saved copy) is used too. `opened`: how many "Add a row" has shown. `more`:
 * what it would show next, or null.
 */
export function tableRows(block: Table, answers: unknown, answering: boolean, opened: number, kept: (key: string) => boolean = () => false): { rows: TableRow[]; more: number | null } {
  const cells = new Map<string, Field[]>();
  for (const f of fieldsIn("", block)) cells.set(rowOf(f.key), [...(cells.get(rowOf(f.key)) ?? []), f]);
  const all = [...cells].map(([id, of], i): TableRow => (block.slots ? { id, number: i + 1, cells: of } : { id, name: of[0]!.labels[1]!, cells: of }));
  if (!block.slots) return { rows: all, more: null };
  const used = (key: string) => kept(key) || (isPlain(answers) && has(answers, key) && filled(answers[key]));
  const last = all.reduce((at, row, i) => (row.cells.some((f) => used(f.key)) ? i + 1 : at), 0);
  const count = answering ? Math.min(all.length, Math.max(last + 1, opened)) : Math.max(last, 1);
  return { rows: all.slice(0, count), more: answering && count < all.length ? count + 1 : null };
}

export type CheckCard = { key: string; block: Question; title: Text; lines: { key: string; name?: Text; number?: number }[] };

/** The cards of the check page: one for each answer; a table of one column is one card, its title once and then its rows. */
export function checkCards(blocks: readonly Block[], answers: unknown): CheckCard[] {
  const cards: CheckCard[] = [];
  for (const { key, block, labels } of answerLines(blocks, answers)) {
    if (block.type !== "rows" || block.columns.length > 1) {
      cards.push({ key, block, title: labelText(labels), lines: [{ key }] });
      continue;
    }
    // A table with nothing in it is listed once, by itself.
    const row = key === block.id ? {} : block.slots ? { number: Number(rowOf(key).slice(1)) } : { name: labels[1] };
    const card = cards.find((c) => c.key === block.id);
    if (card) card.lines.push({ key, ...row });
    else cards.push({ key: block.id, block, title: block.label, lines: [{ key, ...row }] });
  }
  return cards;
}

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
/** `block` is the key of the field, or the block's id when the block as a whole lacks something. */
export type AnswerProblem = { block: string; code: AnswerCode };
export type AnswerCheck = { ok: true; answers: Answers; hidden: Answers } | { ok: false; problems: AnswerProblem[] };

/** Why one value cannot be the answer to one field; null when it can. Empty answers pass. */
function fault(f: Field, v: unknown): AnswerCode | null {
  if (f.type === "text") {
    if (typeof v !== "string" || UNSTORABLE.test(v)) return "wrong_type";
    return v.length > f.max && Array.from(v).length > f.max ? "too_long" : null; // characters, not UTF-16 units
  }
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return "wrong_type";
  const known = new Set(f.options!.map((o) => o.id));
  if (v.some((x) => !known.has(x as string))) return "bad_option";
  // More than every option can only be a repeat, which is said below.
  if (v.length > f.max && (!f.multiple || f.max < f.options!.length)) return "too_many";
  return new Set(v).size === v.length ? null : "bad_option";
}

const byKey = (a: Activity) => new Map(fieldsOf(a).map((f) => [f.key, f]));

/**
 * Check a person's answers against the activity. `draft`: shapes, option ids,
 * lengths and keys are checked; missing required answers are fine and hidden
 * answers stay where they are. `submit`: also nothing shown that is required is
 * lacking and something is answered; `answers` keeps the shown ones and
 * `hidden` the answers to questions that are now hidden. Nothing is ever cut.
 */
export function checkAnswers(activity: Activity, answers: unknown, mode: "draft" | "submit"): AnswerCheck {
  if (!isPlain(answers)) return { ok: false, problems: [{ block: "", code: "wrong_type" }] };
  const fields = byKey(activity);
  const problems: AnswerProblem[] = [];
  const clean: [string, Answer][] = [];
  for (const [key, v] of Object.entries(answers)) {
    const f = fields.get(key);
    const code = f ? fault(f, v) : "unknown";
    if (code) problems.push({ block: key, code });
    else if (filled(v)) clean.push([key, Array.isArray(v) ? v.slice() : (v as string)]);
  }
  if (mode === "draft") return problems.length ? { ok: false, problems } : { ok: true, answers: Object.fromEntries(clean), hidden: {} };

  const showing = visibleBlocks(activity, Object.fromEntries(clean));
  const visible = new Set(showing.map((b) => b.id));
  // What was refused is not also asked for.
  const there = new Set([...problems.map((p) => p.block), ...clean.map(([key]) => key)]);
  for (const b of showing) if (lacks(b, (key) => there.has(key))) problems.push({ block: b.id, code: "required" });
  const mine = clean.filter(([key]) => visible.has(fields.get(key)!.block));
  if (!problems.length && !mine.length) problems.push({ block: "", code: "empty" });
  if (problems.length) return { ok: false, problems };
  return { ok: true, answers: Object.fromEntries(mine), hidden: Object.fromEntries(clean.filter(([key]) => !visible.has(fields.get(key)!.block))) };
}

/**
 * "Move my answers to the new version": an answer moves only when the target
 * has the same key in a block of the same type and accepts it as it stands.
 * Everything else is returned in `left`; nothing disappears.
 */
export function moveAnswers(from: Activity, to: Activity, answers: unknown): { moved: Record<string, unknown>; left: Record<string, unknown> } {
  const types = (a: Activity) => new Map(a.parts.flatMap((p) => p.blocks).map((b) => [b.id, b.type]));
  const [was, now, wasType, nowType] = [byKey(from), byKey(to), types(from), types(to)];
  const moved: [string, unknown][] = [];
  const left: [string, unknown][] = [];
  for (const [key, v] of isPlain(answers) ? Object.entries(answers) : []) {
    const a = was.get(key);
    const b = now.get(key);
    (a && b && wasType.get(a.block) === nowType.get(b.block) && !fault(b, v) ? moved : left).push([key, v]);
  }
  return { moved: Object.fromEntries(moved), left: Object.fromEntries(left) };
}

// ---- progress ------------------------------------------------------------------

export type PartsProgress = { parts: { id: string; finished: boolean }[]; finished: number; total: number };

/**
 * Progress over the parts shown to this person (a part whose blocks are all
 * hidden is not counted). `done` is the stored set of passed part ids and
 * ticked acknowledge ids. A part is finished when it was passed, nothing shown
 * in it that is required is lacking and every shown required tick is done.
 */
export function partsProgress(activity: Activity, answers: unknown, done: readonly string[]): PartsProgress {
  const ticked = new Set(Array.isArray(done) ? done : []);
  const given = (key: string) => isPlain(answers) && has(answers, key) && filled(answers[key]);
  const parts = visibleParts(activity, answers).map(({ part, blocks }) => ({
    id: part.id,
    finished: ticked.has(part.id) && blocks.every((b) => (b.type === "acknowledge" ? !b.required || ticked.has(b.id) : !lacks(b, given))),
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

/** `mimeType` is the stored file's, for media of kind `file`. */
export type MediaFacts = { rights: string; kind: string; mimeType?: string | null };

/** What each block that names media needs it to be: publishing checks it and the editor offers by it. */
export const MEDIA: Partial<Record<Block["type"], { kind: string; mimeType?: RegExp }>> = {
  video: { kind: "video" },
  reading: { kind: "text" },
  image: { kind: "file", mimeType: /^image\/(jpeg|png)$/ }, // what the document store takes (lib/documents.ts)
  file: { kind: "file", mimeType: /^application\/pdf$/ },
};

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
      if (b.type === "practice") {
        b.items.forEach((item, k) => {
          if (item.options.length === 0) out.push({ where: `${at}.items.${k}.options`, code: "empty_choice" });
          item.correct?.forEach((c, n) => {
            if (item.options.length && !item.options.some((o) => o.id === c)) out.push({ where: `${at}.items.${k}.correct.${n}`, code: "bad_option" });
          });
        });
      }
      const wants = MEDIA[b.type];
      if (!wants || !("mediaId" in b) || b.mediaId === undefined) return;
      const m = media.get(b.mediaId);
      if (!m) out.push({ where: `${at}.mediaId`, code: "media_absent" });
      else {
        if (m.rights !== "approved") out.push({ where: `${at}.mediaId`, code: "media_not_approved" });
        if (m.kind !== wants.kind || (wants.mimeType && !wants.mimeType.test(m.mimeType ?? ""))) out.push({ where: `${at}.mediaId`, code: "media_wrong_kind" });
      }
    }),
  );
  return out;
}
