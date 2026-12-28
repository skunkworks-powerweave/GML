// An ASCEND participant's own reads (spec 172, R5: AS-08).
//
// Everything starts from the signed-in login's own ascend_participants row
// (user_id = the login); no id from a URL or a form decides whose data is
// read. A login with no row, or whose row is deactivated, has no participant
// view at all (BQ-20, AP-C: deactivating the profile ends it).
//
// Takes the database as a parameter so the behaviour suite can run it.

import { and, asc, eq, inArray, ne } from "drizzle-orm";
import {
  ASCEND_PROGRAMME_ID,
  ascendParticipants,
  cohorts,
  districts,
  programmeEnrolments,
  rttAttendance,
  rttSessions,
  schools,
  states,
  zones,
} from "@gml/db/schema";
import type { Db } from "../visibility";

/** Her active profile, with the names of the places joined in. */
export async function myParticipant(db: Db, userId: string) {
  const [row] = await db
    .select({
      id: ascendParticipants.id,
      fullName: ascendParticipants.fullName,
      hindiName: ascendParticipants.hindiName,
      username: ascendParticipants.accessId,
      photoFileId: ascendParticipants.photoFileId,
      phone: ascendParticipants.phone,
      institutionKind: ascendParticipants.institutionKind,
      school: schools.name,
      institutionName: ascendParticipants.institutionName,
      zone: zones.name,
      district: districts.name,
      state: states.name,
      designation: ascendParticipants.designation,
      designationDetail: ascendParticipants.designationDetail,
      roleJoinedYear: ascendParticipants.roleJoinedYear,
      expectedRetirementYear: ascendParticipants.expectedRetirementYear,
      leadershipYears: ascendParticipants.leadershipYears,
      trainingLanguage: ascendParticipants.preferredTrainingLanguage,
    })
    .from(ascendParticipants)
    .leftJoin(schools, eq(schools.id, ascendParticipants.schoolId))
    .leftJoin(zones, eq(zones.id, ascendParticipants.zoneId))
    .leftJoin(districts, eq(districts.id, ascendParticipants.districtId))
    .leftJoin(states, eq(states.id, ascendParticipants.stateId))
    .where(and(eq(ascendParticipants.userId, userId), eq(ascendParticipants.active, true)))
    .limit(1);
  return row ?? null;
}

/** Her open (active or paused) ASCEND enrolment: without one she cannot sign the consent form. */
export async function openEnrolment(db: Db, participantId: string) {
  const [open] = await db
    .select({ id: programmeEnrolments.id })
    .from(programmeEnrolments)
    .where(and(eq(programmeEnrolments.ascendParticipantId, participantId), eq(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID), inArray(programmeEnrolments.status, ["active", "paused"])))
    .limit(1);
  return open ?? null;
}

/** What her profile already fills into Part A of the consent form. */
export const consentPrefill = (me: NonNullable<Awaited<ReturnType<typeof myParticipant>>>, email: string | null | undefined) => ({
  "partA.fullName": me.fullName,
  "partA.designation": [me.designation, me.designationDetail].filter(Boolean).join(" · "),
  "partA.zone": me.zone ?? "",
  "partA.institution": (me.institutionKind === "school" ? me.school : me.institutionName) ?? "",
  "partA.mobile": me.phone ?? "",
  "partA.email": email ?? "",
});

/**
 * The sessions of the cohorts she is enrolled in, each with her own mark (null
 * if none). A withdrawn enrolment contributes none: no more links to sessions.
 */
export async function participantSessions(db: Db, participantId: string) {
  return db
    .select({
      id: rttSessions.id,
      title: rttSessions.title,
      scheduledAt: rttSessions.scheduledAt,
      type: rttSessions.type,
      venue: rttSessions.venue,
      link: rttSessions.linkOrRecording,
      status: rttSessions.status,
      cohort: cohorts.label,
      mark: rttAttendance.status,
    })
    .from(programmeEnrolments)
    .innerJoin(rttSessions, eq(rttSessions.cohortId, programmeEnrolments.cohortId))
    .innerJoin(cohorts, eq(cohorts.id, rttSessions.cohortId))
    .leftJoin(
      rttAttendance,
      and(eq(rttAttendance.rttSessionId, rttSessions.id), eq(rttAttendance.enrolmentId, programmeEnrolments.id)),
    )
    .where(and(eq(programmeEnrolments.ascendParticipantId, participantId), ne(programmeEnrolments.status, "withdrawn")))
    .orderBy(asc(rttSessions.scheduledAt), asc(rttSessions.sequence));
}
