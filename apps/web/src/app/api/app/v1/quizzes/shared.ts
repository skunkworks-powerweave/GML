// Shared by the phone's quiz routes. They are for the roles the website's
// /quizzes pages admit (proxy.ts): a `member` login, such as an ASCEND
// participant's, is refused before any quiz is looked up.

import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { quizzes, type Quiz } from "@gml/db/schema";
import { recordAudit } from "@/lib/audit";

export async function quizBySlug(slug: string): Promise<Quiz | undefined> {
  const [quiz] = await db.select().from(quizzes).where(eq(quizzes.slug, slug)).limit(1);
  return quiz;
}

/** The row the quiz page writes (quizzes/[slug]/page.tsx), with the person named: an app request has no session cookie to find her by. */
export const auditExpired = (quiz: Quiz, slug: string, userId: string) =>
  recordAudit({ action: "quiz.attempt.expired", entityType: "quizzes", entityId: quiz.id, userId, metadata: { quizSlug: slug, limitSeconds: quiz.timeLimitSeconds } });
