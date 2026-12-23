// The phone a person gets notifications on (spec 174, F13). Phase 6 sends them.

import { and, eq, ne, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@gml/db";
import { appDevices } from "@gml/db/schema";
import { deviceGone, deviceRequest } from "@gml/shared/api-contracts/app/devices";
import { apiRateLimit, appError, requireApiSession } from "@/lib/api-guards";
import { readJsonBody } from "@/lib/api-json";
import { answered } from "../shown";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;
const done = () => new NextResponse(null, { status: 204 });
const ended = { pushToken: null, revokedAt: sql`now()`, updatedAt: sql`now()` };

export async function POST(request: Request) {
  const gate = await requireApiSession(request);
  if (gate.response) return gate.response;
  const { id: userId } = gate.session.user;
  const limited = await apiRateLimit("app-devices", userId, 30, 60_000);
  if (limited) return limited;
  const read = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  if (read.response) return read.response;
  const asked = deviceRequest.safeParse(read.body);
  if (!asked.success) return appError("invalid_request", 400);
  const { deviceId, ...rest } = asked.data;

  return answered("devices", async () => {
    await db.transaction(async (tx) => {
      // The phone has changed hands: whoever was signed in on it before gets nothing on it any more.
      if (rest.pushToken) {
        await tx.update(appDevices).set(ended).where(and(eq(appDevices.pushToken, rest.pushToken), or(ne(appDevices.userId, userId), ne(appDevices.deviceId, deviceId))));
      }
      const values = { ...rest, revokedAt: null, updatedAt: sql`now()` };
      await tx.insert(appDevices).values({ userId, deviceId, ...values }).onConflictDoUpdate({ target: [appDevices.userId, appDevices.deviceId], set: values });
    });
    return done();
  });
}

/** No more notifications on this phone. Asked before signing out; a phone that is not hers, or not there, answers the same. */
export async function DELETE(request: Request) {
  const gate = await requireApiSession(request, "anyVersion");
  if (gate.response) return gate.response;
  const { id: userId } = gate.session.user;
  const read = await readJsonBody(request, { maxBytes: MAX_BODY_BYTES });
  if (read.response) return read.response;
  const asked = deviceGone.safeParse(read.body);
  if (!asked.success) return appError("invalid_request", 400);
  return answered("devices", async () => {
    await db.update(appDevices).set(ended).where(and(eq(appDevices.userId, userId), eq(appDevices.deviceId, asked.data.deviceId)));
    return done();
  });
}
