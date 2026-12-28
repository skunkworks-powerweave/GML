"use server";

// Check one Google Forms result file against a cohort's usernames
// (lib/workbook/quiz-report.ts). The file is read in memory and nothing of it is
// stored; the audit row says that a file was checked, with its fingerprint and
// counts, never a name or a username. Without that row nothing is shown.
// intent "sample" runs the built-in invented file instead.

import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, cohorts } from "@gml/db/schema";
import { recordAudit } from "@/lib/audit";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { failureText, parseCsv, readUpload } from "@/lib/teaching/csv";
import { checkQuizRows, QUIZ_COLUMNS, quizRoster, SAMPLE_CSV, SAMPLE_ROSTER, type FileCheck } from "@/lib/workbook/quiz-report";

export type QuizFileState = (FileCheck & { sample: boolean }) | { error: string } | undefined;

export async function checkQuizFileAction(_prev: QuizFileState, formData: FormData): Promise<QuizFileState> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  if (formData.get("intent") === "sample") {
    const sample = parseCsv(SAMPLE_CSV, QUIZ_COLUMNS);
    return "failure" in sample ? undefined : { sample: true, ...checkQuizRows(sample.rows, SAMPLE_ROSTER) };
  }
  const t = await getTranslations("workbookAdmin");
  const cohortId = formData.get("cohortId");
  const [cohort] = isUuid(cohortId)
    ? await db.select({ id: cohorts.id }).from(cohorts).where(and(eq(cohorts.id, cohortId), eq(cohorts.programmeId, ASCEND_PROGRAMME_ID))).limit(1)
    : [];
  if (!cohort) return { error: t("quiz.error.cohort") };
  const upload = await readUpload(formData);
  const parsed = "failure" in upload ? upload : parseCsv(upload.text, QUIZ_COLUMNS);
  if ("failure" in parsed) return { error: failureText(await getTranslations("teaching"), parsed.failure) };
  const has = (column: string) => parsed.present.has(column);
  if (!has("time") || !has("score") || !(has("lms") || has("username"))) return { error: t("quiz.error.columns") };
  const result = checkQuizRows(parsed.rows, await quizRoster(db, cohort.id));
  const audited = await recordAudit({
    action: "ascend.quiz_file_checked",
    entityType: "cohort",
    entityId: cohort.id,
    userId: session.user.id,
    metadata: { rows: result.lines.length, counts: result.counts, sha256: createHash("sha256").update((upload as { text: string }).text).digest("hex") },
  });
  return audited ? { sample: false, ...result } : { error: t("quiz.error.audit") };
}
