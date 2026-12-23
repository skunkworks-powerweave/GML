"use server";

// One answer of a practice quiz, checked on the server; nothing is stored
// (lib/quizzes/practice.ts).

import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { quizzes } from "@gml/db/schema";
import { auth } from "@/auth";
import { checkAnswer } from "@/lib/quizzes/practice";

export async function checkPracticeAnswer(slug: string, versionId: string | null, questionId: string, picks: number[]) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const [quiz] = await db.select().from(quizzes).where(eq(quizzes.slug, String(slug))).limit(1);
  return checkAnswer(db, { id: session.user.id, role: session.user.role }, quiz, versionId, questionId, picks);
}
