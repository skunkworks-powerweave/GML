import { z } from "zod";
import { SCHOOL_MANAGEMENT, schools } from "@gml/db/schema";
import type { AdminEntity } from "../types";

export const schoolsEntity: AdminEntity = {
  slug: "schools",
  table: schools,
  readRoles: ["programme_admin", "super_admin"],
  displayColumns: [
    { key: "name" },
    { key: "code" },
    { key: "zoneId" },
    { key: "contactPhone" },
    { key: "headTeacherName" },
    { key: "management" },
    { key: "active" },
  ],
  formSchema: z.object({
    name: z.string().min(2).max(160),
    // NOT NULL UNIQUE varchar(16), e.g. "GPS-CHU". It was missing from this
    // form, so the grid and CSV import could not create a single school --
    // every insert failed the NOT NULL constraint. After the documented demo
    // purge that left no way to create the parent row every class, teacher and
    // learner hangs off. Test: tests/behaviour/admin-entities.test.ts.
    code: z.string().trim().min(1).max(16),
    zoneId: z.string().uuid(),
    address: z.string().max(500).optional().nullable(),
    contactPhone: z.string().max(32).optional().nullable(),
    headTeacherName: z.string().max(160).optional().nullable(),
    // Government or private; blank until recorded (spec 172 TP-07).
    management: z.enum(SCHOOL_MANAGEMENT).optional().nullable(),
    active: z.boolean().default(true),
  }),
  formFields: ["name", "code", "zoneId", "address", "contactPhone", "headTeacherName", "management", "active"],
  describeRow: (r) => `school:${r.name ?? r.id}`,
};
