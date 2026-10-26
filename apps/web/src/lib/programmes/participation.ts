// A teacher's part in the programmes (spec 172, R7: AR-03), for her profile:
// her enrolments (RTT, ASCEND) with the completions recorded under them (an
// RTT cycle's, beside the enrolment that stays open), the programme roles her
// login holds (trainer, indigenous trainer, ...) and her certifications. Her
// mentoring pairings have their own card on the profile already.
//
// Read only where the profile itself may be opened (mayOpenTeacher).
// db is a parameter so the behaviour suite runs this directly.

import { asc, desc, eq } from "drizzle-orm";
import { certifications, cohorts, programmeEnrolments, programmeStaff, programmes } from "@gml/db/schema";
import type { Db } from "../visibility";
import { completionStatus } from "./completion";

export async function teacherParticipation(db: Db, teacherId: string, userId: string | null) {
  const [enrolments, roles, certs] = await Promise.all([
    db
      .select({
        id: programmeEnrolments.id,
        programme: programmes.name,
        cohort: cohorts.label,
        status: programmeEnrolments.status,
        enrolledOn: programmeEnrolments.enrolledOn,
        endedOn: programmeEnrolments.endedOn,
      })
      .from(programmeEnrolments)
      .innerJoin(programmes, eq(programmes.id, programmeEnrolments.programmeId))
      .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
      .where(eq(programmeEnrolments.teacherId, teacherId))
      .orderBy(desc(programmeEnrolments.enrolledOn)),
    userId
      ? db
          .select({
            id: programmeStaff.id,
            programme: programmes.name,
            cohort: cohorts.label,
            role: programmeStaff.staffRole,
            engagement: programmeStaff.engagement,
            validFrom: programmeStaff.validFrom,
            validTo: programmeStaff.validTo,
            revokedAt: programmeStaff.revokedAt,
          })
          .from(programmeStaff)
          .innerJoin(programmes, eq(programmes.id, programmeStaff.programmeId))
          .leftJoin(cohorts, eq(cohorts.id, programmeStaff.cohortId))
          .where(eq(programmeStaff.userId, userId))
          .orderBy(desc(programmeStaff.validFrom))
      : [],
    userId
      ? db
          .select({
            id: certifications.id,
            kind: certifications.kind,
            certifiedOn: certifications.certifiedOn,
            validUntil: certifications.validUntil,
            revokedAt: certifications.revokedAt,
          })
          .from(certifications)
          .where(eq(certifications.userId, userId))
          .orderBy(asc(certifications.certifiedOn))
      : [],
  ]);
  // The completions that stand (not revoked), newest first, as completionStatus reads them.
  const status = await completionStatus(db, enrolments.map((e) => e.id));
  return {
    enrolments: enrolments.map((e) => ({
      ...e,
      completions: (status.get(e.id)?.rules ?? [])
        .flatMap((r) => (r.completion ? [{ ruleId: r.ruleId, rule: r.label, completedOn: r.completion.completedOn }] : []))
        .sort((a, b) => b.completedOn.localeCompare(a.completedOn) || a.rule.localeCompare(b.rule)),
    })),
    roles,
    certifications: certs,
  };
}
