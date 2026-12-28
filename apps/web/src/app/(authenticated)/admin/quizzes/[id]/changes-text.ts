// "Changed since version 2: question 1. New: question 4." for the editor and the approval screen.

import type { getTranslations } from "next-intl/server";
import { isChanged, type Changes } from "@/lib/quizzes/checks";

export function changesText(t: Awaited<ReturnType<typeof getTranslations<"adminData">>>, versionNo: number, c: Changes): string {
  if (!isChanged(c)) return t("quizzes.approve.unchanged", { n: versionNo });
  const list = (numbers: number[]) => ({ count: numbers.length, numbers: numbers.join(", ") });
  return [
    c.changed.length ? t("quizzes.approve.changed", { n: versionNo, ...list(c.changed) }) : null,
    c.added.length ? t("quizzes.approve.added", list(c.added)) : null,
    c.removed ? t("quizzes.approve.removed", { count: c.removed }) : null,
    c.moved ? t("quizzes.approve.moved") : null,
    c.passMark ? t("quizzes.approve.passMarkChanged") : null,
  ]
    .filter(Boolean)
    .join(" ");
}
