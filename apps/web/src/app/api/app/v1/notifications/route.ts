// What /inbox lists: the newest fifty of the kinds switched on, unread first.
// The page keeps its own copy of this query, because governance tests pin it to
// its source; tests/behaviour/app-api-ascend compares the two.

import { and, eq, isNull, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { notifications } from "@gml/db/schema";
import type { NotificationsResponse } from "@gml/shared/api-contracts/app/ascend";
import { apiRateLimit, requireApiSession } from "@/lib/api-guards";
import { notificationKindFilter } from "@/lib/notification-kinds";
import { answered } from "../shown";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const userId = gate.session.user.id;
  const limited = await apiRateLimit("app-notifications", userId, 60, 60_000);
  if (limited) return limited;

  return answered("notifications", async () => {
    const kinds = await notificationKindFilter();
    const rows = await db
      .select({
        id: notifications.id,
        kind: notifications.kind,
        subject: notifications.subject,
        body: notifications.body,
        entityType: notifications.entityType,
        entityId: notifications.entityId,
        readAt: notifications.readAt,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), kinds))
      .orderBy(sql`${notifications.readAt} ASC NULLS FIRST`, sql`${notifications.createdAt} DESC`)
      .limit(50);
    const [counts] = await db
      .select({ unread: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), kinds));
    const body: NotificationsResponse = {
      items: rows.map(({ readAt, createdAt, ...n }) => ({ ...n, read: readAt !== null, createdAt: createdAt.toISOString() })),
      unread: counts?.unread ?? 0,
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
  });
}
