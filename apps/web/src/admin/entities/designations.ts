import { z } from "zod";
import { designations } from "@gml/db/schema";
import type { AdminEntity } from "../types";

// The professional positions an ASCEND leader holds (Principal, ZEO, ...;
// migration 0048, spec 172 AS-01): a reference list an administrator keeps. The
// list starts empty -- GML decides its rows (BQ-23). A designation DESCRIBES a
// person; it is shown, never read to decide what she may do (D.2, ADR-26;
// tests/governance/test_184_duties_decide_access.test.mjs). A position no longer
// offered is set inactive, not deleted: profiles keep pointing at it.
// Test: tests/behaviour/admin-ascend-participants.test.ts.
export const designationsEntity: AdminEntity = {
  slug: "designations",
  table: designations,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [{ key: "label" }, { key: "sequence" }, { key: "active" }, { key: "createdAt" }],
  formSchema: z.object({
    label: z.string().trim().min(2).max(80),
    // The order the pickers list them in (lowest first).
    sequence: z.coerce.number().int().min(0).max(9999).default(0),
    active: z.boolean().default(true),
  }),
  formFields: ["label", "sequence", "active"],
  describeRow: (r) => `designation:${r.label ?? r.id}`,
};
