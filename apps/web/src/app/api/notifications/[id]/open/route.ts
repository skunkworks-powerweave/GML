// GET /api/notifications/[id]/open -- mark one notification read, then go to
// what it is about.
//
// Every /inbox item links here. Opening an item used to leave it unread
// ("Mark all read" was the only control), and an item with no entity link
// could not be opened or marked at all; it now returns to /inbox, read.
//
// A GET that writes, deliberately: it is a plain link, and what it writes is
// the caller's own read_at. The inbox renders these as <a>, not next/link, so
// a viewport prefetch can never mark a whole page read unopened.
//
// Always 303s. Not signed in -> /login. An id that is malformed or names
// someone else's notification changes nothing and lands on /inbox, so the
// response says nothing about whose ids exist.

import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@gml/db";
import { notifications, quizzes, workbookActivities, workbookModules, workbookReviews } from "@gml/db/schema";
import { auth } from "@/auth";
import { isUuid } from "@/lib/ids";
import { quizAddress } from "@/lib/quizzes/address";
import { publicUrl } from "@/lib/safe-redirect";
import { activityHref } from "@/lib/workbook/access";
import { hrefForEntity } from "@/app/(authenticated)/inbox/links";

export const dynamic = "force-dynamic";

/**
 * A quiz's pages are under its slug, not its id, and a programme quiz's under /programmes/assessments. A review opens
 * the task it is about, where access is asked again.
 */
async function hrefFor(entityType: string | null, entityId: string | null): Promise<string | null> {
  if (entityType === "workbook_review" && entityId && isUuid(entityId)) {
    const [task] = await db
      .select({ module: workbookModules.code, activity: workbookActivities.code, enrolmentId: workbookReviews.enrolmentId })
      .from(workbookReviews)
      .innerJoin(workbookActivities, eq(workbookActivities.id, workbookReviews.activityId))
      .innerJoin(workbookModules, eq(workbookModules.id, workbookActivities.moduleId))
      .where(eq(workbookReviews.id, entityId))
      .limit(1);
    if (task) return activityHref(task.module, task.activity, task.enrolmentId);
  }
  if (entityType !== "quiz") return hrefForEntity(entityType, entityId);
  if (!entityId || !isUuid(entityId)) return null;
  const [quiz] = await db.select({ slug: quizzes.slug, programmeId: quizzes.programmeId }).from(quizzes).where(eq(quizzes.id, entityId)).limit(1);
  return quiz ? quizAddress(quiz, `/quizzes/${quiz.slug}`) : null;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(await publicUrl("/login?next=%2Finbox"), 303);
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.redirect(await publicUrl("/inbox"), 303);

  const [row] = await db
    .select({ entityType: notifications.entityType, entityId: notifications.entityId })
    .from(notifications)
    .where(and(eq(notifications.id, id), eq(notifications.userId, session.user.id)))
    .limit(1);
  if (!row) return NextResponse.redirect(await publicUrl("/inbox"), 303);

  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.id, id), eq(notifications.userId, session.user.id), isNull(notifications.readAt)));

  return NextResponse.redirect(await publicUrl((await hrefFor(row.entityType, row.entityId)) ?? "/inbox"), 303);
}
