import { z } from "zod";
import { eq } from "drizzle-orm";
import { CERTIFICATION_KINDS, certifications, districts, schools, states, teachers, zones } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";
import { touches } from "../rules";

// A person's certification, e.g. "indigenous trainer" (migration 0047; spec 172
// RT-15, BD-4): recorded, and required before the programme role it unlocks. A
// COMPLIANCE RECORD: every grid write is audited inside its own transaction
// (auditInTransaction), and who certified her is the server's to set
// (writeStamp), never typed.
//
// What the grid does not do, on purpose:
//   - no CSV import (noImport): a certification is awarded on evidence, one at
//     a time;
//   - no delete (guardMutation): it is evidence. It is ended by REVOKING it
//     (the row's Revoke link, /admin/certifications/[id]/revoke), which needs a
//     reason, audits `certification.revoked` and, in the database, ends the
//     programme roles resting on it and removes their future session duties
//     (_post/019 certification_follow_up). So the revoke columns are not form
//     fields, and a revoked certification is no longer edited.
//
// An indigenous-trainer certification is earned as a teacher: it names that
// teacher record, which must be the one linked to the certified login
// (certification_teacher_matches, said in words here).
//
// Who may be certified is a WARNING, never a refusal (AP-F): the programme is
// for active government-school teachers in Ladakh, and a certification for
// anyone else is saved with a notice under the form (`notices`), because the
// school type and place are filled in by admins over time and the decision is
// theirs. Test: tests/behaviour/admin-certifications.test.ts.

const isoDate = z.string().trim().date("validation.isoDate");

async function teacherIsTheLogins(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  const { kind, teacherId, userId } = row;
  if (!touches(["kind", "teacherId", "userId"], row, before)) return null;
  if (kind === "indigenous_trainer" && !teacherId) return { teacherId: { key: "validation.certificationNeedsTeacher" } };
  if (typeof teacherId !== "string" || typeof userId !== "string") return null;
  const [teacher] = await db.select({ userId: teachers.userId }).from(teachers).where(eq(teachers.id, teacherId)).limit(1);
  // A teacher that is not there is the foreign key's to report.
  return !teacher || teacher.userId === userId ? null : { teacherId: { key: "validation.certificationTeacherNotLogin" } };
}

/** AP-F: the teacher is not recorded as an active government-school teacher in Ladakh (school type, place or status). */
async function eligibilityNotice(db: AdminDb, row: Record<string, unknown>): Promise<AdminMessage[]> {
  if (row.kind !== "indigenous_trainer" || typeof row.teacherId !== "string") return [];
  const [teacher] = await db
    .select({ name: teachers.fullName, active: teachers.active, management: schools.management, state: states.code })
    .from(teachers)
    .innerJoin(schools, eq(schools.id, teachers.schoolId))
    .innerJoin(zones, eq(zones.id, schools.zoneId))
    .innerJoin(districts, eq(districts.id, zones.districtId))
    .leftJoin(states, eq(states.id, districts.stateId))
    .where(eq(teachers.id, row.teacherId))
    .limit(1);
  const eligible = teacher?.active && teacher.management === "government" && teacher.state === "LA";
  return !teacher || eligible ? [] : [{ key: "notice.certificationEligibility", values: { teacher: teacher.name } }];
}

function evidenceStays(op: "update" | "delete", before: Record<string, unknown>): AdminMessage | null {
  if (op === "delete") return { key: "guard.certificationUndeletable" };
  return before.revokedAt ? { key: "guard.certificationRevoked" } : null;
}

export const certificationsEntity: AdminEntity = {
  slug: "certifications",
  table: certifications,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  noImport: true,
  displayColumns: [
    { key: "userId" },
    { key: "teacherId" },
    { key: "kind" },
    { key: "certifiedOn" },
    { key: "validUntil" },
    { key: "certificateNumber" },
    { key: "certifiedByUserId" },
    { key: "revokedAt" },
    { key: "revokeReason" },
  ],
  formSchema: z
    .object({
      // The login that holds the certification, and (for an indigenous trainer) the teacher record she earned it as.
      userId: z.string().uuid(),
      teacherId: z.string().uuid().optional().nullable(),
      kind: z.enum(CERTIFICATION_KINDS).default("indigenous_trainer"),
      // DATE columns: ISO only (admin/dates.ts).
      certifiedOn: isoDate,
      validUntil: isoDate.optional().nullable(),
      certificateNumber: z.string().trim().max(64).optional().nullable(),
      notes: z.string().trim().max(240).optional().nullable(),
    })
    // Also a CHECK in the database (certifications_dates_check); here so the form says which field.
    .refine((v) => !v.validUntil || v.validUntil >= v.certifiedOn, {
      message: "validation.certificationEndsBeforeStart",
      path: ["validUntil"],
    }),
  formFields: ["userId", "teacherId", "kind", "certifiedOn", "validUntil", "certificateNumber", "notes"],
  writeStamp: ({ userId, op }) => (op === "create" ? { certifiedByUserId: userId } : { updatedAt: new Date() }),
  validate: teacherIsTheLogins,
  notices: eligibilityNotice,
  guardMutation: evidenceStays,
  rowLinks: [
    {
      key: "revoke",
      href: (r) => `/admin/certifications/${String(r.id)}/revoke`,
      show: (r) => !r.revokedAt,
    },
  ],
  describeRow: (r) => `certification:${r.userId}/${r.kind}`,
};
