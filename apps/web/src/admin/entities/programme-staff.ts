import { z } from "zod";
import { eq } from "drizzle-orm";
import { certifications, cohorts, programmes, programmeStaff, STAFF_ENGAGEMENTS, STAFF_ROLES_IN_PROGRAMME } from "@gml/db/schema";
import { toIstDate } from "../dates";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";
import { touches } from "../rules";

// Who serves in which programme role, over which dates (migration 0047; spec
// 172 RT-16): trainer, assistant trainer, indigenous trainer, training observer
// or support, in a programme or one cohort of it. A COMPLIANCE RECORD: every
// grid and CSV write is audited inside its own transaction
// (auditInTransaction), and who assigned the role is the server's to set
// (writeStamp).
//
// Only the ROLE decides what a person may do (lib/training/access.ts reads it
// per request): "volunteer" is an engagement, shown and never consulted.
//
// An indigenous trainer needs a certification of the same person that is live
// on the role's start date (BD-4): said in words here, held by the database for
// every writer (programme_staff_certified, programme_staff_certification_fk).
//
// REVOKING a role is not a field edit and is not done here: the revoke columns
// are not form fields, and a revoked role is not edited. The two ways a role
// ends today are the date it ends (Valid to, which removes its future session
// duties in the database) and revoking the certification it rests on
// (/admin/certifications/[id]/revoke). A revoke page for a single role, with a
// reason, is a follow-up. Test: tests/behaviour/admin-programme-staff.test.ts.

const isoDate = z.string().trim().date("validation.isoDate");

async function staffRules(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  const { programmeId, cohortId, staffRole, certificationId, userId } = row;
  const problems: Record<string, AdminMessage> = {};

  if (typeof programmeId === "string" && typeof cohortId === "string" && touches(["programmeId", "cohortId"], row, before)) {
    const [cohort] = await db
      .select({ programmeId: cohorts.programmeId, programme: programmes.code })
      .from(cohorts)
      .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
      .where(eq(cohorts.id, cohortId))
      .limit(1);
    // A cohort that is not there is the foreign key's to report.
    if (cohort && cohort.programmeId !== programmeId.toLowerCase()) {
      problems.cohortId = { key: "validation.cohortOfOtherProgramme", values: { cohortProgramme: cohort.programme } };
    }
  }

  if (touches(["staffRole", "certificationId", "userId", "validFrom"], row, before)) {
    if (staffRole === "indigenous_trainer" && typeof certificationId !== "string") {
      problems.certificationId = { key: "validation.staffNeedsCertification" };
    } else if (typeof certificationId === "string" && typeof userId === "string") {
      const [cert] = await db
        .select({
          userId: certifications.userId,
          kind: certifications.kind,
          certifiedOn: certifications.certifiedOn,
          validUntil: certifications.validUntil,
          revokedAt: certifications.revokedAt,
        })
        .from(certifications)
        .where(eq(certifications.id, certificationId))
        .limit(1);
      // A certification that is not there is the foreign key's to report.
      if (cert && cert.userId !== userId.toLowerCase()) {
        problems.certificationId = { key: "validation.staffCertificationNotPersons" };
      } else if (cert && staffRole === "indigenous_trainer") {
        // The role starts on valid_from, or today (IST) when it is left blank: the column's default.
        const from = typeof row.validFrom === "string" ? row.validFrom : typeof before?.validFrom === "string" ? before.validFrom : toIstDate(new Date());
        const live = cert.kind === "indigenous_trainer" && !cert.revokedAt && cert.certifiedOn <= from && (!cert.validUntil || cert.validUntil >= from);
        if (!live) problems.certificationId = { key: "validation.staffCertificationNotLive" };
      }
    }
  }

  return Object.keys(problems).length ? problems : null;
}

/** A revoked role is history: it is not edited (the database ended it and its duties). */
function revokedStays(op: "update" | "delete", before: Record<string, unknown>): AdminMessage | null {
  return op === "update" && before.revokedAt ? { key: "guard.staffRoleRevoked" } : null;
}

export const programmeStaffEntity: AdminEntity = {
  slug: "programme-staff",
  // The prefix of its bulk_import / bulk_export audit actions (docs/audit-actions.md).
  auditName: "programme_staff",
  table: programmeStaff,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  displayColumns: [
    { key: "userId" },
    { key: "programmeId" },
    { key: "cohortId" },
    { key: "staffRole" },
    { key: "engagement" },
    { key: "certificationId" },
    { key: "validFrom" },
    { key: "validTo" },
    { key: "revokedAt" },
    { key: "revokeReason" },
  ],
  formSchema: z
    .object({
      userId: z.string().uuid(),
      programmeId: z.string().uuid(),
      // Empty: every cohort of the programme.
      cohortId: z.string().uuid().optional().nullable(),
      staffRole: z.enum(STAFF_ROLES_IN_PROGRAMME),
      engagement: z.enum(STAFF_ENGAGEMENTS).default("staff"),
      certificationId: z.string().uuid().optional().nullable(),
      // DATE columns: ISO only (admin/dates.ts). Blank start on a new row: today (IST), the column's default.
      validFrom: isoDate.optional(),
      validTo: isoDate.optional().nullable(),
    })
    // Also a CHECK in the database (programme_staff_dates_check); here so the form says which field.
    .refine((v) => !v.validFrom || !v.validTo || v.validTo >= v.validFrom, {
      message: "validation.staffEndsBeforeStart",
      path: ["validTo"],
    }),
  formFields: ["userId", "programmeId", "cohortId", "staffRole", "engagement", "certificationId", "validFrom", "validTo"],
  writeStamp: ({ userId, op }) => (op === "create" ? { assignedByUserId: userId } : { updatedAt: new Date() }),
  validate: staffRules,
  guardMutation: revokedStays,
  // A hand-made roster re-uploaded after a partial import (csv.ts): nothing in the table is unique.
  duplicateKey: ["userId", "programmeId", "staffRole", "validFrom"],
  // End a role now, with a reason (its own page; the grid never edits the revoke fields).
  rowLinks: [{ key: "revoke", href: (r) => `/admin/programme-staff/${String(r.id)}/revoke`, show: (r) => !r.revokedAt }],
  describeRow: (r) => `programme-staff:${r.userId}/${r.programmeId}/${r.staffRole}`,
};
