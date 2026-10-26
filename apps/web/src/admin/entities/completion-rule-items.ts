import { z } from "zod";
import { eq } from "drizzle-orm";
import { assignments, completionRuleItems, completionRules, rttSessions, RTT_PROGRAMME_ID } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage, RowLookups } from "../types";
import { touches } from "../rules";

// One requirement of a completion rule (migration 0051; spec 172 AP-J): exactly
// one phase, task or session of the rule's programme. Audited inside the write
// like the rule it belongs to.
//
// An item changes only while its rule is OFF (completion-rules.ts says why):
// adding one to a rule that is on would change what people are being completed
// under, so the rule is refused as the parent on a create, a move to another
// rule, an edit and a delete.
//
// ITS PROGRAMME IS ITS RULE'S (PLAN L-10). `programmeId` is NOT NULL and the
// foreign keys to the rule, phase, task and session all pair it with their id
// (completion_rule_items_*_fk), so it is never the operator's to choose:
// fillIn sets it from the rule on every grid add, grid edit and CSV line, and
// replaces any value the row carries. The pair (rule_id, programme_id) is
// therefore the rule's own key, and completion_rule_items_rule_fk cannot fire
// from this grid; it can only fire from the other side, a rule whose programme
// is changed while it lists items (db-errors.ts says that in words). A phase,
// task or session of another programme fails its own foreign key, with
// dbError.completionItemLink.
//
// Rules that are this entity's alone: RTT keeps its phase on the teacher, not
// on each enrolment, so no phase item on an RTT rule; and a task or session
// belonging to one cohort cannot be required by a rule of another (it would
// apply to nobody).
// Test: tests/behaviour/admin-completion-rules.test.ts.

type Rule = { programmeId: string; cohortId: string | null; active: boolean };

/** A rule, read once per import (`memo`). */
async function ruleOf(db: AdminDb, id: string, memo?: RowLookups): Promise<Rule | null> {
  const key = `completion-rule:${id.toLowerCase()}`;
  if (memo?.has(key)) return memo.get(key) as Rule | null;
  const [found] = await db
    .select({ programmeId: completionRules.programmeId, cohortId: completionRules.cohortId, active: completionRules.active })
    .from(completionRules)
    .where(eq(completionRules.id, id))
    .limit(1);
  memo?.set(key, found ?? null);
  return found ?? null;
}

async function programmeFromRule(
  db: AdminDb,
  row: Record<string, unknown>,
  memo?: RowLookups,
): Promise<Record<string, unknown>> {
  const rule = typeof row.ruleId === "string" ? await ruleOf(db, row.ruleId, memo) : null;
  return rule ? { programmeId: rule.programmeId } : {};
}

/** The cohort of a task or session, which is nobody's when it names a cohort other than the rule's. */
async function cohortOf(db: AdminDb, field: "assignmentId" | "rttSessionId", id: string): Promise<string | null | undefined> {
  const [found] =
    field === "assignmentId"
      ? await db.select({ cohortId: assignments.cohortId }).from(assignments).where(eq(assignments.id, id)).limit(1)
      : await db.select({ cohortId: rttSessions.cohortId }).from(rttSessions).where(eq(rttSessions.id, id)).limit(1);
  return found ? found.cohortId : undefined;
}

/**
 * A task or session an ON rule lists keeps its cohort (the guards of assignments.ts and
 * rtt-sessions.ts, so a CSV line is judged as it is written): the completion SQL (_post/025)
 * leaves out one of another cohort than the person's, and would complete people without it.
 * Every rule that lists it is read FOR SHARE, and then whether it is on, so a rule being turned
 * on commits first and is seen, and one turned on after waits and sees the move.
 */
export async function cohortHeldByOnRule(
  db: AdminDb,
  field: "assignmentId" | "rttSessionId",
  before: Record<string, unknown>,
  next: Record<string, unknown>,
): Promise<AdminMessage | null> {
  // The same cohort however it was typed (a CSV may not use the database's case).
  if (String(next.cohortId ?? "").toLowerCase() === String(before.cohortId ?? "").toLowerCase()) return null;
  const rules = await db
    .select({ active: completionRules.active })
    .from(completionRuleItems)
    .innerJoin(completionRules, eq(completionRules.id, completionRuleItems.ruleId))
    .where(eq(completionRuleItems[field], String(before.id)))
    .for("share", { of: completionRules });
  return rules.some((r) => r.active) ? { key: "validation.completionItemRuleActive" } : null;
}

async function itemRules(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
  memo?: RowLookups,
): Promise<Record<string, AdminMessage> | null> {
  if (typeof row.ruleId !== "string") return null;
  const rule = await ruleOf(db, row.ruleId, memo);
  // The foreign key would report it, but only as "ruleId, programmeId"; a blank programme has nothing to fail on.
  if (!rule) return { ruleId: { key: "dbError.missingRef" } };
  const problems: Record<string, AdminMessage> = {};

  // Added to a rule, or moved to another: that rule is off. (An item already in a rule is judged by guardMutation.)
  if (touches(["ruleId"], row, before) && rule.active) problems.ruleId = { key: "validation.completionItemRuleActive" };

  if (rule.programmeId === RTT_PROGRAMME_ID && typeof row.phaseId === "string") {
    problems.phaseId = { key: "validation.completionItemRttPhase" };
  }

  if (rule.cohortId) {
    for (const field of ["assignmentId", "rttSessionId"] as const) {
      const id = row[field];
      if (typeof id !== "string" || !touches(["ruleId", field], row, before)) continue;
      const cohort = await cohortOf(db, field, id);
      // A task or session that is not there is the foreign key's to report.
      if (cohort && cohort !== rule.cohortId) problems[field] = { key: "validation.completionItemCohort" };
    }
  }
  return Object.keys(problems).length ? problems : null;
}

/**
 * No item is changed or removed while the rule it is in is on. The rule is read FOR SHARE, so a
 * turn-on (its row FOR UPDATE) that came first is seen, and one that comes after waits for this
 * write and counts what it leaves (completion-rules.ts).
 */
async function ruleIsOff(
  _op: "update" | "delete",
  before: Record<string, unknown>,
  _next: Record<string, unknown> | undefined,
  db: AdminDb,
): Promise<AdminMessage | null> {
  const [rule] = await db
    .select({ active: completionRules.active })
    .from(completionRules)
    .where(eq(completionRules.id, String(before.ruleId)))
    .for("share");
  return rule?.active ? { key: "validation.completionItemRuleActive" } : null;
}

export const completionRuleItemsEntity: AdminEntity = {
  slug: "completion-rule-items",
  // The prefix of its bulk_import / bulk_export audit actions (docs/audit-actions.md).
  auditName: "completion_rule_items",
  table: completionRuleItems,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  displayColumns: [{ key: "ruleId" }, { key: "phaseId" }, { key: "assignmentId" }, { key: "rttSessionId" }],
  formSchema: z
    .object({
      ruleId: z.string().uuid(),
      // Always the rule's (fillIn); a form field only because the column is NOT NULL.
      programmeId: z.string().uuid().optional().nullable(),
      phaseId: z.string().uuid().optional().nullable(),
      assignmentId: z.string().uuid().optional().nullable(),
      rttSessionId: z.string().uuid().optional().nullable(),
    })
    // Also a CHECK in the database (completion_rule_items_one_kind); here so the form says which field.
    .refine((v) => [v.phaseId, v.assignmentId, v.rttSessionId].filter(Boolean).length === 1, {
      message: "validation.completionItemOneKind",
      path: ["phaseId"],
    }),
  formFields: ["ruleId", "programmeId", "phaseId", "assignmentId", "rttSessionId"],
  fillIn: programmeFromRule,
  validate: itemRules,
  guardMutation: ruleIsOff,
  describeRow: (r) => `completion-rule-item:${r.ruleId}/${r.phaseId ?? r.assignmentId ?? r.rttSessionId}`,
};
