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
// No "server-only": db is a parameter so the behaviour suite runs this directly
// (as lib/visibility.ts). The per-request guard is requireCapability in
// lib/guards.tsx.

import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { ascendParticipants, certifications, programmeEnrolments, programmeStaff, rttSessions, sessionStaff } from "@gml/db/schema";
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

export type Capability = "session.view" | "roster.view" | "attendance.mark" | "observation.write";

/**
 * What each duty allows on ITS session. Exhaustive: a new duty does not compile
 * until it is given its capabilities. Assistants do not mark attendance until
 * BQ-16 is answered; nothing here reaches another session.
 */
export const DUTY_CAPABILITIES: Record<SessionDuty, readonly Capability[]> = {
  trainer: ["session.view", "roster.view", "attendance.mark"],
  assistant_trainer: ["session.view", "roster.view"],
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
  /** Duties not removed, under a role live today. */
  duties: LiveDuty[];
};

const today = sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`;

/** A programme role is live today: not revoked, within its dates, and an indigenous trainer's certification live too. */
const roleLiveToday = and(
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
      .select({ id: programmeStaff.id })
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
  return { staffIds: staff.map((s) => s.id), duties: duties.map((d) => ({ ...d, duty: d.duty as SessionDuty })) };
}

/**
 * Does `userId` hold a grant that stands apart from her teachers or mentors
 * record (BQ-20): a live programme role, or an open enrolment as an ASCEND
 * participant (her profile active)? While one does, deactivating that record closes only the
 * teacher or mentor surfaces; auth.ts locks the whole login when none does.
 */
export async function hasLiveGrant(db: Db, userId: string): Promise<boolean> {
  const [staff] = await db
    .select({ id: programmeStaff.id })
    .from(programmeStaff)
    .where(and(eq(programmeStaff.userId, userId), roleLiveToday))
    .limit(1);
  if (staff) return true;
  const [enrolment] = await db
    .select({ id: programmeEnrolments.id })
    .from(programmeEnrolments)
    .innerJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .where(and(eq(ascendParticipants.userId, userId), eq(ascendParticipants.active, true), inArray(programmeEnrolments.status, ["active", "paused"])))
    .limit(1);
  return !!enrolment;
}

/** The duty on `sessionId` that grants `capability`, or null. */
export function dutyFor(ctx: TrainingContext, capability: Capability, sessionId: string): LiveDuty | null {
  return ctx.duties.find((d) => d.sessionId === sessionId && DUTY_CAPABILITIES[d.duty]?.includes(capability)) ?? null;
}
