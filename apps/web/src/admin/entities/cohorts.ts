import { z } from "zod";
import { cohorts, COHORT_STATUSES } from "@gml/db/schema";
import type { AdminEntity } from "../types";

// A cohort is an intake or version of one programme ("ASCEND 0.1"; RTT has one,
// RTT-ALL, until GML defines intakes). Enrolments name a cohort of the
// enrolment's own programme (programme-enrolments).
export const cohortsEntity: AdminEntity = {
  slug: "cohorts",
  table: cohorts,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [
    { key: "programmeId" },
    { key: "code" },
    { key: "label" },
    { key: "startsOn" },
    { key: "endsOn" },
    { key: "status" },
  ],
  formSchema: z
    .object({
      programmeId: z.string().uuid(),
      code: z.string().trim().min(1).max(24),
      label: z.string().trim().min(1).max(80),
      // DATE columns: ISO only (admin/dates.ts).
      startsOn: z.string().trim().date("validation.isoDate").optional().nullable(),
      endsOn: z.string().trim().date("validation.isoDate").optional().nullable(),
      status: z.enum(COHORT_STATUSES).default("running"),
    })
    // Also a CHECK in the database (cohorts_dates_check); here so the form says which field.
    .refine((v) => !v.startsOn || !v.endsOn || v.endsOn >= v.startsOn, {
      message: "validation.cohortEndsBeforeStart",
      path: ["endsOn"],
    }),
  formFields: ["programmeId", "code", "label", "startsOn", "endsOn", "status"],
  writeStamp: ({ op }) => (op === "update" ? { updatedAt: new Date() } : {}),
  describeRow: (r) => `cohort:${r.code ?? r.id}`,
};
