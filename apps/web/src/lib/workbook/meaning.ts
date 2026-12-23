// What the id of a part or block stands for (spec 174; plan E4). Publishing refuses an id that has come to mean another
// thing, and the editor asks "Is it still the same question?" by this same rule. Plain: the browser loads it too.

import type { Activity, Block } from "@gml/shared/workbook";

/** Answers, ticks and notes are stored under ids, so one may not come to mean another thing. */
const KEEPS = ["longText", "shortText", "note", "acknowledge", "practice", "upload"];

/** "content" for a block that holds nothing of hers under its id. */
export const meaning = (b: Block): string => {
  if (b.type === "choice") return `choice ${(b.options ?? []).map((o) => o.id).sort().join(" ")}`;
  // A table's cells are stored by row and column: numbered rows are not named ones.
  if (b.type === "rows") return b.rows ? "rows" : "slots";
  return KEEPS.includes(b.type) ? b.type : "content";
};

export const meanings = (a: Activity) =>
  a.parts.flatMap((p, i) => [
    { id: p.id, is: "part", where: `parts.${i}.id` },
    ...p.blocks.map((b, j) => ({ id: b.id, is: meaning(b), where: `parts.${i}.blocks.${j}.id` })),
  ]);
