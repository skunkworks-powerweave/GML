import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { cohorts, programmeEnrolments, programmes, PROGRAMME_WORKFLOWS, RTT_PROGRAMME_ID } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";

// Programmes (migration 0045): RTT and, later, ASCEND. Every cohort, enrolment
// and phase hangs off one. `workflow` says how the programme runs: "rtt" is the
// content-led RTT workflow, "tracking" attendance, assignments and progress only.
//
// THE RTT ROW IS BUILT IN. Its id is fixed in the migration and phases.programme_id
// defaults to it, so every existing phase, term and teacher record depends on it:
// it cannot be deleted, and its code and workflow cannot be changed. Its name
// and Active flag can.
//
// A programme that has enrolments keeps its workflow too: they were enrolled
// and are tracked and reported under the one it has.
async function programmeFixed(
  op: "update" | "delete",
  before: Record<string, unknown>,
  next: Record<string, unknown> | undefined,
  db: AdminDb,
): Promise<AdminMessage | null> {
  if (before.id === RTT_PROGRAMME_ID) {
    if (op === "delete") return { key: "guard.programmeRttUndeletable" };
    return next && (next.code !== before.code || next.workflow !== before.workflow)
      ? { key: "guard.programmeRttFixed" }
      : null;
  }
  if (op !== "update" || !next || next.workflow === before.workflow) return null;
  // An enrolment's only key into this programme is its cohort (programme_enrolments_cohort_fk): hold the cohorts,
  // so an enrolment being added waits for this change, or is committed and counted below.
  await db.select({ id: cohorts.id }).from(cohorts).where(eq(cohorts.programmeId, String(before.id))).for("update");
  const [found] = await db
    .select({ n: count() })
    .from(programmeEnrolments)
    .where(eq(programmeEnrolments.programmeId, String(before.id)));
  return found && found.n > 0 ? { key: "guard.programmeWorkflowInUse", values: { count: found.n } } : null;
}

export const programmesEntity: AdminEntity = {
  slug: "programmes",
  table: programmes,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  displayColumns: [{ key: "code" }, { key: "name" }, { key: "workflow" }, { key: "active" }],
  formSchema: z.object({
    code: z.string().trim().min(1).max(24),
    name: z.string().trim().min(1).max(120),
    workflow: z.enum(PROGRAMME_WORKFLOWS),
    active: z.boolean().default(true),
  }),
  formFields: ["code", "name", "workflow", "active"],
  writeStamp: ({ op }) => (op === "update" ? { updatedAt: new Date() } : {}),
  guardMutation: programmeFixed,
  describeRow: (r) => `programme:${r.code ?? r.id}`,
};
