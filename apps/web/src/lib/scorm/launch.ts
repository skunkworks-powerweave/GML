// A SCORM module opened from the phone app (WP 7.5; plan F16 R10). The phone has
// no website cookie, and a browser window cannot send the phone's token, so:
//
//   1. the phone, with its token, asks for a ticket (works once, 60 seconds);
//   2. the window opens /api/scorm/open?ticket=..., which trades it for the
//      cookie gml_scorm (4 hours) and goes on to /scorm-app/<module>;
//   3. that page and the two routes under /api/scorm/app/<module> take the cookie,
//      and check on every request that it is for this module and that she may
//      still open it.
//
// Nothing else reads the cookie: to the rest of the website its holder is a
// stranger (tests/behaviour/scorm-app-elsewhere.test.ts). Only hashes are kept,
// and the values never reach the database, so no query log can carry one.
//
// A module's own script runs on our address (lib/scorm/sandbox.ts), so it can use
// the cookie for what the cookie is good for: this module, for this person. A browser
// holds one such cookie at a time (api/scorm/open), so no earlier module's is left lying.

import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "@gml/db";
import { scormLaunches } from "@gml/db/schema";
import { hasAnyRole, LEGACY_ROLES, type RoleName } from "@gml/shared/auth/roles";
import { appApiOn } from "@/lib/env";
import { isUuid } from "@/lib/ids";
import { packageForViewer, type LaunchablePackage } from "@/lib/scorm/store";
import { effectiveRole } from "@/lib/training/access";

export const LAUNCH_COOKIE = "gml_scorm";

/** 32 random bytes, as they travel; anything else is not looked up. */
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const secret = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/** A ticket for her and this module, good for 60 seconds. The caller has already decided that she may open it. */
export async function issueTicket(who: { userId: string; authSessionId: string }, packageId: string): Promise<string> {
  const ticket = secret();
  await db.insert(scormLaunches).values({ ...who, packageId, ticketHash: hash(ticket), expiresAt: sql`now() + interval '60 seconds'` });
  return ticket;
}

/** Trades a ticket for the window's cookie value. One UPDATE: of two at the same moment one wins. null: used, too late or unknown. */
export async function openTicket(ticket: string): Promise<{ packageId: string; cookie: string } | null> {
  if (!appApiOn() || !SECRET.test(ticket)) return null;
  const cookie = secret();
  const [row] = await db
    .update(scormLaunches)
    .set({ openedAt: sql`now()`, sessionHash: hash(cookie), sessionExpiresAt: sql`now() + interval '4 hours'` })
    .where(and(eq(scormLaunches.ticketHash, hash(ticket)), isNull(scormLaunches.openedAt), gt(scormLaunches.expiresAt, sql`now()`)))
    .returning({ packageId: scormLaunches.packageId });
  return row ? { packageId: row.packageId, cookie } : null;
}

export type LaunchViewer = { id: string; role: RoleName; pkg: LaunchablePackage };

/** Who the window's cookie stands for, on this module, now. null: nobody. */
export async function launchViewer(packageId: string): Promise<LaunchViewer | null> {
  const value = (await cookies()).get(LAUNCH_COOKIE)?.value;
  if (!appApiOn() || !value || !SECRET.test(value) || !isUuid(packageId)) return null;
  const [row] = await db
    .select({ userId: scormLaunches.userId })
    .from(scormLaunches)
    .where(
      and(
        eq(scormLaunches.sessionHash, hash(value)),
        eq(scormLaunches.packageId, packageId),
        gt(scormLaunches.sessionExpiresAt, sql`now()`),
        // Her sign-in on the phone still stands. A sign-out ends it, and so does an administrator who sets her
        // password, which is how "a new password is due" closes the window: the cookie carries no claims to read.
        sql`EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = ${scormLaunches.authSessionId} AND s.user_id = ${scormLaunches.userId})`,
      ),
    )
    .limit(1);
  if (!row) return null;
  // The account and her place as they are now, by the rules the website follows.
  const status = await effectiveRole(db, row.userId);
  if (!status || !hasAnyRole(status.role, LEGACY_ROLES)) return null;
  const pkg = await packageForViewer(db, { id: row.userId, role: status.role }, packageId);
  return pkg && { id: row.userId, role: status.role, pkg };
}
