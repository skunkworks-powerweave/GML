// Each quiz at its own address (spec 174, D9): /quizzes/<slug> sends a
// programme quiz to /programmes/assessments, and nothing else is served there.
// To somebody a programme quiz is not for, it is not there.

import "server-only";
import { notFound, redirect } from "next/navigation";
import { db } from "@gml/db";
import type { Quiz } from "@gml/db/schema";
import { quizAddress } from "@/lib/quizzes/address";
import { quizAccess, type QuizAccess } from "@/lib/quizzes/scope";
import type { Actor } from "@/lib/visibility";

/** `assessment`: the page was asked for under /programmes/assessments. `path`: this page under /quizzes. */
export async function placeQuiz(actor: Actor, quiz: Quiz, assessment: boolean, path: string): Promise<NonNullable<QuizAccess>> {
  if (!quiz.programmeId) {
    if (assessment) notFound();
    return "take"; // the rules of the other quizzes are applied where they always were
  }
  const access = await quizAccess(db, actor, quiz);
  if (!access) notFound();
  if (!assessment) redirect(quizAddress(quiz, path));
  return access;
}
