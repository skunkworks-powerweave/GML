// Shared by the phone's quiz routes. The roles the website's /quizzes pages
// admit (proxy.ts) take quizzes; a `member` login, such as an ASCEND
// participant's, has only the quizzes of her own programmes (spec 174, D9).

import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@gml/db";
import { quizzes, type Quiz } from "@gml/db/schema";
import { hasAnyRole, LEGACY_ROLES } from "@gml/shared/auth/roles";
import { appError } from "@/lib/api-guards";
import { recordAudit } from "@/lib/audit";
import { quizAccess } from "@/lib/quizzes/scope";
import type { Actor } from "@/lib/visibility";

/** A `member` is refused alike for a quiz that is not hers and for one that does not exist. */
export async function refused(actor: Actor, quiz: Quiz | undefined): Promise<Response | null> {
  if (hasAnyRole(actor.role, LEGACY_ROLES) || (quiz?.programmeId && (await quizAccess(db, actor, quiz)))) return null;
  return appError("forbidden", 403);
}

/** Asked with `?multiple=1` by an app that can show a question with several right answers. */
export const takesSeveral = (request: Request) => new URL(request.url).searchParams.get("multiple") === "1";

export async function quizBySlug(slug: string): Promise<Quiz | undefined> {
  const [quiz] = await db.select().from(quizzes).where(eq(quizzes.slug, slug)).limit(1);
  return quiz;
}

/** The row the quiz page writes (quizzes/[slug]/page.tsx), with the person named: an app request has no session cookie to find her by. */
export const auditExpired = (quiz: Quiz, slug: string, userId: string) =>
  recordAudit({ action: "quiz.attempt.expired", entityType: "quizzes", entityId: quiz.id, userId, metadata: { quizSlug: slug, limitSeconds: quiz.timeLimitSeconds } });
