// What the blocks of an activity show and ask on her screen (plan F9). The keys,
// limits and what counts as an answer are the shared rules (packages/shared);
// here is only what the screen has to decide with them.

import { fieldsOf, type Activity, type Block, type Text } from "@gml/shared/workbook";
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
