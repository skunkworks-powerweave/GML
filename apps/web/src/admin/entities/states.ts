import { z } from "zod";
import { states } from "@gml/db/schema";
import type { AdminEntity } from "../types";

// States and Union Territories (migration 0048; spec 172 AS-01): where an ASCEND
// leader works can be beyond Ladakh. Ladakh is the one row the migration adds;
// districts name their State (districts.stateId) and a leader's profile keeps
// its district inside its State (composite foreign key). Name and code are both
// unique: a duplicate is reported on its field (admin/db-errors.ts).
// Test: tests/behaviour/admin-ascend-participants.test.ts.
export const statesEntity: AdminEntity = {
  slug: "states",
  table: states,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [{ key: "name" }, { key: "code" }, { key: "createdAt" }],
  formSchema: z.object({
    name: z.string().trim().min(2).max(80),
    code: z.string().trim().min(1).max(8),
  }),
  formFields: ["name", "code"],
  describeRow: (r) => `state:${r.name ?? r.id}`,
};
