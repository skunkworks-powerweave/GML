// Work an administrator has seen finished on paper (cycle 1, P7b). It has no
// column of its own: it is kept in the durable exemption fields of
// workbook_progress (when and who), told apart by one reserved reason. Every
// reader of `exempt_*` asks here first, so paper never shows as "exempt".
// Written only by confirmPaper (release.ts).

/** The reason that means "seen on paper". No person can give it as the reason of an exemption. */
export const PAPER_MARK = "#done-on-paper";

/** When the finished work was confirmed on paper; null when this row says no such thing. */
export const paperDone = (row: { exemptAt: Date | null; exemptReason: string | null } | null | undefined): Date | null =>
  row && row.exemptReason === PAPER_MARK ? row.exemptAt : null;

/** A reason somebody typed that carries the mark, however it is spaced or capitalised. */
export const carriesPaperMark = (reason: string) => reason.replace(/\s+/g, "").toLowerCase().includes(PAPER_MARK);
