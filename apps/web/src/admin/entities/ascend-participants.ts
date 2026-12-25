import { z } from "zod";
import { eq } from "drizzle-orm";
import { ascendParticipants, districts, INSTITUTION_KINDS, schools, TRAINING_LANGUAGES, zones } from "@gml/db/schema";
import type { RoleName } from "@gml/shared/auth/roles";
import { toIstDate } from "../dates";
import { touches } from "../rules";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";

// An ASCEND leader's profile (migration 0048; spec 172 AS-01..AS-04).
// PERSONAL DATA: reading the grid is audited
// (`ascend_participants.view`, piiAudited) and an update's audit row names the
// fields that changed, never their values. A COMPLIANCE RECORD too: every grid
// and CSV write is audited inside its own transaction (auditInTransaction).
//
// A login is optional: a profile can be imported and enrolled before its person
// has an email (BQ-22). The designation and the language are descriptions, shown
// and never consulted to decide what a person may do (D.2). The designation is
// FREE TEXT, 1 to 120 characters as written (AP-H; the participant edits her own
// on /programmes/profile); `designation_id`, the old list's pointer, is cleared by
// every save (writeStamp), so a profile never keeps a listed designation and no
// text (catalog invariant designationsNotCarriedOver).
//
// WHERE SHE WORKS is one of three shapes, said in words (zod, below; the
// database holds them as ascend_participants_institution_shape): a school on
// the roster; a named institution (a DIET, an office); or none. The zone,
// district and State follow the most specific place given -- the school's, else
// the zone's, else the district's (fillIn) -- so picking a school or a zone
// fills the rest, and the composite foreign keys can never disagree.
//
// CSV import names the school, zone, district, State and login
// (admin/references.ts); its `designation` column is the text itself. A
// re-uploaded roster is reported per line by name and phone (duplicateKey).
// Test: tests/behaviour/admin-ascend-participants.test.ts.

/**
 * A phone number as the programme writes it: E.164, "+" and 8-15 digits; a bare
 * 10-digit number is an Indian mobile (the same rule as the users page,
 * admin/users/actions.ts normalisePhone, which is private to that "use server"
 * file). null = not a number. Exported so a participant import outside the grid
 * applies the same rule.
 */
export function normalisePhone(raw: string): string | null {
  const s = raw.replace(/[\s\-().]/g, "");
  if (/^\+\d{8,15}$/.test(s)) return s;
  if (/^\d{10}$/.test(s)) return `+91${s}`;
  if (/^0\d{10}$/.test(s)) return `+91${s.slice(1)}`;
  if (/^91\d{10}$/.test(s)) return `+${s}`;
  return null;
}

const year = z.coerce.number().int().min(1950).max(2100);

/**
 * A person's name as stored, by the grid, a CSV and onboarding alike: each run
 * of whitespace one space, the ends trimmed. JavaScript's \s, the characters
 * admin/references.ts nameKey and nameKeySql fold, so a name pasted from Word
 * or a spreadsheet with a no-break space (U+00A0, U+202F, U+2007) or a U+FEFF
 * is stored as it reads (spec 172 security review, onboarding#0).
 */
const personName = z.preprocess((v) => (typeof v === "string" ? v.replace(/\s+/g, " ") : v), z.string().trim().min(2).max(160));

/** The logins a participant may hold: a member (an ASCEND leader) or a teacher (a headmaster also in RTT); never an admin's. */
export const ASCEND_LOGIN_ROLES: RoleName[] = ["member", "teacher"];

/**
 * The zone, district and State of the most specific place given (a State may be
 * null: a district not yet placed); {} when none, or when it is not there.
 */
async function placeFromMostSpecific(db: AdminDb, row: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (typeof row.schoolId === "string") {
    const [found] = await db
      .select({ zoneId: schools.zoneId, districtId: zones.districtId, stateId: districts.stateId })
      .from(schools)
      .innerJoin(zones, eq(zones.id, schools.zoneId))
      .innerJoin(districts, eq(districts.id, zones.districtId))
      .where(eq(schools.id, row.schoolId))
      .limit(1);
    return found ?? {};
  }
  if (typeof row.zoneId === "string") {
    const [found] = await db
      .select({ districtId: zones.districtId, stateId: districts.stateId })
      .from(zones)
      .innerJoin(districts, eq(districts.id, zones.districtId))
      .where(eq(zones.id, row.zoneId))
      .limit(1);
    return found ?? {};
  }
  if (typeof row.districtId === "string") {
    const [found] = await db.select({ stateId: districts.stateId }).from(districts).where(eq(districts.id, row.districtId)).limit(1);
    return found ?? {};
  }
  return {};
}

/** What fillIn could not find, or found without a State, said before the database refuses it. */
async function placeIsComplete(db: AdminDb, row: Record<string, unknown>): Promise<Record<string, AdminMessage> | null> {
  if (typeof row.schoolId === "string" && typeof row.zoneId !== "string") return { schoolId: { key: "dbError.missingRef" } };
  if (typeof row.zoneId === "string" && typeof row.districtId !== "string") return { zoneId: { key: "dbError.missingRef" } };
  if (typeof row.districtId === "string" && typeof row.stateId !== "string") {
    const [district] = await db.select({ id: districts.id }).from(districts).where(eq(districts.id, row.districtId)).limit(1);
    return { districtId: { key: district ? "validation.ascendDistrictNoState" : "dbError.missingRef" } };
  }
  return null;
}

/**
 * What opens ASCEND for somebody (spec 175, D2): a login that is linked, exchanged or removed, a profile that is switched
 * on again, and the name or number of a participant who has a login. That number is the one that is called before a
 * sign-in is renewed. Switching a profile off stays with both administrators.
 */
function opensAscend(row: Record<string, unknown>, before?: Record<string, unknown>): Record<string, string> {
  const ways: Record<string, string> = {};
  if (touches(["userId"], row, before) && (row.userId || before?.userId)) ways.userId = "participant_login";
  if (before && !before.active && row.active) ways.active = "participant_active";
  if (before?.userId) for (const field of ["fullName", "phone"]) if (touches([field], row, before)) ways[field] = "participant_identity";
  return ways;
}

export const ascendParticipantsEntity: AdminEntity = {
  slug: "ascend-participants",
  // The prefix of its view / bulk_import / bulk_export audit actions (docs/audit-actions.md).
  auditName: "ascend_participants",
  table: ascendParticipants,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  piiAudited: true,
  auditInTransaction: true,
  fields: { userId: { userRoles: ASCEND_LOGIN_ROLES } },
  displayColumns: [
    { key: "fullName" },
    { key: "phone" },
    { key: "designation" },
    { key: "institutionKind" },
    { key: "schoolId" },
    { key: "institutionName" },
    { key: "zoneId" },
    { key: "districtId" },
    { key: "stateId" },
    { key: "active" },
  ],
  formSchema: z
    .object({
      // Optional: a profile can exist before her login does (BQ-22).
      userId: z.string().uuid().optional().nullable(),
      fullName: personName,
      hindiName: z.string().trim().max(160).optional().nullable(),
      phone: z
        .preprocess(
          (v) => (typeof v === "string" && v.trim() !== "" ? (normalisePhone(v) ?? v) : v),
          z.string().max(32).regex(/^\+\d{8,15}$/, "validation.phoneFormat"),
        )
        .optional()
        .nullable(),
      institutionKind: z.enum(INSTITUTION_KINDS),
      schoolId: z.string().uuid().optional().nullable(),
      institutionName: z.string().trim().max(160).optional().nullable(),
      // Filled from the most specific place given (fillIn); the more specific one wins.
      zoneId: z.string().uuid().optional().nullable(),
      districtId: z.string().uuid().optional().nullable(),
      stateId: z.string().uuid().optional().nullable(),
      // Also a CHECK (ascend_participants_designation_check); the text is trimmed by the form and the CSV.
      designation: z.string().trim().min(1).max(120).optional().nullable(),
      designationDetail: z.string().trim().max(120).optional().nullable(),
      roleJoinedYear: year.optional().nullable(),
      expectedRetirementYear: year.optional().nullable(),
      leadershipYears: z.coerce.number().int().min(0).max(60).optional().nullable(),
      preferredTrainingLanguage: z.enum(TRAINING_LANGUAGES).optional().nullable(),
      active: z.boolean().default(true),
    })
    // Also CHECKs in the database (ascend_participants_institution_shape, _years_check); here so the form says which field.
    .superRefine((v, ctx) => {
      const problem = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
      if (v.institutionKind === "school" && !v.schoolId) problem("schoolId", "validation.ascendNeedsSchool");
      if (v.institutionKind !== "school" && v.schoolId) problem("schoolId", "validation.ascendNoSchool");
      if (v.institutionKind === "institution" && !v.institutionName) problem("institutionName", "validation.ascendNeedsInstitutionName");
      if (v.institutionKind !== "institution" && v.institutionName) problem("institutionName", "validation.ascendNoInstitutionName");
      // The current year in the programme's timezone, not the server's.
      if (v.roleJoinedYear != null && v.roleJoinedYear > Number(toIstDate(new Date()).slice(0, 4))) {
        problem("roleJoinedYear", "validation.ascendJoinedInFuture");
      }
      if (v.roleJoinedYear != null && v.expectedRetirementYear != null && v.expectedRetirementYear < v.roleJoinedYear) {
        problem("expectedRetirementYear", "validation.ascendRetirementBeforeJoined");
      }
    }),
  formFields: [
    "fullName",
    "hindiName",
    "phone",
    "userId",
    "institutionKind",
    "schoolId",
    "institutionName",
    "zoneId",
    "districtId",
    "stateId",
    "designation",
    "designationDetail",
    "roleJoinedYear",
    "expectedRetirementYear",
    "leadershipYears",
    "preferredTrainingLanguage",
    "active",
  ],
  // Every save also drops the old list's pointer (AP-H, PLAN L-1).
  writeStamp: ({ op }) => (op === "update" ? { updatedAt: new Date(), designationId: null } : {}),
  fillIn: placeFromMostSpecific,
  validate: placeIsComplete,
  superAdminOnly: opensAscend,
  // A roster re-uploaded after a partial import (csv.ts); the phone tells two leaders of one name apart.
  duplicateKey: ["fullName", "phone"],
  // Her page: profile, login (linked there too), enrolments, consent (AS-06).
  rowLinks: [{ key: "open", href: (r) => `/admin/programmes/participants/${String(r.id)}` }],
  describeRow: (r) => `ascend-participant:${r.fullName ?? r.id}`,
};
