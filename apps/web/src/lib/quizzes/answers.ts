// The shape of a quiz answer, and when it is right: one right answer as it
// always was ({ questionId, selectedIndex }), or several ({ questionId,
// selectedIndexes }), all or nothing (spec 174, D9). Safe in the browser.

/** What she picked for one question; null: nothing. */
export type Picked = number | number[] | null;
export type Entry = { questionId: string; selectedIndex?: number | null; selectedIndexes?: number[] };
export type Keyed = { correctIndex: number; correctIndexes?: number[] | null };

export function pickedOf(a: Omit<Entry, "questionId"> | undefined): Picked {
  if (a?.selectedIndexes) return a.selectedIndexes.length ? a.selectedIndexes : null;
  return a?.selectedIndex ?? null;
}

export const rightIndexes = (q: Keyed): number[] => q.correctIndexes ?? [q.correctIndex];

/** `picked` as recorded: a set in order, without doubles. */
export function isRight(q: Keyed, picked: Picked | undefined): boolean {
  const several = q.correctIndexes;
  if (!several) return picked === q.correctIndex;
  return Array.isArray(picked) && picked.length === several.length && picked.every((i) => several.includes(i));
}

/**
 * What a runner sends: a several-answer question carries `selectedIndexes`
 * instead. The declared type stays that of the one-answer entry, which is what
 * the runners' submit action is written in.
 */
export const sent = (entries: Array<{ questionId: string; selectedIndex: Picked }>) =>
  entries.map(({ questionId, selectedIndex }) =>
    Array.isArray(selectedIndex) ? { questionId, selectedIndexes: selectedIndex } : { questionId, selectedIndex },
  ) as Array<{ questionId: string; selectedIndex: number | null }>;
