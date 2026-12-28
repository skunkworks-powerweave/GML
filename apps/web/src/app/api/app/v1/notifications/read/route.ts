// Mark her notifications read: the named ones, or all. The update and the audit
// row of /api/notifications/mark-read, which governance tests pin to its source.

import { and, eq, inArray, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { notifications } from "@gml/db/schema";
import { notificationsRead } from "@gml/shared/api-contracts/app/ascend";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { readJsonBody } from "@/lib/api-json";
import { recordAudit } from "@/lib/audit";
import { answered } from "../../shown";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const userId = gate.session.user.id;
  const limited = await apiRateLimit("app-notifications-read", userId, 60, 60_000);
  if (limited) return limited;
  const read = await readJsonBody(request, { maxBytes: 64 * 1024 });
  if (read.response) return read.response;
  const asked = notificationsRead.safeParse(read.body);
  if (!asked.success) return appError("invalid_request", 400);
  const ids = asked.data.ids;

  return answered("notifications/read", async () => {
    const updated = await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), ids?.length ? inArray(notifications.id, ids) : undefined))
      .returning({ id: notifications.id });
    void recordAudit({ action: "notifications.mark_read", entityType: "notifications", metadata: { markedCount: updated.length, scope: ids?.length ? "ids" : "all" } });
    return NextResponse.json({ marked: updated.length }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
