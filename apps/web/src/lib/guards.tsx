// Server-side guards. Use inside server components / server actions to assert
// the current user has the required role; throws redirect or notFound otherwise.

import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { db } from "@gml/db";
import { auth } from "@/auth";
import { ADMIN_ROLES, hasAnyRole, type RoleName } from "@gml/shared/auth/roles";
import { dutyFor, trainingContext, type Capability } from "@/lib/training/access";
import { sql } from "drizzle-orm";

/** The signed-in login's live programme duties, read once per request (spec 172, RT-14). */
export const actorTrainingContext = cache((userId: string) => trainingContext(db, userId));

/** Does the login have an active ASCEND participant record (spec 172, AS-08: My programmes)? Once per request. */
export const actorIsParticipant = cache(async (userId: string): Promise<boolean> => {
  const { rows } = await db.execute(sql`SELECT EXISTS (SELECT 1 FROM ascend_participants WHERE user_id = ${userId} AND active) AS yes`);
  return Boolean((rows[0] as { yes?: boolean } | undefined)?.yes);
});

/**
 * The signed-in login holds a live duty granting `capability` on `sessionId`.
 * Otherwise notFound(): a session someone is not staffed on does not exist for
 * them (lib/authz.ts). Admins are not let through here -- each surface that
 * also serves admins says so itself.
 */
export async function requireCapability(capability: Capability, sessionId: string) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const duty = dutyFor(await actorTrainingContext(session.user.id), capability, sessionId);
  if (!duty) notFound();
  return { session, duty };
}

/**
 * The attendance sheet of `sessionId` (spec 172, AP-D): programme admins record
 * and correct it at any session; a live duty with attendance.view (a trainer,
 * an assistant) reads her own session's. Anyone else: notFound(). Saving is the
 * admins' alone (requireRole in app/(authenticated)/attendance/[rttSessionId]/actions.ts).
 */
export async function requireAttendanceViewer(sessionId: string) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (hasAnyRole(session.user.role, ADMIN_ROLES)) return { session, canEdit: true, viewer: "admin" as const };
  const { duty } = await requireCapability("attendance.view", sessionId);
  // `viewer`: what the sheet may show her (lib/programmes/visibility.ts).
  return { session, canEdit: false, viewer: duty.duty };
}

export async function getSessionOrRedirect(nextPath = "/") {
  const session = await auth();
  if (!session?.user) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }
  return session;
}

export async function requireRole(roles: RoleName[]) {
  const session = await auth();
  if (!session?.user) {
    redirect(`/login`);
  }
  if (!hasAnyRole(session.user.role, roles)) {
    redirect("/forbidden");
  }
  return session;
}

export async function Guarded({
  roles,
  children,
  fallback = null,
}: {
  roles: RoleName[];
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) return fallback;
  if (!hasAnyRole(session.user.role, roles)) return fallback;
  return <>{children}</>;
}
