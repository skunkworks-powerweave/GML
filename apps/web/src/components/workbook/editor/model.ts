// The curriculum editor's rules (spec 174, WP 4.3; plan D8, E4). Pure: the browser, the server actions and the tests load
// this same file.
//
// The editor changes the definition itself -- there is no second form of it -- so what it has no field for, it cannot
// lose. `FIELDS` says which fields each kind of block has; every form and every new item comes from it.

import { canonicalJson, parseActivity, type Activity, type Block, type Problem } from "@gml/shared/workbook";
import { meaning } from "@/lib/workbook/meaning";

export type Json = Record<string, unknown>;
export type Path = (string | number)[];
export type BlockType = Block["type"];
export const LANGUAGES = ["en", "hi", "bo"] as const;
export type Language = (typeof LANGUAGES)[number];

export const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
export const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
export const str = (v: unknown) => (typeof v === "string" ? v : "");

export const get = (root: unknown, path: Path): unknown => path.reduce<unknown>((at, k) => (at as Json | undefined)?.[k], root);

/** A copy with `value` at `path`; `undefined` takes the key, or the item of a list, away. */
export function put<T>(root: T, path: Path, value: unknown): T {
  if (!path.length) return value as T;
  const [k, ...rest] = path as [string | number, ...Path];
  const next = (Array.isArray(root) ? [...root] : { ...obj(root) }) as Record<string | number, unknown>;
  if (rest.length) next[k] = put(next[k], rest, value);
  else if (value !== undefined) next[k] = value;
  else if (Array.isArray(next)) next.splice(k as number, 1);
  else delete next[k];
  return next as T;
}

/** `text` in one language. An optional text with nothing left in any language is taken away. */
export function setText(root: Json, path: Path, language: Language, value: string, optional?: boolean): Json {
  const next: Json = { ...obj(get(root, path)) };
  if (value === "" && language !== "en") delete next[language];
  else next[language] = value;
  if (optional && LANGUAGES.every((l) => !next[l])) return put(root, path, undefined);
  // English is never absent from a text, so that the problems list can ask for it.
  next.en ??= "";
  return put(root, path, next);
}

/** Made here, never typed and never shown. */
export const newId = () => `n${Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => (b % 36).toString(36)).join("")}`;

// ── what each kind of block is made of ──────────────────────────────────────

/** `as`: the words for the field's label, when the key alone would not say them. */
export type Field = { key: string; as?: string } & (
  | { kind: "text"; optional?: boolean; long?: boolean }
  | { kind: "texts"; long?: boolean }
  | { kind: "flag" }
  | { kind: "number" }
  | { kind: "url" }
  | { kind: "media"; optional?: boolean }
  | { kind: "correct" }
  | { kind: "groups" }
  | { kind: "tableRows" }
  | { kind: "list"; of: Field[]; name: string; ids?: boolean; optional?: boolean; start?: number }
);
export type ListField = Extract<Field, { kind: "list" }>;

const text = (key: string, more: { as?: string; optional?: boolean; long?: boolean } = {}): Field => ({ kind: "text", key, ...more });
const number = (key: string, as?: string): Field => ({ kind: "number", key, ...(as ? { as } : {}) });
const flag = (key: string): Field => ({ kind: "flag", key });
const listOf = (key: string, name: string, of: Field[], more: { ids?: boolean; optional?: boolean; start?: number } = {}): ListField => ({ kind: "list", key, name, of, ...more });
const question = text("label", { as: "question", long: true });
const help = text("help", { optional: true, long: true });
const options = listOf("options", "option", [text("label", { as: "optionLabel" })], { ids: true, start: 2 });

export const ROWS = listOf("rows", "row", [text("label", { as: "rowName" })], { ids: true });

export const FIELDS: Record<BlockType, Field[]> = {
  text: [text("body", { long: true })],
  reading: [
    text("title"),
    listOf("sections", "section", [text("heading", { optional: true }), { kind: "texts", key: "paragraphs", long: true }]),
    { kind: "media", key: "mediaId", as: "rightsRecord", optional: true },
  ],
  cards: [listOf("cards", "card", [text("title"), listOf("body", "cardLine", [text("label", { as: "lineName" }), text("text", { long: true })])], { ids: true })],
  video: [{ kind: "media", key: "mediaId", as: "video" }, text("title")],
  acknowledge: [text("label", { as: "tickWords" }), flag("required")],
  choice: [question, help, options, flag("required"), flag("multiple"), number("max", "maxChoices"), { kind: "groups", key: "groups" }],
  longText: [question, help, flag("required"), number("max", "maxCharacters")],
  note: [
    text("label", { as: "noteQuestion", long: true }),
    help,
    listOf("words", "wordList", [text("label", { as: "wordListName" }), { kind: "texts", key: "words" }], { ids: true, optional: true }),
  ],
  shortText: [question, help, flag("required"), number("max", "maxCharacters")],
  rows: [
    text("label", { as: "tableName" }),
    help,
    listOf("columns", "column", [text("label", { as: "columnName" }), number("max", "maxCharacters")], { ids: true }),
    { kind: "tableRows", key: "rows" },
    number("minRows"),
  ],
  practice: [
    text("label", { as: "heading" }),
    help,
    listOf("items", "practiceItem", [text("prompt", { long: true }), options, { kind: "correct", key: "correct" }, text("explanation", { optional: true, long: true })], { ids: true }),
  ],
  classActivity: [
    text("title"),
    listOf("steps", "step", [text("text", { as: "instruction", long: true }), number("minutes")], { ids: true }),
    text("group", { optional: true }),
    text("materials", { optional: true }),
    listOf("roles", "role", [text("label", { as: "roleName" }), text("text", { as: "roleText", long: true })], { ids: true, optional: true }),
  ],
  diagram: [text("title"), listOf("levels", "level", [{ kind: "texts", key: "boxes" }], { start: 2 }), text("explanation", { long: true })],
  image: [{ kind: "media", key: "mediaId", as: "picture" }, text("alt"), text("caption", { optional: true })],
  file: [{ kind: "media", key: "mediaId", as: "pdf" }, text("title")],
  link: [{ kind: "url", key: "url" }, text("title"), text("source")],
  upload: [text("label", { as: "uploadWords", long: true }), help],
};

const words = () => ({ en: "" });

export function newItem(field: ListField): Json {
  const item: Json = field.ids ? { id: newId() } : {};
  for (const f of field.of) {
    if (f.kind === "text" && !f.optional) item[f.key] = words();
    if (f.kind === "texts") item[f.key] = [words()];
    if (f.kind === "list" && !f.optional) item[f.key] = Array.from({ length: f.start ?? 1 }, () => newItem(f));
  }
  return item;
}

/** A new, empty block: what it must have, and questions required. */
export function newBlock(type: BlockType): Json {
  const block: Json = { id: newId(), type };
  for (const f of FIELDS[type]) {
    if (f.kind === "text" && !f.optional) block[f.key] = words();
    if (f.kind === "list" && !f.optional) block[f.key] = Array.from({ length: f.start ?? 1 }, () => newItem(f));
    if (f.kind === "flag") block[f.key] = f.key === "required";
    if (f.kind === "url") block[f.key] = "";
    if (f.kind === "tableRows") block.slots = 3;
  }
  return block;
}

export const newPart = (...blocks: Json[]): Json => ({ id: newId(), title: words(), blocks });

export const TEMPLATES = ["reflection", "reading", "classActivity"] as const;
export type Template = (typeof TEMPLATES)[number];
export const TEMPLATE_POLICY: Record<Template, "submit" | "confirm"> = { reflection: "submit", reading: "submit", classActivity: "confirm" };

export function fromTemplate(start: Template): Json {
  const parts = {
    reflection: () => [newPart(newBlock("text"), newBlock("longText"), newBlock("note"))],
    reading: () => [newPart(newBlock("reading")), newPart(newBlock("choice"), newBlock("longText"))],
    classActivity: () => [newPart(newBlock("classActivity"), newBlock("acknowledge"))],
  }[start]();
  return { schema: 1, title: words(), purpose: words(), parts };
}

// ── reading a definition ────────────────────────────────────────────────────

export const blocksOf = (definition: unknown): Json[] => list(obj(definition).parts).flatMap((p) => list(p.blocks));

/** Is anything written in here? */
export function hasText(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasText);
  return Object.entries(obj(value)).some(([k, v]) => ([...LANGUAGES, "url"].includes(k) ? str(v).trim() !== "" : hasText(v)));
}

/** The first words of a block, in the order of its fields, for the list. */
export function firstWords(value: unknown, fields: Field[] = FIELDS[obj(value).type as BlockType] ?? []): string {
  const o = obj(value);
  for (const f of fields) {
    const found =
      f.kind === "text"
        ? str(obj(o[f.key]).en)
        : f.kind === "texts"
          ? str(obj(list(o[f.key])[0]).en)
          : f.kind === "list"
            ? (list(o[f.key]).map((x) => firstWords(x, f.of)).find(Boolean) ?? "")
            : f.kind === "url"
              ? str(o[f.key])
              : "";
    if (found.trim()) return found.trim().length > 60 ? `${found.trim().slice(0, 59)}…` : found.trim();
  }
  return "";
}

/** The earlier choice questions that may decide whether `blockId` is shown. */
export function controllersBefore(definition: unknown, blockId: unknown): Json[] {
  const all = blocksOf(definition);
  return all.slice(0, Math.max(0, all.findIndex((b) => b.id === blockId))).filter((b) => b.type === "choice" && !b.showIf);
}

// ── changing it ─────────────────────────────────────────────────────────────

export function move<T>(items: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= items.length) return items;
  const next = [...items];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** Within its part; past the end of it, into the part beside it. */
export function moveBlock(definition: Json, part: number, block: number, by: -1 | 1): Json {
  const parts = list(definition.parts);
  const blocks = list(parts[part]?.blocks);
  if (blocks[block + by]) return put(definition, ["parts", part, "blocks"], move(blocks, block, by));
  const to = parts[part + by];
  if (!to) return definition;
  const without = put(definition, ["parts", part, "blocks", block], undefined);
  const target = list(to.blocks);
  return put(without, ["parts", part + by, "blocks"], by < 0 ? [...target, blocks[block]] : [blocks[block], ...target]);
}

/** After a choice has gone: nothing points at it any more. What was written is not touched. */
export function prune(definition: Json): Json {
  const controllers = new Map(blocksOf(definition).flatMap((b) => (b.type === "choice" ? [[b.id, new Set(list(b.options).map((o) => o.id))] as const] : [])));
  const only = (ids: unknown, known: Set<unknown>) => (Array.isArray(ids) ? ids.filter((id) => known.has(id)) : []);
  const block = (b: Json): Json => {
    let next = b;
    const showIf = obj(b.showIf);
    const known = controllers.get(showIf.block);
    // A condition on a question that is gone stays, and the problems list says so: taking it away would show the block to all.
    if (b.showIf && known) next = { ...next, showIf: { ...showIf, is: only(showIf.is, known) } };
    if (b.type === "choice" && b.groups) {
      const own = new Set(list(b.options).map((o) => o.id));
      next = { ...next, groups: list(b.groups).map((g) => ({ ...g, options: only(g.options, own) })) };
    }
    if (b.type === "practice") {
      next = {
        ...next,
        items: list(b.items).map((item) => {
          if (!item.correct) return item;
          const correct = only(item.correct, new Set(list(item.options).map((o) => o.id)));
          if (correct.length) return { ...item, correct };
          const { correct: _gone, ...rest } = item;
          return rest;
        }),
      };
    }
    return next;
  };
  return { ...definition, parts: list(definition.parts).map((p) => ({ ...p, blocks: list(p.blocks).map(block) })) };
}

/** A question that is now another question gets another id; conditions on it follow. */
export function renameBlock(definition: Json, from: unknown, to: string): Json {
  const block = (b: Json): Json => {
    const next = b.id === from ? { ...b, id: to } : b;
    return obj(b.showIf).block === from ? { ...next, showIf: { ...obj(b.showIf), block: to } } : next;
  };
  return { ...definition, parts: list(definition.parts).map((p) => ({ ...p, blocks: list(p.blocks).map(block) })) };
}

/** Each option in one group, or in none. */
export function setGroup(block: Json, option: unknown, group: string): Json {
  return {
    ...block,
    groups: list(block.groups).map((g) => {
      const others = (Array.isArray(g.options) ? g.options : []).filter((id) => id !== option);
      return { ...g, options: g.id === group ? [...others, option] : others };
    }),
  };
}

// ── "Is it still the same question?" ────────────────────────────────────────

/** By id, over the published versions: every meaning it has had, and the block as last published. */
export type Published = Record<string, { meanings: string[]; block: Json }>;

/** The English asked and whether many may be chosen: what may change the meaning while the id may stay. */
function asked(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(asked);
    // The order of choices is not part of the question.
    return value.every((x) => typeof obj(x).id === "string") ? items.map((x, i) => [obj(value[i]).id, x]).sort() : items;
  }
  if (!value || typeof value !== "object") return value;
  if ("en" in value) return str((value as Json).en).trim();
  const skip = ["id", "showIf", "required", "help", "max", "minRows", "slots", "groups", "explanation", "correct"];
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (skip.includes(k) ? [] : [[k, asked(v)]])));
}

export type QuestionCheck = {
  id: string;
  part: number;
  block: number;
  /** `changed`: publishing refuses this id now. `reworded`: it may keep it, if a person says it is the same question. */
  kind: "changed" | "reworded";
  /** Names the wording that was asked about, so that a later change asks again. */
  key: string;
};

export function questionChecks(definition: unknown, published: Published): QuestionCheck[] {
  return list(obj(definition).parts).flatMap((p, part) =>
    list(p.blocks).flatMap((b, block): QuestionCheck[] => {
      const id = str(b.id);
      if (!Object.hasOwn(published, id)) return [];
      const was = published[id]!;
      const now = meaning(b as unknown as Block);
      if (!was.meanings.includes(now)) return [{ id, part, block, kind: "changed", key: id }];
      const [before, after] = [canonicalJson(asked(was.block)), canonicalJson(asked(b))];
      return now !== "content" && before !== after ? [{ id, part, block, kind: "reworded", key: `${id}:${after}` }] : [];
    }),
  );
}

// ── problems ────────────────────────────────────────────────────────────────

/** Codes of the parser, of publishing and of releasing that have their own words; any other is "a problem here". */
export const PROBLEMS = [
  "empty",
  "missing",
  "too_many",
  "bad_show_if",
  "bad_max",
  "out_of_range",
  "wrong_type",
  "missing_en",
  "empty_choice",
  "media_absent",
  "media_not_approved",
  "media_wrong_kind",
  "changed_question",
  "bad_option",
  "upload_only",
  "bad_id",
  "unknown_key",
  "unknown_type",
  "bad_schema",
  "duplicate_id",
  "rows_or_slots",
];

/** The id of a field on the page, from where it is in the definition. */
export const domId = (path: Path) => `f-${path.join("-")}`;

/** The block to open for a problem, and the ids to try to go to, the nearest first. */
export function placeOfProblem(definition: unknown, where: string): { open: string | null; ids: string[]; part: number | null; block: number | null } {
  const path = where.split(".");
  const [, p, b] = /^parts\.(\d+)(?:\.blocks\.(\d+))?/.exec(where) ?? [];
  const block = b === undefined ? null : Number(b);
  const part = p === undefined ? null : Number(p);
  const open = block === null ? null : str(list(list(obj(definition).parts)[part!]?.blocks)[block]?.id) || null;
  return { open, part, block, ids: path.map((_, i) => domId(path.slice(0, path.length - i))) };
}

/** What publishing does not say and releasing will: a photo or file alone is nothing to hand in. */
export function releaseProblems(definition: unknown): Problem[] {
  const parts = list(obj(definition).parts);
  if (blocksOf(definition).some((b) => ["choice", "longText", "shortText", "rows"].includes(str(b.type)))) return [];
  return parts.flatMap((p, i) => list(p.blocks).flatMap((b, j) => (b.type === "upload" ? [{ where: `parts.${i}.blocks.${j}`, code: "upload_only" }] : [])));
}

// ── where a wording is, in words ────────────────────────────────────────────

type Say = (key: string, values?: Record<string, string | number>) => string;

/**
 * The place `compareWording` names by ids ("parts / a / blocks / b / label [en]") in words, from either version.
 * A title of the activity itself stays as it is. `say` reads workbookAdmin.client.
 */
export function placeInWords(definitions: unknown[], where: string, say: Say): string {
  const [, path = where, language = ""] = /^(.*) \[(en|hi|bo)\]$/.exec(where) ?? [];
  const steps = path.split(" / ");
  if (steps[0] !== "parts") return where;
  let part: Json | undefined;
  let block: Json | undefined;
  let at = "";
  for (const d of definitions) {
    for (const [i, p] of list(obj(d).parts).entries()) {
      if (p.id !== steps[1] || block) continue;
      const j = list(p.blocks).findIndex((b) => b.id === steps[3]);
      part = p;
      block = list(p.blocks)[j];
      at = j < 0 ? say("partNumber", { number: i + 1 }) : say("atBlock", { part: i + 1, block: j + 1 });
    }
  }
  const out = [at];
  if (!part) return where;
  if (!block) out.push(say("field.partTitle"));
  else {
    out.push(say(`type.${str(block.type)}`));
    let specs: Field[] = FIELDS[block.type as BlockType] ?? [];
    let value: unknown = block;
    for (let k = 4; k < steps.length; k++) {
      const field = specs.find((f) => f.key === steps[k]) ?? (steps[k] === "rows" ? ROWS : undefined);
      value = obj(value)[steps[k]!];
      const next = steps[k + 1];
      const index = Array.isArray(value) && next !== undefined ? list(value).findIndex((x, n) => obj(x).id === next || String(n + 1) === next) : -1;
      if (index < 0) {
        out.push(say(`field.${field?.as ?? steps[k]}`));
        continue;
      }
      const item = field?.kind === "list" ? field.name : steps[k] === "groups" ? "group" : steps[k]!;
      out.push(say("numbered", { name: say(`item.${item}`), number: index + 1 }));
      specs = field?.kind === "list" ? field.of : [];
      value = (value as unknown[])[index];
      k++;
    }
  }
  return `${out.join(", ")}${language === "en" ? "" : ` [${language}]`}`;
}

// ── the preview of a draft that is not finished ─────────────────────────────

const GAP = "…";

/** Empty texts become a mark, so that the rest can be shown. */
function filled(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(filled);
  if (!value || typeof value !== "object") return value;
  if ("en" in value) return Object.fromEntries(Object.entries(value).filter(([k, v]) => k === "en" || str(v).trim()).map(([k, v]) => [k, str(v).trim() ? v : GAP]));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, filled(v)]));
}

/** What of a draft a participant could be shown now: blocks that cannot be drawn yet are left out. */
export function previewable(definition: unknown): Activity | null {
  if (!definition || typeof definition !== "object") return null;
  let draft = filled(definition) as Json;
  draft = {
    ...draft,
    title: draft.title ?? { en: GAP },
    purpose: draft.purpose ?? { en: GAP },
    parts: list(draft.parts).map((p) => ({ ...p, title: p.title ?? { en: GAP }, blocks: list(p.blocks) })),
  };
  // Each round takes at least one block or condition away, and there are at most 60 of each.
  for (let round = 0; round < 130; round++) {
    const parsed = parseActivity(draft);
    if (parsed.ok) return parsed.activity;
    const drop = new Set<string>();
    const free = new Set<string>();
    for (const { where } of parsed.problems) {
      const [, p, b, condition] = /^parts\.(\d+)\.blocks\.(\d+)(\.showIf)?/.exec(where) ?? [];
      if (b !== undefined) (condition ? free : drop).add(`${p}.${b}`);
    }
    if (!drop.size && !free.size) return null;
    draft = {
      ...draft,
      parts: list(draft.parts).map((p, i) => ({
        ...p,
        blocks: list(p.blocks).flatMap((b, j) => {
          if (drop.has(`${i}.${j}`)) return [];
          if (!free.has(`${i}.${j}`)) return [b];
          const { showIf: _gone, ...rest } = b;
          return [rest];
        }),
      })),
    };
  }
  return null;
}
