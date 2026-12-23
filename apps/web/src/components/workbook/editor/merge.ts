// Two people changed one draft (spec 174, WP 4.3). Nothing is taken over silently: every item that differs is shown with
// both texts, and the draft that is saved is the one chosen item by item. An item is a title, a part's title, a block or
// the order of them.

import { canonicalJson } from "@gml/shared/workbook";
import { list, obj, str, type Json } from "./model";

export type Side = "mine" | "theirs";
export type Difference = {
  /** "title", "purpose", "reviewed", "part:<id>", "block:<id>" or "order". */
  key: string;
  mine: unknown;
  theirs: unknown;
  /** Who alone changed it since the draft both started from; null when both did. */
  suggest: Side | null;
};

function units(definition: unknown): Map<string, unknown> {
  const d = obj(definition);
  const out = new Map<string, unknown>();
  for (const key of ["title", "purpose", "reviewed"]) if (d[key] !== undefined) out.set(key, d[key]);
  for (const p of list(d.parts)) {
    out.set(`part:${str(p.id)}`, p.title ?? {});
    for (const b of list(p.blocks)) out.set(`block:${str(b.id)}`, b);
  }
  return out;
}

type Layout = { id: string; blocks: string[] }[];
const layout = (definition: unknown): Layout => list(obj(definition).parts).map((p) => ({ id: str(p.id), blocks: list(p.blocks).map((b) => str(b.id)) }));

/** The order of the parts and blocks that are in `kept`. */
const order = (definition: unknown, kept: Set<string>) =>
  canonicalJson(layout(definition).flatMap((p) => [...(kept.has(`part:${p.id}`) ? [p.id] : []), ...p.blocks.filter((b) => kept.has(`block:${b}`)).map((b) => `${p.id}/${b}`)]));

const suggestion = (base: string, mine: string, theirs: string): Side | null => (mine === base ? "theirs" : theirs === base ? "mine" : null);
const text = (v: unknown) => (v === undefined ? "" : canonicalJson(v));

export function differences(base: unknown, mine: unknown, theirs: unknown): Difference[] {
  const [was, a, b] = [units(base), units(mine), units(theirs)];
  const out: Difference[] = [...new Set([...a.keys(), ...b.keys()])].flatMap((key) =>
    text(a.get(key)) === text(b.get(key)) ? [] : [{ key, mine: a.get(key), theirs: b.get(key), suggest: suggestion(text(was.get(key)), text(a.get(key)), text(b.get(key))) }],
  );
  const both = new Set([...a.keys()].filter((k) => b.has(k)));
  if (order(mine, both) !== order(theirs, both)) {
    const all = new Set([...both].filter((k) => was.has(k)));
    out.push({ key: "order", mine: layout(mine), theirs: layout(theirs), suggest: suggestion(order(base, all), order(mine, all), order(theirs, all)) });
  }
  return out;
}

/** `choice` says which side for each difference; anything it does not name is the same on both, or taken from mine. */
export function merge(mine: unknown, theirs: unknown, choice: Record<string, Side>): Json {
  const [a, b] = [units(mine), units(theirs)];
  const side = (key: string) => (Object.hasOwn(choice, key) && choice[key] === "theirs" ? b : a);
  const [first, second] = choice.order === "theirs" ? [theirs, mine] : [mine, theirs];
  const places = layout(first).map((p) => ({ id: p.id, blocks: [...p.blocks] }));
  // What only the other has goes after the item it followed there.
  layout(second).forEach((p, i, all) => {
    if (places.some((x) => x.id === p.id)) return;
    const before = all.slice(0, i).reverse().find((q) => places.some((x) => x.id === q.id));
    places.splice(before ? places.findIndex((x) => x.id === before.id) + 1 : 0, 0, { id: p.id, blocks: [] });
  });
  for (const p of layout(second)) {
    p.blocks.forEach((id, j) => {
      if (places.some((x) => x.blocks.includes(id))) return;
      const target = places.find((x) => x.id === p.id)!;
      const before = p.blocks.slice(0, j).reverse().find((x) => target.blocks.includes(x));
      target.blocks.splice(before ? target.blocks.indexOf(before) + 1 : 0, 0, id);
    });
  }
  const parts = places.flatMap((p) => {
    const blocks = p.blocks.flatMap((id) => {
      const block = side(`block:${id}`).get(`block:${id}`);
      return block === undefined ? [] : [block];
    });
    const key = `part:${p.id}`;
    // A part taken away by one stays while the other's block is in it.
    if (!side(key).has(key) && !blocks.length) return [];
    return [{ id: p.id, title: side(key).get(key) ?? a.get(key) ?? b.get(key), blocks }];
  });
  const head = Object.fromEntries(["title", "purpose", "reviewed"].flatMap((key) => (side(key).has(key) ? [[key, side(key).get(key)]] : [])));
  return { schema: 1, ...head, parts };
}
