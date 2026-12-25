// Ending another user's sessions, by user id, and asking whether one still stands.
//
// WHY NOT auth.admin.signOut(). Its signature is signOut(JWT, scope): the first
// argument is sent to POST /logout as the bearer token, so it can only end the
// sessions of whoever that access token belongs to. The admin actions passed a
// user id; GoTrue answered 403 bad_jwt every time, auth-js RETURNED the error
// rather than throwing it, and a `.catch(() => undefined)` that could never
// fire hid the failure -- while the audit row recorded sessionsEnded: true.
// Demoted administrators kept administering, and a deactivated account's
// sessions came back to life on reactivation. GoTrue has no admin endpoint that
// ends sessions by user id.
//
// WHAT THIS DOES INSTEAD. GoTrue keeps a session per sign-in in auth.sessions,
// and each refresh token references its session ON DELETE CASCADE. Deleting
// the rows is exactly what GoTrue's own global logout does: every refresh token
// the user holds stops working on the next refresh. The application's database
// role (`postgres` on Supabase) holds DELETE on auth.sessions -- verified
// against the local stack with \dp, and data changes in the auth schema remain
// permitted on hosted projects.
//
// An access token already issued is verified locally and would go on until it
// expires. sessionStands() closes that window: auth(), the proxy and the phone's
// bearerSession() ask it on every request (spec 175), so a row deleted here stops
// the next one.

import "server-only";
import { cache } from "react";
import { sql } from "drizzle-orm";
import { db } from "@gml/db";
import { isUuid } from "@/lib/ids";

/**
 * Does the session of these verified claims (`session_id`, `sub`) still exist? One primary-key read, and one per render
 * (cache). Throws when it cannot be read: the caller refuses, and says "try again" rather than "signed out" where it can.
 */
export const sessionStands = cache(async (sessionId: unknown, userId: unknown): Promise<boolean> => {
  if (!isUuid(sessionId) || !isUuid(userId)) return false;
  const { rows } = await db.execute(sql`SELECT 1 FROM auth.sessions WHERE id = ${sessionId}::uuid AND user_id = ${userId}::uuid`);
  return rows.length > 0;
});

export type RevokeResult = { ok: true; ended: number } | { ok: false; error: string };

/** End every session `userId` holds, on every device. Never throws. */
export async function revokeAllSessions(userId: string): Promise<RevokeResult> {
  try {
    const res = await db.execute(sql`DELETE FROM auth.sessions WHERE user_id = ${userId}::uuid`);
    return { ok: true, ended: Number((res as { rowCount?: number | null }).rowCount ?? 0) };
  } catch (err) {
    // Reported, not swallowed: the caller records the outcome it actually got.
    console.error(`[auth] could not end the sessions of ${userId}:`, err);
    return { ok: false, error: String(err).slice(0, 200) };
  }
}
