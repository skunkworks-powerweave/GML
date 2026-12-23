// The quiz as it stands, and what is wrong with it: read the same way by the
// approval screen and by its action.

import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { programmes, type Quiz } from "@gml/db/schema";
import { quizProblems } from "@/lib/quizzes/checks";
import { newestVersion, rowQuestions } from "@/lib/quizzes/versions";

export async function problemsNow(quiz: Quiz, practice: boolean) {
  const [programme] = quiz.programmeId ? await db.select({ workflow: programmes.workflow }).from(programmes).where(eq(programmes.id, quiz.programmeId)).limit(1) : [];
  const questions = await rowQuestions(db, quiz.id);
  const newest = await newestVersion(db, quiz.id);
  return { questions, newest, problems: quizProblems({ ...quiz, practice, workflow: programme?.workflow ?? null, approved: Boolean(newest) }, questions) };
}
