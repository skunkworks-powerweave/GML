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
// A webinar's mark also carries the minutes she attended (FLOW-7): whole
// minutes, 0 to the session's length (600 when it has none), or none. They are
// kept only on a present or late mark, as progress.ts adds them up -- so minutes
// typed for a row that ends up without one are refused, not dropped, and the
// refusal lists every such row.
//
// At an ASCEND session (Cycle 1, plan 13.2) a mark that is already saved is
// changed only with a reason, which goes into that change's entry in the audit
// row. Saves of one such session take turns on its row, so of two first marks
// for one person the later is asked for its reason instead of overwriting.
//
// Takes the database as a parameter so the behaviour suite can run it.

import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import {
  ASCEND_PROGRAMME_ID,
  ascendParticipants,
  cohorts,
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
import { ATTENDANCE_STATUSES, ATTENDED, type MarkResult } from "../rtt/attendance";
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
  /** An ASCEND session: its saved marks are changed only with a reason. */
  ascend: boolean;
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
      ascend: sql<boolean>`${rttSessions.programmeId} = ${ASCEND_PROGRAMME_ID}`,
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
  /** Minutes attended, once recorded. */
  minutes: number | null;
};

const OPEN = ["active", "paused"];

/**
 * The cohort's open enrolments, and anyone already marked at the session, as
 * `viewer` may see them (lib/programmes/visibility.ts).
 * `exceptUserId`: the marker's own enrolment is left out, an admin's too (no self-marking).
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
      designation: ascendParticipants.designation,
      trainingLanguage: ascendParticipants.preferredTrainingLanguage,
      status: rttAttendance.status,
      markedAt: rttAttendance.markedAt,
      markedBy: loginLabel(viewer),
      minutes: rttAttendance.minutesAttended,
      onRoster: sql<boolean>`${programmeEnrolments.status} IN ('active', 'paused')`,
    })
    .from(programmeEnrolments)
    .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
    .leftJoin(schools, eq(schools.id, sql`coalesce(${ascendParticipants.schoolId}, ${teachers.schoolId})`))
    .leftJoin(zones, eq(zones.id, sql`coalesce(${ascendParticipants.zoneId}, ${schools.zoneId})`))
    .leftJoin(districts, eq(districts.id, ascendParticipants.districtId))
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
    minutes: r.minutes,
  }));
}

const emptyCounts = (): Record<AttendanceStatus, number> =>
  Object.fromEntries(ATTENDANCE_STATUSES.map((s) => [s, 0])) as Record<AttendanceStatus, number>;

/** rtt_attendance_minutes_check (0047): no mark carries more, whatever the session's length. */
const MINUTES_LIMIT = 1440;
const UNTIMED_SESSION_MINUTES = 600;

/** The most minutes a mark at this session may carry. */
export const maxMinutes = (session: Pick<CohortSession, "durationMin">) => Math.min(session.durationMin ?? UNTIMED_SESSION_MINUTES, MINUTES_LIMIT);

/** The sessions whose sheet takes minutes. */
export const takesMinutes = (session: Pick<CohortSession, "type">) => session.type === "webinar";

/** The longest reason a changed mark takes. */
export const REASON_LIMIT = 200;
export type CohortMarkResult = MarkResult | { ok: false; error: "reason_required"; rows: string[] };

/**
 * Save marks for a cohort session as `actorId`; the same contract as lib/rtt/attendance.ts markAttendance.
 * `minutes` (by enrolment; null = none) is the webinar sheet's column: that sheet posts one for every
 * row, so a row without one has none. A value for a row that ends up without a present or late mark
 * is refused ("minutes_not_attended"), not dropped. It is ignored for any other type of session.
 * `reasons` (by enrolment) says why a saved mark changes; only an ASCEND session asks for them.
 */
export async function markCohortAttendance(
  db: Db,
  input: {
    sessionId: string;
    marks: ReadonlyMap<string, AttendanceStatus>;
    minutes?: ReadonlyMap<string, number | null>;
    reasons?: ReadonlyMap<string, string>;
    fillPresent?: boolean;
    actorId: string;
    exceptUserId?: string;
  },
): Promise<CohortMarkResult> {
  const session = await cohortSession(db, input.sessionId);
  if (!session) return { ok: false, error: "not_found" };
  if (session.status === "cancelled") return { ok: false, error: "cancelled" };
  const withMinutes = takesMinutes(session);
  for (const m of withMinutes ? (input.minutes?.values() ?? []) : []) {
    if (m !== null && (!Number.isInteger(m) || m < 0 || m > maxMinutes(session))) return { ok: false, error: "invalid" };
  }
  const reasonOf = (id: string) => (session.ascend ? (input.reasons?.get(id)?.trim() ?? "") : "");
  for (const id of input.reasons?.keys() ?? []) if (reasonOf(id).length > REASON_LIMIT) return { ok: false, error: "invalid" };
  // Ids and flags only: nothing of the roster is shown from here.
  const roster = await cohortRoster(db, session, "support", input.exceptUserId);
  const known = new Set(roster.map((r) => r.enrolmentId));
  for (const id of input.marks.keys()) if (!known.has(id)) return { ok: false, error: "not_on_roster" };

  const wanted = new Map(input.marks);
  // "Mark all present" fills the unmarked. At an ASCEND session it never touches a mark another save wrote meanwhile.
  if (input.fillPresent) for (const r of roster) if (r.onRoster && !wanted.has(r.enrolmentId) && !(session.ascend && r.status)) wanted.set(r.enrolmentId, "present");
  const unattended: string[] = [];
  for (const [id, m] of withMinutes ? (input.minutes ?? []) : []) {
    const status = wanted.get(id);
    if (m !== null && !(status && ATTENDED.includes(status))) unattended.push(id);
  }
  if (unattended.length) return { ok: false, error: "minutes_not_attended", rows: unattended };
  if (wanted.size === 0) return { ok: true, changed: 0, counts: emptyCounts(), changes: [] };

  // Locked and inserted in a fixed order, as markAttendance does; the same shortcut for a mark a concurrent
  // save writes first (never at an ASCEND session, whose saves take turns on the session's row).
  if (session.ascend) await db.execute(sql`SELECT 1 FROM rtt_sessions WHERE id = ${session.id} FOR NO KEY UPDATE`);
  const before = new Map(
    (
      await db
        .select({ enrolmentId: rttAttendance.enrolmentId, status: rttAttendance.status, minutes: rttAttendance.minutesAttended })
        .from(rttAttendance)
        .where(and(eq(rttAttendance.rttSessionId, session.id), inArray(rttAttendance.enrolmentId, [...wanted.keys()])))
        .orderBy(rttAttendance.id)
        .for("update")
    ).map((r) => [r.enrolmentId, r]),
  );
  const minutesOf = (id: string, status: AttendanceStatus) => (withMinutes && ATTENDED.includes(status) ? (input.minutes?.get(id) ?? null) : null);
  if (session.ascend) {
    const unexplained = [...wanted].flatMap(([id, status]) => {
      const was = before.get(id);
      const changes = was && (was.status !== status || (withMinutes && was.minutes !== minutesOf(id, status)));
      return changes && !reasonOf(id) ? [id] : [];
    });
    if (unexplained.length) return { ok: false, error: "reason_required", rows: unexplained };
  }
  const markedAt = new Date();
  const written = await db
    .insert(rttAttendance)
    .values(
      [...wanted].sort(([a], [b]) => a.localeCompare(b)).map(([enrolmentId, status]) => ({
        rttSessionId: session.id,
        enrolmentId,
        status,
        minutesAttended: minutesOf(enrolmentId, status),
        markedByUserId: input.actorId,
        markedAt,
      })),
    )
    .onConflictDoUpdate({
      target: [rttAttendance.rttSessionId, rttAttendance.enrolmentId],
      targetWhere: sql`${rttAttendance.enrolmentId} IS NOT NULL`,
      set: {
        status: sql`excluded.status`,
        ...(withMinutes ? { minutesAttended: sql`excluded.minutes_attended` } : {}),
        markedByUserId: sql`excluded.marked_by_user_id`,
        markedAt: sql`excluded.marked_at`,
      },
      // An unchanged mark keeps who took it and when.
      setWhere: withMinutes
        ? sql`${rttAttendance.status} IS DISTINCT FROM excluded.status OR ${rttAttendance.minutesAttended} IS DISTINCT FROM excluded.minutes_attended`
        : sql`${rttAttendance.status} IS DISTINCT FROM excluded.status`,
    })
    .returning({ enrolmentId: rttAttendance.enrolmentId, status: rttAttendance.status, minutes: rttAttendance.minutesAttended });
  const counts = emptyCounts();
  for (const w of written) counts[w.status] += 1;
  const changes = written.map((w) => {
    const was = before.get(w.enrolmentId);
    const reason = was ? reasonOf(w.enrolmentId!) : "";
    return {
      enrolmentId: w.enrolmentId!,
      from: was?.status ?? null,
      to: w.status,
      ...(withMinutes ? { minutesFrom: was?.minutes ?? null, minutesTo: w.minutes } : {}),
      ...(reason ? { reason } : {}),
    };
  });
  return { ok: true, changed: written.length, counts, changes };
}
