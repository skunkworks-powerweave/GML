// What the blocks of an activity show and ask on her screen (plan F9). The keys,
// limits and what counts as an answer are the shared rules (packages/shared);
// here is only what the screen has to decide with them.

import { fieldsOf, labelText, answerLines, type Activity, type Block, type Field, type Text } from "@gml/shared/workbook";
import type { Copy, Resume } from "./store";

/** Every kind of block the app draws. A new one does not compile until it is here and on the screen. */
const DRAWN: Record<Block["type"], true> = {
  text: true,
  reading: true,
  cards: true,
  video: true,
  acknowledge: true,
  choice: true,
  longText: true,
  shortText: true,
  note: true,
  rows: true,
  practice: true,
  classActivity: true,
  diagram: true,
  image: true,
  file: true,
  link: true,
  upload: true,
};

/**
 * A kind of block this app does not know comes from a newer server. The shared
 * rules are given it as empty text: it asks for nothing and breaks nothing, so
 * the rest can still be saved. `unknown`: those blocks, with their label.
 */
export function forPhone(definition: Activity): { definition: Activity; unknown: ReadonlyMap<string, Text | undefined> } {
  const unknown = new Map<string, Text | undefined>();
  const parts = definition.parts.map((part) => ({
    ...part,
    blocks: part.blocks.map((b): Block => {
      if (Object.hasOwn(DRAWN, b.type)) return b;
      const named = b as { label?: Text; title?: Text };
      unknown.set(b.id, named.label ?? named.title);
      return { id: b.id, showIf: b.showIf, type: "text", body: { en: "" } };
    }),
  }));
  return { definition: { ...definition, parts }, unknown };
}

type Table = Extract<Block, { type: "rows" }>;
/** `name` of a named row, `number` of a numbered one. */
export type TableRow = { id: string; number?: number; name?: Text; cells: Field[] };

const rowOf = (key: string) => key.split(".")[1]!;

/**
 * The rows of a table on her screen, by the website's rule: the named ones, or of
 * the numbered ones those up to the last used one and one empty one. `opened`:
 * how many "Add a row" has shown. `more`: what it would show next, or null.
 */
export function tableRows(block: Table, fields: readonly Field[], used: (key: string) => boolean, answering: boolean, opened: number): { rows: TableRow[]; more: number | null } {
  const cells = new Map<string, Field[]>();
  for (const f of fields) cells.set(rowOf(f.key), [...(cells.get(rowOf(f.key)) ?? []), f]);
  const all = [...cells].map(([id, of], i): TableRow => (block.slots ? { id, number: i + 1, cells: of } : { id, name: of[0]!.labels[1]!, cells: of }));
  if (!block.slots) return { rows: all, more: null };
  const last = all.reduce((at, row, i) => (row.cells.some((f) => used(f.key)) ? i + 1 : at), 0);
  const count = answering ? Math.min(all.length, Math.max(last + 1, opened)) : Math.max(last, 1);
  return { rows: all.slice(0, count), more: answering && count < all.length ? count + 1 : null };
}

export type CheckCard = { key: string; title: Text; lines: { key: string; name?: Text; number?: number }[] };

/** The cards of the check page: one for each answer; a table of one column is one card, its title once and then its rows. */
export function checkCards(blocks: readonly Block[], answers: unknown): CheckCard[] {
  const cards: CheckCard[] = [];
  for (const line of answerLines(blocks, answers)) {
    const b = line.block;
    if (b.type !== "rows" || b.columns.length > 1) {
      cards.push({ key: line.key, title: labelText(line.labels), lines: [{ key: line.key }] });
      continue;
    }
    const row = line.key === b.id ? {} : b.slots ? { number: Number(rowOf(line.key).slice(1)) } : { name: line.labels[1] };
    const card = cards.find((c) => c.key === b.id);
    if (card) card.lines.push({ key: line.key, ...row });
    else cards.push({ key: b.id, title: b.label, lines: [{ key: line.key, ...row }] });
  }
  return cards;
}

/** The block a saved copy belongs beside; undefined when the activity no longer has it. */
export function blockOfCopy(copy: Copy, definition: Activity): string | undefined {
  if (copy.kind === "note") return definition.parts.flatMap((p) => p.blocks).find((b) => b.id === copy.blockId)?.id;
  const [first] = Object.keys(copy.payload);
  return fieldsOf(definition).find((f) => f.key === first)?.block;
}

const own = <T>(of: Record<string, T> | undefined, key: string): T | undefined => (of && Object.hasOwn(of, key) ? of[key] : undefined);

/** Her pick on a practice item. An id may be any word, `constructor` too. */
export const pickOf = (resume: Resume, block: string, item: string): string | undefined => own(own(resume.practice, block), item);

/** Said only where there is a key. Nothing is counted. */
export const verdict = (item: { correct?: string[] }, pick: string): "matches" | "noMatch" | null => (item.correct ? (item.correct.includes(pick) ? "matches" : "noMatch") : null);

/** The site a link goes to, or null for what the app does not open: only https, and no user name in the address. */
export const siteOf = (url: string): string | null => /^https:\/\/([^\s/?#@\\]+)(?:[/?#]\S*)?$/i.exec(url)?.[1] ?? null;
