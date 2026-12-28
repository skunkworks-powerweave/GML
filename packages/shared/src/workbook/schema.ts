// The workbook activity definition (CONTRACT.md and CONTRACT_PHASE4.md, schema 1):
// the zod schema, the one parser, and the small helpers that read a parsed definition.
// Plain TypeScript and zod only: web, server and phone load these same files.
// Error codes, never prose: the page says them in the person's language.

import { z } from "zod";

export const ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;
// Lower-case only, so the set found by `$.**.mediaId` compares equal to learning_media.id text.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAX_PARTS = 12;
export const MAX_BLOCKS = 60;
/** Default and ceiling for one long answer, in characters. */
export const MAX_ANSWER_CHARS = 20000;
/** Default limit of a short answer and of a table cell, in characters. */
export const SHORT_ANSWER_CHARS = 300;
export const CELL_CHARS = 500;
// https, a host, and no user name or password: no "@" before the path, and no "\", which a browser reads as "/".
// A pattern, not `new URL`: the phone's URL is incomplete.
const HTTPS_URL = /^https:\/\/[^\s/?#@\\\u0000-\u001f]+(?:[/?#][^\s\u0000-\u001f]*)?$/i;

export type Problem = { where: string; code: string };

// Every message below is the code the problem is reported with (see problemsOf).
const id = z.string().regex(ID_PATTERN, "bad_id");
const mediaId = z.string().regex(UUID_PATTERN, "bad_id");
const words = z.string().refine((s) => s.trim() !== "", "empty");
const text = z.object({ en: words, hi: words.optional(), bo: words.optional() }).strict();
const flag = z.boolean();

const list = <T extends z.ZodTypeAny>(of: T, max: number) => z.array(of).min(1, "empty").max(max, "too_many");
const count = (lowest: number, highest: number) => z.number().int().min(lowest, "out_of_range").max(highest, "out_of_range");
const option = z.object({ id, label: text }).strict();

const showIf = z.object({ block: id, is: z.array(id).min(1, "empty") }).strict();
const base = { id, showIf: showIf.optional() };

const block = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("text"), body: text }).strict(),
  z
    .object({
      ...base,
      type: z.literal("reading"),
      title: text,
      sections: z.array(z.object({ heading: text.optional(), paragraphs: z.array(text) }).strict()),
      mediaId: mediaId.optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("cards"),
      cards: z.array(z.object({ id, title: text, body: z.array(z.object({ label: text, text }).strict()) }).strict()),
    })
    .strict(),
  z.object({ ...base, type: z.literal("video"), mediaId, title: text }).strict(),
  z.object({ ...base, type: z.literal("acknowledge"), label: text, required: flag }).strict(),
  z
    .object({
      ...base,
      type: z.literal("choice"),
      label: text,
      help: text.optional(),
      options: z.array(option),
      /** Only how the options are drawn: each in exactly one group. */
      groups: z.array(z.object({ id, label: text, options: z.array(id).min(1, "empty") }).strict()).optional(),
      multiple: flag,
      max: z.number().int().min(1, "out_of_range").optional(),
      required: flag,
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("longText"),
      label: text,
      help: text.optional(),
      required: flag,
      max: count(1, MAX_ANSWER_CHARS).optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("note"),
      label: text,
      help: text.optional(),
      /** Word lists to tap into the private note. Nothing of them is stored but the note. */
      words: z.array(z.object({ id, label: text, words: z.array(text).min(1, "empty") }).strict()).optional(),
    })
    .strict(),
  z.object({ ...base, type: z.literal("shortText"), label: text, help: text.optional(), required: flag, max: count(1, 1000).optional() }).strict(),
  z
    .object({
      ...base,
      type: z.literal("rows"),
      label: text,
      help: text.optional(),
      columns: list(z.object({ id, label: text, max: count(1, 2000).optional() }).strict(), 6),
      /** Exactly one of `rows` (named) and `slots` (numbered, ids r1, r2, …); see crossChecks. */
      rows: list(option, 12).optional(),
      slots: count(1, 15).optional(),
      minRows: z.number().int().min(0, "out_of_range").optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("practice"),
      label: text,
      help: text.optional(),
      items: list(
        z.object({ id, prompt: text, options: z.array(option), correct: z.array(id).min(1, "empty").optional(), explanation: text.optional() }).strict(),
        12,
      ),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("classActivity"),
      title: text,
      steps: z.array(z.object({ id, text, minutes: z.number().int().min(1, "out_of_range").optional() }).strict()),
      group: text.optional(),
      materials: text.optional(),
      roles: z.array(z.object({ id, label: text, text }).strict()).optional(),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal("diagram"),
      title: text,
      levels: z.array(z.object({ boxes: list(text, 6) }).strict()).min(2, "out_of_range").max(8, "too_many"),
      explanation: text,
    })
    .strict(),
  z.object({ ...base, type: z.literal("image"), mediaId, alt: text, caption: text.optional() }).strict(),
  z.object({ ...base, type: z.literal("file"), mediaId, title: text }).strict(),
  z.object({ ...base, type: z.literal("link"), url: z.string().regex(HTTPS_URL, "wrong_type"), title: text, source: text }).strict(),
  z.object({ ...base, type: z.literal("upload"), label: text, help: text.optional() }).strict(),
]);

const part = z.object({ id, title: text, blocks: z.array(block) }).strict();

const activity = z
  .object({
    schema: z.literal(1),
    title: text,
    purpose: text,
    reviewed: z.array(z.enum(["hi", "bo"])).optional(),
    parts: z.array(part).min(1, "empty").max(MAX_PARTS, "too_many"),
  })
  .strict();

export type Text = z.infer<typeof text>;
export type Activity = z.infer<typeof activity>;
export type Part = Activity["parts"][number];
export type Block = Part["blocks"][number];
/** A block that is answered in `answers` (`isQuestion` in rules.ts). */
export type Question = Extract<Block, { type: "choice" | "longText" | "shortText" | "rows" }>;
export type Answer = string | string[];
export type Answers = Record<string, Answer>;

function problemsOf(error: z.ZodError): Problem[] {
  return error.issues.flatMap((i): Problem[] => {
    const at = (...more: (string | number)[]) => [...i.path, ...more].join(".");
    if (i.code === "unrecognized_keys") return i.keys.map((k) => ({ where: at(k), code: "unknown_key" }));
    if (i.code === "invalid_union_discriminator") return [{ where: at(), code: "unknown_type" }];
    if (i.code === "invalid_literal") return [{ where: at(), code: "bad_schema" }];
    if (i.code === "invalid_enum_value") return [{ where: at(), code: "wrong_type" }];
    if (i.code === "invalid_type") return [{ where: at(), code: i.received === "undefined" ? "missing" : "wrong_type" }];
    return [{ where: at(), code: /^[a-z_]+$/.test(i.message) ? i.message : i.code }];
  });
}

/** Rules that look across blocks; run only on a definition that already has the right shape. */
function crossChecks(a: Activity): Problem[] {
  const out: Problem[] = [];
  const seen = new Set<string>();
  const unique = (set: Set<string>, value: string, where: string) => {
    if (set.has(value)) out.push({ where, code: "duplicate_id" });
    set.add(value);
  };
  /** The ids of a list inside one block, unique among themselves. */
  const distinct = (items: readonly { id: string }[], where: string) => {
    const set = new Set<string>();
    items.forEach((x, k) => unique(set, x.id, `${where}.${k}.id`));
    return set;
  };
  const controllers = new Map<string, Set<string>>(); // earlier choice blocks without showIf -> their option ids
  let blocks = 0;
  let uploads = 0;
  a.parts.forEach((p, i) => {
    unique(seen, p.id, `parts.${i}.id`);
    p.blocks.forEach((b, j) => {
      const at = `parts.${i}.blocks.${j}`;
      blocks += 1;
      unique(seen, b.id, `${at}.id`);
      if (b.showIf) {
        const options = controllers.get(b.showIf.block);
        if (!options) out.push({ where: `${at}.showIf.block`, code: "bad_show_if" });
        else
          b.showIf.is.forEach((o, k) => {
            if (!options.has(o)) out.push({ where: `${at}.showIf.is.${k}`, code: "bad_show_if" });
          });
      }
      if (b.type === "choice") {
        const options = distinct(b.options, `${at}.options`);
        if (b.max !== undefined && (!b.multiple || b.max > b.options.length)) out.push({ where: `${at}.max`, code: "bad_max" });
        if (!b.showIf) controllers.set(b.id, options);
        if (b.groups) {
          distinct(b.groups, `${at}.groups`);
          const grouped = new Set<string>();
          b.groups.forEach((g, k) =>
            g.options.forEach((o, n) => {
              if (options.has(o)) unique(grouped, o, `${at}.groups.${k}.options.${n}`);
              else out.push({ where: `${at}.groups.${k}.options.${n}`, code: "bad_option" });
            }),
          );
          if (grouped.size < options.size) out.push({ where: `${at}.groups`, code: "missing" });
        }
      }
      if (b.type === "cards") distinct(b.cards, `${at}.cards`);
      if (b.type === "note" && b.words) distinct(b.words, `${at}.words`);
      if (b.type === "rows") {
        distinct(b.columns, `${at}.columns`);
        if (b.rows) distinct(b.rows, `${at}.rows`);
        if (!b.rows && !b.slots) out.push({ where: `${at}.rows`, code: "missing" });
        else if (b.rows && b.slots) out.push({ where: `${at}.slots`, code: "rows_or_slots" });
        else if ((b.minRows ?? 0) > (b.rows?.length ?? b.slots!)) out.push({ where: `${at}.minRows`, code: "out_of_range" });
      }
      if (b.type === "practice") {
        distinct(b.items, `${at}.items`);
        b.items.forEach((item, k) => distinct(item.options, `${at}.items.${k}.options`));
      }
      if (b.type === "classActivity") {
        distinct(b.steps, `${at}.steps`);
        distinct(b.roles ?? [], `${at}.roles`);
      }
      if (b.type === "upload" && ++uploads > 1) out.push({ where: `${at}.type`, code: "too_many" });
    });
  });
  if (blocks > MAX_BLOCKS) out.push({ where: "parts", code: "too_many" });
  return out;
}

export type ParseResult = { ok: true; activity: Activity } | { ok: false; problems: Problem[] };

/** Strict: unknown keys and unknown block types are problems. Never throws. */
export function parseActivity(input: unknown): ParseResult {
  const r = activity.safeParse(input);
  if (!r.success) return { ok: false, problems: problemsOf(r.error) };
  const problems = crossChecks(r.data);
  return problems.length ? { ok: false, problems } : { ok: true, activity: r.data };
}

/** Every `mediaId` in the definition (the reserved key), sorted and unique: what the database compares at publishing. */
export function mediaIds(activity: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "mediaId" && typeof x === "string") found.add(x);
        else walk(x);
      }
    }
  };
  walk(activity);
  return [...found].sort();
}

/** A language is shown only when the definition lists it as reviewed and the text exists; otherwise English, flagged. */
export function textFor(t: Text, locale: string, reviewed?: readonly string[]): { text: string; lang: "en" | "hi" | "bo"; fallback: boolean } {
  if (locale === "hi" || locale === "bo") {
    const own = t[locale];
    if (own !== undefined && own.trim() !== "" && reviewed?.includes(locale)) return { text: own, lang: locale, fallback: false };
  }
  return { text: t.en, lang: "en", fallback: locale !== "en" };
}
