// What a login may do in training delivery (spec 172, RT-14; ADR-05, ADR-07).
//
// A login keeps ONE system role (users.role). Its programme duties are rows:
// programme_staff (a role in a programme or cohort, over dates) and, under it,
// session_staff (a duty on one session). They are read from the database on
// every request, never from the token, so ending a role, removing a duty or
// revoking a certification takes effect on the next request.
//
// Only the duty decides: never the designation, never the engagement
// (staff / volunteer). tests/governance/test_184 keeps those out of this file.
//
// Whether the login itself stays open is decided here too (effectiveRole,
// BQ-20 / AP-C), because it rests on the same roles.
//
// No "server-only": db is a parameter so the behaviour suite runs this directly
// (as lib/visibility.ts). The per-request guard is requireCapability in
// lib/guards.tsx.

import { and, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { ascendParticipants, certifications, mentors, programmeStaff, RTT_PROGRAMME_ID, rttSessions, sessionStaff, teachers, users } from "@gml/db/schema";
import { isRoleName, type RoleName } from "@gml/shared/auth/roles";
import type { Db } from "../visibility";

export type ProgrammeStaffRole = "trainer" | "assistant_trainer" | "indigenous_trainer" | "training_observer" | "support";
export type SessionDuty = "trainer" | "assistant_trainer" | "training_observer" | "support";

/**
 * Which programme roles may take which session duty. The database's own copy is
 * public.duty_fits_role (_post/019), which refuses a mismatched duty for every
 * writer; tests/behaviour/training-access.test.ts compares the two.
 */
export const DUTY_FITS_ROLE: Record<SessionDuty, readonly ProgrammeStaffRole[]> = {
  trainer: ["trainer", "indigenous_trainer"],
  assistant_trainer: ["assistant_trainer"],
  training_observer: ["training_observer"],
  support: ["trainer", "assistant_trainer", "indigenous_trainer", "training_observer", "support"],
};

export type Capability = "session.view" | "roster.view" | "attendance.view" | "material.read" | "observation.write";

/**
 * What each duty allows on ITS session. Exhaustive: a new duty does not compile
 * until it is given its capabilities. No duty writes attendance: GML
 * administrators record and correct it (AP-D); a trainer or an assistant reads
 * her session's sheet. A trainer also reads her RTT session's learning
 * material (RT-21). Nothing here reaches another session.
 */
export const DUTY_CAPABILITIES: Record<SessionDuty, readonly Capability[]> = {
  trainer: ["session.view", "roster.view", "attendance.view", "material.read"],
  assistant_trainer: ["session.view", "roster.view", "attendance.view"],
  training_observer: ["session.view", "observation.write"],
  support: ["session.view"],
};

export type LiveDuty = {
  id: string;
  sessionId: string;
  duty: SessionDuty;
  programmeId: string;
  cohortId: string | null;
  sessionStatus: string;
};

export type TrainingContext = {
  /** The programme roles live today (ids, for the staff workspace and its nav entry). */
  staffIds: string[];
  /** One of those roles is in RTT (the menu's subtitle names RTT only for such a login). */
  rtt: boolean;
  /** Duties not removed, under a role live today. */
  duties: LiveDuty[];
};

const today = sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`;

/** A programme role is live today: not revoked, within its dates, and an indigenous trainer's certification live too. */
export const roleLiveToday = and(
  isNull(programmeStaff.revokedAt),
  lte(programmeStaff.validFrom, today),
  or(isNull(programmeStaff.validTo), gte(programmeStaff.validTo, today)),
  or(
    sql`${programmeStaff.staffRole} <> 'indigenous_trainer'`,
    sql`EXISTS (SELECT 1 FROM ${certifications} c
                 WHERE c.id = ${programmeStaff.certificationId} AND c.revoked_at IS NULL
                   AND c.certified_on <= ${today} AND (c.valid_until IS NULL OR c.valid_until >= ${today}))`,
  ),
);

/** The live programme roles and session duties of `userId`, read now. */
export async function trainingContext(db: Db, userId: string): Promise<TrainingContext> {
  const [staff, duties] = await Promise.all([
    db
      .select({ id: programmeStaff.id, programmeId: programmeStaff.programmeId })
      .from(programmeStaff)
      .where(and(eq(programmeStaff.userId, userId), roleLiveToday)),
    db
      .select({
        id: sessionStaff.id,
        sessionId: sessionStaff.rttSessionId,
        duty: sessionStaff.responsibility,
        programmeId: rttSessions.programmeId,
        cohortId: rttSessions.cohortId,
        sessionStatus: rttSessions.status,
      })
      .from(sessionStaff)
      .innerJoin(programmeStaff, eq(programmeStaff.id, sessionStaff.programmeStaffId))
      .innerJoin(rttSessions, eq(rttSessions.id, sessionStaff.rttSessionId))
      .where(and(eq(sessionStaff.userId, userId), isNull(sessionStaff.removedAt), roleLiveToday)),
  ]);
  return { staffIds: staff.map((s) => s.id), rtt: staff.some((s) => s.programmeId === RTT_PROGRAMME_ID), duties: duties.map((d) => ({ ...d, duty: d.duty as SessionDuty })) };
}

/** A programme role not over: not revoked, not past valid_to, an indigenous trainer's certification not revoked or expired. Live today or starting later. */
const roleNotOver = and(
  isNull(programmeStaff.revokedAt),
  or(isNull(programmeStaff.validTo), gte(programmeStaff.validTo, today)),
  or(
    sql`${programmeStaff.staffRole} <> 'indigenous_trainer'`,
    sql`EXISTS (SELECT 1 FROM ${certifications} c
                 WHERE c.id = ${programmeStaff.certificationId} AND c.revoked_at IS NULL
                   AND (c.valid_until IS NULL OR c.valid_until >= ${today}))`,
  ),
);

/**
 * The responsibilities that stand apart from a teachers or mentors record
 * (BQ-20, AP-C): a programme role not over, or an ASCEND participant profile
 * that is active, in any enrolment status (a participant who has completed
 * keeps her record).
 *   "active"  one stands;
 *   "ended"   she held one and none stands;
 *   "none"    she never held one (a new login).
 */
export async function grantState(db: Db, userId: string): Promise<"active" | "ended" | "none"> {
  const staff = sql`SELECT 1 FROM ${programmeStaff} WHERE ${programmeStaff.userId} = ${userId}`;
  const profile = sql`SELECT 1 FROM ${ascendParticipants} WHERE ${ascendParticipants.userId} = ${userId}`;
  const { rows } = await db.execute(sql`
    SELECT EXISTS (${staff} AND ${roleNotOver}) OR EXISTS (${profile} AND ${ascendParticipants.active}) AS live,
           EXISTS (${staff}) OR EXISTS (${profile}) AS held`);
  const r = rows[0] as { live?: boolean; held?: boolean } | undefined;
  return r?.live ? "active" : r?.held ? "ended" : "none";
}

/**
 * Is the login's own record deactivated: an inactive teachers row for a
 * teacher, an inactive mentors row for a mentor (each at most one row:
 * teachers_user_id_uq, mentors_user_id_uq)? A login with no such record is not.
 */
function ownRecordInactive(row: { role: string; teacherActive: boolean | null; mentorActive: boolean | null }): boolean {
  return (row.role === "teacher" && row.teacherActive === false) || (row.role === "mentor" && row.mentorActive === false);
}

/**
 * The role `id` acts with now, or null when the login is locked. The one rule
 * for auth() (actorStatus), sign-in (signInRecord) and the WhatsApp sender
 * lookup (resolveSender):
 *   - null for a missing, inactive or soft-deleted profile or an unknown role
 *     (the access-token hook's refusals at mint time);
 *   - her own record deactivated (ownRecordInactive): "member" with
 *     `recordInactive` while a responsibility stands (grantState), else null.
 *     Not her stored role: a mentor kept as "mentor" would hold the
 *     programme-wide STAFF_ROLES view from a record that is meant to be closed;
 *   - a member: null once every responsibility she held has ended. A new login,
 *     or one whose only role starts later, stays open (onboarding).
 * Nothing is written to users: the lock undoes itself when a grant is added.
 * Throws on a failed read; each caller decides how to fail closed.
 */
export async function effectiveRole(db: Db, id: string): Promise<{ role: RoleName; recordInactive: boolean } | null> {
  const [row] = await db
    .select({
      role: users.role,
      active: users.active,
      deletedAt: users.deletedAt,
      teacherActive: teachers.active,
      mentorActive: mentors.active,
    })
    .from(users)
    .leftJoin(teachers, eq(teachers.userId, users.id))
    .leftJoin(mentors, eq(mentors.userId, users.id))
    .where(eq(users.id, id))
    .limit(1);
  if (!row || !row.active || row.deletedAt || !isRoleName(row.role)) return null;
  const closed = ownRecordInactive(row);
  if (!closed && row.role !== "member") return { role: row.role, recordInactive: false };
  const grants = await grantState(db, id);
  if (closed) return grants === "active" ? { role: "member", recordInactive: true } : null;
  return grants === "ended" ? null : { role: "member", recordInactive: false };
}

/** The duty on `sessionId` that grants `capability`, or null. */
export function dutyFor(ctx: TrainingContext, capability: Capability, sessionId: string): LiveDuty | null {
  return ctx.duties.find((d) => d.sessionId === sessionId && DUTY_CAPABILITIES[d.duty]?.includes(capability)) ?? null;
}
