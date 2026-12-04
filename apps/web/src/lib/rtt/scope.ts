// Which RTT subjects a viewer is shown: ONE predicate for every RTT surface
// (/rtt, the subject page, the progress tick, the open-quiz list and the
// dashboard's count of it, /rtt/progress and the webinar calendar).
//
// ── INACTIVE SUBJECTS (F43) ──────────────────────────────────────────────────
//
// The admin grid has an Active flag on RTT subjects and the self-paced hub
// honoured it, but /rtt listed, counted and linked every subject and the
// subject page never looked: retiring a subject changed nothing teachers saw.
// Only an administrator -- who may need to re-activate one -- still sees an
// inactive subject, marked as such.
//
// ── DISTRICT > ZONE (F42) ────────────────────────────────────────────────────
//
// RTT runs district > zone > term > subject, and /rtt showed every subject to
// everyone under a hard-coded "across Leh + Kargil". A subject is now taught
// to the whole programme, one district, or one zone (rtt_subjects.district_id
// / zone_id, migration 0038), and a place shows:
//   the programme-wide subjects, the district's, and -- for a zone -- that
//   zone's (a district shows the subjects of every zone in it).
// A TEACHER is always shown her own place, from the existing chain teachers ->
// schools -> zones -> districts; a teacher with no teachers row, the
// programme-wide subjects only. STAFF (every other role) see the whole
// programme by default and may choose a district, or a zone in it.
//
// ── LEARNING KEPT AFTER A TRANSFER (AP-B) ────────────────────────────────────
//
// Her place is her CURRENT school's, so a transfer used to hide every subject
// of the old zone, unfinished ones too: an open quiz could not be submitted, a
// SCORM commit 404'd, a started course could not be finished. A teacher is now
// also shown every subject she has STARTED (startedSubjects: her own ticks,
// quiz attempts or results, SCORM attempts, teach-back videos, and present or
// late webinar marks). Her own items are written only on a subject she was
// shown at the time, and marks only by an administrator, so this never reaches
// content she was never given; a subject she never touched at the old school
// stays hidden. No table records it: keptRttSubjects lists what a move kept,
// for the postings page, /rtt's chip and the transfer's audit row. Staff place
// filters (teachersIn) still follow the current school.
//
// Takes the database as a parameter so the behaviour suite can run it.

import { and, asc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  districts,
  quizAttempts,
  quizSubmissions,
  quizzes,
  rttAttendance,
  rttLessons,
  rttModules,
  rttProgress,
  rttReadings,
  rttSessions,
  rttSubjects,
  schools,
  scormAttempts,
  scormPackages,
  teachers,
  videoSubmissions,
  zones,
} from "@gml/db/schema";
import { STAFF_ROLES, hasAnyRole } from "@gml/shared/auth/roles";
// Relative, not @/: the behaviour suite imports this module without the app's path alias.
import { DENY_ALL, type Actor } from "../visibility";

type Db = NodePgDatabase<Record<string, unknown>>;

// lib/ids.ts's check, repeated because that module is server-only and this
// one, like lib/visibility.ts, is imported by the behaviour suite directly.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (raw: unknown): raw is string => typeof raw === "string" && UUID.test(raw);

/** A district, or one zone of it. */
export type Place = {
  districtId: string;
  districtName: string;
  zoneId: string | null;
  zoneName: string | null;
};

export type RttScope = {
  isAdmin: boolean;
  /** STAFF_ROLES: sees the whole programme, may choose a place. */
  isStaff: boolean;
  /** The place being shown; null means the whole programme. */
  place: Place | null;
  /** A teacher's own (active) teachers row; null for everyone else. */
  teacherId: string | null;
  /** A teacher's current phase (teachers.current_phase_id), if set. */
  currentPhaseId: string | null;
  /** WHERE predicate on rtt_subjects; undefined means every subject. */
  subjectWhere: SQL | undefined;
};

const programmeWide = and(isNull(rttSubjects.districtId), isNull(rttSubjects.zoneId))!;

/** The subjects taught in `place`: the programme's, its district's, its zone's. */
function subjectsIn(place: Place): SQL {
  return or(
    programmeWide,
    eq(rttSubjects.districtId, place.districtId),
    place.zoneId
      ? eq(rttSubjects.zoneId, place.zoneId)
      : inArray(rttSubjects.zoneId, sql`(SELECT ${zones.id} FROM ${zones} WHERE ${zones.districtId} = ${place.districtId})`),
  )!;
}

/**
 * Her own RTT evidence, one row per item: `subject_id` and when (`at`). The
 * learner's rows are keyed by her login, webinar marks by her teachers row.
 * Absent and excused marks are not evidence (marks are an administrator's, not
 * hers).
 */
function evidence(userId: string | null, teacherId: string): SQL {
  return sql`(
    SELECT ${rttModules.rttSubjectId} AS subject_id, ${rttProgress.completedAt} AS at FROM ${rttProgress}
      JOIN ${rttLessons} ON ${rttLessons.id} = ${rttProgress.rttLessonId}
      JOIN ${rttModules} ON ${rttModules.id} = ${rttLessons.rttModuleId}
     WHERE ${rttProgress.userId} = ${userId}
    UNION ALL SELECT ${rttReadings.rttSubjectId}, ${rttProgress.completedAt} FROM ${rttProgress}
      JOIN ${rttReadings} ON ${rttReadings.id} = ${rttProgress.rttReadingId}
     WHERE ${rttProgress.userId} = ${userId}
    UNION ALL SELECT ${quizzes.rttSubjectId}, ${quizAttempts.startedAt} FROM ${quizAttempts}
      JOIN ${quizzes} ON ${quizzes.id} = ${quizAttempts.quizId}
     WHERE ${quizAttempts.userId} = ${userId} AND ${quizzes.rttSubjectId} IS NOT NULL
    UNION ALL SELECT ${quizzes.rttSubjectId}, ${quizSubmissions.submittedAt} FROM ${quizSubmissions}
      JOIN ${quizzes} ON ${quizzes.id} = ${quizSubmissions.quizId}
     WHERE ${quizSubmissions.userId} = ${userId} AND ${quizzes.rttSubjectId} IS NOT NULL
    UNION ALL SELECT ${scormPackages.rttSubjectId}, ${scormAttempts.firstLaunchedAt} FROM ${scormAttempts}
      JOIN ${scormPackages} ON ${scormPackages.id} = ${scormAttempts.packageId}
     WHERE ${scormAttempts.userId} = ${userId}
    UNION ALL SELECT ${rttSessions.rttSubjectId}, ${rttAttendance.markedAt} FROM ${rttAttendance}
      JOIN ${rttSessions} ON ${rttSessions.id} = ${rttAttendance.rttSessionId}
     WHERE ${rttAttendance.teacherId} = ${teacherId} AND ${rttAttendance.status} IN ('present', 'late')
       AND ${rttSessions.rttSubjectId} IS NOT NULL
    UNION ALL SELECT ${videoSubmissions.contextId}, ${videoSubmissions.createdAt} FROM ${videoSubmissions}
     WHERE ${videoSubmissions.submittedByUserId} = ${userId} AND ${videoSubmissions.contextType} = 'teach_back'
       AND ${videoSubmissions.contextId} IS NOT NULL
  )`;
}

/** The RTT subjects she has started: a subquery of ids, for `rtt_subjects.id IN`. */
function startedSubjects(userId: string, teacherId: string): SQL {
  return sql`(SELECT e.subject_id FROM ${evidence(userId, teacherId)} e)`;
}

export type KeptSubject = { id: string; name: string; firstAt: Date };

/**
 * What a move kept open for a teacher: the active subjects she has started
 * that her current place does not teach, first started first. The postings
 * page lists them, /rtt marks them, and a transfer or correction records
 * their ids in its audit row. None for an inactive teacher: rttScope shows
 * her nothing.
 */
export async function keptRttSubjects(db: Db, teacherId: string): Promise<KeptSubject[]> {
  const [home] = await db
    .select({ userId: teachers.userId, districtId: districts.id, districtName: districts.name, zoneId: zones.id, zoneName: zones.name })
    .from(teachers)
    .innerJoin(schools, eq(schools.id, teachers.schoolId))
    .innerJoin(zones, eq(zones.id, schools.zoneId))
    .innerJoin(districts, eq(districts.id, zones.districtId))
    .where(and(eq(teachers.id, teacherId), eq(teachers.active, true)))
    .limit(1);
  if (!home) return [];
  const { userId, ...place } = home;
  const firstAt = sql`min(e.at)`;
  return db
    .select({ id: rttSubjects.id, name: rttSubjects.name, firstAt: firstAt.mapWith(rttProgress.completedAt) })
    .from(rttSubjects)
    .innerJoin(sql`${evidence(userId, teacherId)} e`, sql`e.subject_id = ${rttSubjects.id}`)
    // coalesce: her zone's `zone_id = ...` is NULL for a subject taught to a
    // whole district, and NOT NULL would drop exactly the subjects a move keeps.
    .where(and(eq(rttSubjects.active, true), sql`NOT coalesce(${subjectsIn(place)}, false)`))
    .groupBy(rttSubjects.id, rttSubjects.name)
    .orderBy(firstAt, asc(rttSubjects.name));
}

/** A requested place, resolved; a zone names its own district. */
export async function resolvePlace(db: Db, requested: { district?: string; zone?: string }): Promise<Place | null> {
  if (isUuid(requested.zone)) {
    const [z] = await db
      .select({ districtId: districts.id, districtName: districts.name, zoneId: zones.id, zoneName: zones.name })
      .from(zones)
      .innerJoin(districts, eq(districts.id, zones.districtId))
      .where(eq(zones.id, requested.zone))
      .limit(1);
    if (z) return z;
  }
  if (isUuid(requested.district)) {
    const [d] = await db
      .select({ districtId: districts.id, districtName: districts.name })
      .from(districts)
      .where(eq(districts.id, requested.district))
      .limit(1);
    if (d) return { ...d, zoneId: null, zoneName: null };
  }
  return null;
}

/**
 * The viewer's RTT scope. `requested` (?district= / ?zone=) is honoured for
 * staff only: a teacher is shown her own place whatever the URL says.
 */
export async function rttScope(
  db: Db,
  actor: Actor,
  requested: { district?: string; zone?: string } = {},
): Promise<RttScope> {
  const isAdmin = actor.role === "programme_admin" || actor.role === "super_admin";
  const isStaff = hasAnyRole(actor.role, STAFF_ROLES);
  const active = isAdmin ? undefined : eq(rttSubjects.active, true);

  if (isStaff) {
    const place = await resolvePlace(db, requested);
    return {
      isAdmin,
      isStaff,
      place,
      teacherId: null,
      currentPhaseId: null,
      subjectWhere: and(active, place ? subjectsIn(place) : undefined),
    };
  }
  // Neither staff nor teacher (a role added later, or a kept `member` login):
  // no subjects until a grant gives some, and nothing kept from a posting.
  if (actor.role !== "teacher") return { isAdmin, isStaff, place: null, teacherId: null, currentPhaseId: null, subjectWhere: DENY_ALL };

  const [home] = await db
    .select({
      teacherId: teachers.id,
      districtId: districts.id,
      districtName: districts.name,
      zoneId: zones.id,
      zoneName: zones.name,
      currentPhaseId: teachers.currentPhaseId,
    })
    .from(teachers)
    .innerJoin(schools, eq(schools.id, teachers.schoolId))
    .innerJoin(zones, eq(zones.id, schools.zoneId))
    .innerJoin(districts, eq(districts.id, zones.districtId))
    .where(and(eq(teachers.userId, actor.id), eq(teachers.active, true)))
    .limit(1);
  if (!home) {
    // No (active) teacher record, so no place: what is taught everywhere.
    return { isAdmin, isStaff, place: null, teacherId: null, currentPhaseId: null, subjectWhere: and(active, programmeWide) };
  }
  const { teacherId, currentPhaseId, ...place } = home;
  // Her place's subjects, and every subject she has started wherever it is
  // taught (AP-B). `active` still applies: a retired subject stays hidden.
  return {
    isAdmin,
    isStaff,
    place,
    teacherId,
    currentPhaseId,
    subjectWhere: and(active, or(subjectsIn(place), inArray(rttSubjects.id, startedSubjects(actor.id, teacherId)))),
  };
}

/**
 * teachers.id predicate for a staff place filter: the teachers whose school
 * is in the place. Undefined for the whole programme.
 */
export function teachersIn(place: Place | null): SQL | undefined {
  if (!place) return undefined;
  const zoneIds = place.zoneId
    ? sql`(${place.zoneId}::uuid)`
    : sql`(SELECT ${zones.id} FROM ${zones} WHERE ${zones.districtId} = ${place.districtId})`;
  return inArray(teachers.schoolId, sql`(SELECT ${schools.id} FROM ${schools} WHERE ${schools.zoneId} IN ${zoneIds})`);
}

/**
 * schools.id predicate for a staff place filter: the schools whose zone is in
 * the place. Undefined for the whole programme. The student-progress overview
 * (lib/teaching/progress.ts) lists schools, where teachersIn lists teachers.
 */
export function schoolsIn(place: Place | null): SQL | undefined {
  if (!place) return undefined;
  const zoneIds = place.zoneId
    ? sql`(${place.zoneId}::uuid)`
    : sql`(SELECT ${zones.id} FROM ${zones} WHERE ${zones.districtId} = ${place.districtId})`;
  return inArray(schools.zoneId, zoneIds);
}

export type PlaceOption = { districtId: string; districtName: string; zones: Array<{ id: string; name: string }> };

/** Every district with its zones, for the staff picker. */
export async function placeOptions(db: Db): Promise<PlaceOption[]> {
  const rows = await db
    .select({ districtId: districts.id, districtName: districts.name, zoneId: zones.id, zoneName: zones.name })
    .from(districts)
    .leftJoin(zones, eq(zones.districtId, districts.id))
    .orderBy(asc(districts.name), asc(zones.name));
  const out: PlaceOption[] = [];
  for (const r of rows) {
    let d = out.find((o) => o.districtId === r.districtId);
    if (!d) out.push((d = { districtId: r.districtId, districtName: r.districtName, zones: [] }));
    if (r.zoneId && r.zoneName) d.zones.push({ id: r.zoneId, name: r.zoneName });
  }
  return out;
}

/** "Zone, District" or "District". */
export function placeLabel(place: Place): string {
  return place.zoneName ? `${place.zoneName}, ${place.districtName}` : place.districtName;
}
