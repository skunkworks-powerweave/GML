// Attendance at a session of a tracking programme -- ASCEND's webinars and
// in-person days (spec 172, AS-07; ADR-12). RTT sessions keep their own
// teacher-keyed roster and marking (lib/rtt/attendance.ts); a session of any
// other programme belongs to a cohort, and its roster is that cohort's
// enrolments, each mark keyed by the enrolment (rtt_attendance.enrolment_id).
//
// The roster is the cohort's OPEN enrolments (active, paused), plus anyone
// already marked here, flagged when no longer open -- as the RTT roster keeps
// a teacher who moved. A save upserts on (session, enrolment) and leaves an
// unchanged mark's "marked by ... when" alone. _post/019 refuses a mark for
// someone outside the cohort and any new mark on a cancelled session.
//
// Takes the database as a parameter so the behaviour suite can run it.

import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import {
  ascendParticipants,
  cohorts,
  designations,
  districts,
  programmeEnrolments,
  programmes,
  RTT_PROGRAMME_ID,
  rttAttendance,
  rttSessions,
  schools,
  teachers,
  users,
  zones,
} from "@gml/db/schema";
import type { Db } from "../visibility";
import type { AttendanceStatus } from "../rtt/progress";
import { ATTENDANCE_STATUSES, type MarkResult } from "../rtt/attendance";
import { consents } from "../programmes/progress";
import { loginLabel, mayShow, projectParticipant, type Viewer, type VisibleParticipant } from "../programmes/visibility";

export type CohortSession = {
  id: string;
  title: string;
  scheduledAt: Date | null;
  type: string | null;
  durationMin: number | null;
  status: string;
  programmeName: string;
  cohortId: string;
  cohortLabel: string;
};

/** A session of a tracking programme, or null (no such session, or an RTT one). */
export async function cohortSession(db: Db, sessionId: string): Promise<CohortSession | null> {
  const [s] = await db
    .select({
      id: rttSessions.id,
      title: rttSessions.title,
      scheduledAt: rttSessions.scheduledAt,
      type: rttSessions.type,
      durationMin: rttSessions.durationMin,
      status: rttSessions.status,
      programmeName: programmes.name,
      cohortId: cohorts.id,
      cohortLabel: cohorts.label,
    })
    .from(rttSessions)
    .innerJoin(programmes, eq(programmes.id, rttSessions.programmeId))
    .innerJoin(cohorts, eq(cohorts.id, rttSessions.cohortId))
    .where(and(eq(rttSessions.id, sessionId), ne(rttSessions.programmeId, RTT_PROGRAMME_ID)))
    .limit(1);
  return s ?? null;
}

export type CohortRosterEntry = {
  enrolmentId: string;
  /** What `viewer` may see of her (lib/programmes/visibility.ts); the rest is not here. */
  who: VisibleParticipant;
  status: AttendanceStatus | null;
  markedAt: Date | null;
  /** Who took the mark: the account's name (an admin is shown its email when it has none); null when unknown. */
  markedBy: string | null;
  /** False for someone marked here whose enrolment is no longer open. */
  onRoster: boolean;
};

const OPEN = ["active", "paused"];

/**
 * The cohort's open enrolments, and anyone already marked at the session, as
 * `viewer` may see them (lib/programmes/visibility.ts).
 * `exceptUserId`: the marking trainer's own enrolment is left out (no self-marking).
 */
export async function cohortRoster(
  db: Db,
  session: Pick<CohortSession, "id" | "cohortId">,
  viewer: Viewer,
  exceptUserId?: string,
): Promise<CohortRosterEntry[]> {
  const rows = await db
    .select({
      enrolmentId: programmeEnrolments.id,
      programmeId: programmeEnrolments.programmeId,
      participantId: ascendParticipants.id,
      fullName: sql<string>`coalesce(${ascendParticipants.fullName}, ${teachers.fullName})`,
      hindiName: sql<string | null>`coalesce(${ascendParticipants.hindiName}, ${teachers.hindiName})`,
      institution: sql<string | null>`coalesce(${schools.name}, ${ascendParticipants.institutionName})`,
      place: sql<string | null>`coalesce(${zones.name}, ${districts.name})`,
      designation: designations.label,
      trainingLanguage: ascendParticipants.preferredTrainingLanguage,
      status: rttAttendance.status,
      markedAt: rttAttendance.markedAt,
      markedBy: loginLabel(viewer),
      onRoster: sql<boolean>`${programmeEnrolments.status} IN ('active', 'paused')`,
    })
    .from(programmeEnrolments)
    .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
    .leftJoin(schools, eq(schools.id, sql`coalesce(${ascendParticipants.schoolId}, ${teachers.schoolId})`))
    .leftJoin(zones, eq(zones.id, sql`coalesce(${ascendParticipants.zoneId}, ${schools.zoneId})`))
    .leftJoin(districts, eq(districts.id, ascendParticipants.districtId))
    .leftJoin(designations, eq(designations.id, ascendParticipants.designationId))
    .leftJoin(rttAttendance, and(eq(rttAttendance.enrolmentId, programmeEnrolments.id), eq(rttAttendance.rttSessionId, session.id)))
    .leftJoin(users, eq(users.id, rttAttendance.markedByUserId))
    .where(
      and(
        eq(programmeEnrolments.cohortId, session.cohortId),
        or(inArray(programmeEnrolments.status, OPEN), sql`${rttAttendance.id} IS NOT NULL`),
        exceptUserId
          ? sql`coalesce(${ascendParticipants.userId}, ${teachers.userId}) IS DISTINCT FROM ${exceptUserId}::uuid`
          : undefined,
      ),
    )
    .orderBy(asc(sql`coalesce(${ascendParticipants.fullName}, ${teachers.fullName})`), asc(programmeEnrolments.id));

  // The status flag, read only for a viewer who may see it; a teacher has no consent form, hence "none".
  const consent: Awaited<ReturnType<typeof consents>> = mayShow(viewer, "consent")
    ? await consents(db, rows.flatMap((r) => (r.participantId ? [r.participantId] : [])), [...new Set(rows.map((r) => r.programmeId))])
    : new Map();
  return rows.map((r) => ({
    enrolmentId: r.enrolmentId,
    who: projectParticipant(viewer, {
      name: { en: r.fullName, hi: r.hindiName },
      institution: r.institution,
      place: r.place,
      designation: r.designation,
      trainingLanguage: r.trainingLanguage,
      consent: consent.get(`${r.participantId}:${r.programmeId}`)?.state ?? "none",
    }),
    status: r.status,
    markedAt: r.markedAt,
    markedBy: r.markedBy,
    onRoster: Boolean(r.onRoster),
  }));
}

const emptyCounts = (): Record<AttendanceStatus, number> =>
  Object.fromEntries(ATTENDANCE_STATUSES.map((s) => [s, 0])) as Record<AttendanceStatus, number>;

/** Save marks for a cohort session as `actorId`; the same contract as lib/rtt/attendance.ts markAttendance. */
export async function markCohortAttendance(
  db: Db,
  input: { sessionId: string; marks: ReadonlyMap<string, AttendanceStatus>; fillPresent?: boolean; actorId: string; exceptUserId?: string },
): Promise<MarkResult> {
  const session = await cohortSession(db, input.sessionId);
  if (!session) return { ok: false, error: "not_found" };
  if (session.status === "cancelled") return { ok: false, error: "cancelled" };
  // Ids and flags only: nothing of the roster is shown from here.
  const roster = await cohortRoster(db, session, "support", input.exceptUserId);
  const known = new Set(roster.map((r) => r.enrolmentId));
  for (const id of input.marks.keys()) if (!known.has(id)) return { ok: false, error: "not_on_roster" };

  const wanted = new Map(input.marks);
  if (input.fillPresent) for (const r of roster) if (r.onRoster && !wanted.has(r.enrolmentId)) wanted.set(r.enrolmentId, "present");
  if (wanted.size === 0) return { ok: true, changed: 0, counts: emptyCounts() };

  const markedAt = new Date();
  const written = await db
    .insert(rttAttendance)
    .values([...wanted].map(([enrolmentId, status]) => ({ rttSessionId: session.id, enrolmentId, status, markedByUserId: input.actorId, markedAt })))
    .onConflictDoUpdate({
      target: [rttAttendance.rttSessionId, rttAttendance.enrolmentId],
      targetWhere: sql`${rttAttendance.enrolmentId} IS NOT NULL`,
      set: { status: sql`excluded.status`, markedByUserId: sql`excluded.marked_by_user_id`, markedAt: sql`excluded.marked_at` },
      // An unchanged mark keeps who took it and when.
      setWhere: sql`${rttAttendance.status} IS DISTINCT FROM excluded.status`,
    })
    .returning({ status: rttAttendance.status });
  const counts = emptyCounts();
  for (const w of written) counts[w.status] += 1;
  return { ok: true, changed: written.length, counts };
}
