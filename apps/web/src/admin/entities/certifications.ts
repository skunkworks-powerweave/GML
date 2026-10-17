import { z } from "zod";
import { eq } from "drizzle-orm";
import { CERTIFICATION_KINDS, certifications, teachers } from "@gml/db/schema";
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
// (certification_teacher_matches, said in words here). Test:
// tests/behaviour/admin-certifications.test.ts.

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
