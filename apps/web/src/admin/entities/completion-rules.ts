import { z } from "zod";
import { and, count, eq, isNull, ne, or, sql } from "drizzle-orm";
import { assignments, cohorts, completionRuleItems, completionRules, programmes, rttSessions, RTT_PROGRAMME_ID } from "@gml/db/schema";
import type { AdminDb, AdminEntity, AdminMessage } from "../types";
import { touches } from "../rules";

// What completing a programme means (migration 0051; spec 172 AP-J): the
// minimum attendance and the listed requirements (completion-rule-items), for
// a programme or one of its cohorts. A rule is OFF until an administrator turns
// it on; turning it on completes, at that commit, everyone who already meets it
// (_post/025), so a cohort page first shows who it would complete.
//
// A COMPLIANCE RECORD like the enrolments it completes: every grid and CSV
// write is audited inside its own transaction (auditInTransaction), and
// createdByUserId is the server's to set (writeStamp).
//
// Rules the database also holds, said in words first: the cohort is the rule's
// programme's (completion_rules_cohort_fk), and RTT's rules never close the
// enrolment (completion_rules_rtt_cycle_check: RTT is continuing development).
// Rules that are this entity's alone:
//   - a rule for one cohort lists no task or session of another: an item is
//     judged against its rule's cohort when it is added (completion-rule-items.ts),
//     and the rule's cohort against the items it lists when the cohort changes
//     and when the rule is turned on (a task may have been given a cohort
//     since), because the completion SQL leaves such an item out and would
//     complete people without it;
//   - to turn a rule on it lists a requirement, a session needs an attendance
//     above 0 (the percentage is the one test a session is held to), and an
//     attendance above 0 needs a session that is not cancelled (_post/025
//     counts it over those only, so with none the rule is never met);
//   - no other ON rule that closes enrolments overlaps it (the same programme,
//     and either's cohort is empty or both name the same one), because two
//     would each complete the same enrolment. The guard judges it, since it
//     runs inside the write's transaction on every path (the grid's edit, and
//     each CSV line as it is written, after the lines before it), under a lock
//     for its programme held to the commit: of two turned on at once the
//     second waits and sees the first. The guard judges the rules above again
//     there too when a rule is turned on, for what the rule lists may have
//     changed since a CSV was first read;
//   - while a rule is ON only its On switch and its name change, and it is not
//     deleted: its requirements are what people were completed under, so
//     changing them is done with the rule off (a task or session it lists also
//     keeps its cohort: assignments.ts, rtt-sessions.ts). A rule with
//     completion records is also kept by the database (enrolment_completions_rule_fk).
// Test: tests/behaviour/admin-completion-rules.test.ts.

/** The same id however it was typed: the form posts what the database gave it, a CSV may not. */
const sameId = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || String(a).toLowerCase() === String(b).toLowerCase();

async function ruleRules(
  db: AdminDb,
  row: Record<string, unknown>,
  before?: Record<string, unknown>,
): Promise<Record<string, AdminMessage> | null> {
  const { programmeId, cohortId, closesEnrolment, minAttendancePct } = row;
  const problems: Record<string, AdminMessage> = {};

  if (typeof programmeId === "string" && typeof cohortId === "string" && touches(["programmeId", "cohortId"], row, before)) {
    const [cohort] = await db
      .select({ programmeId: cohorts.programmeId, programme: programmes.code })
      .from(cohorts)
      .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
      .where(eq(cohorts.id, cohortId))
      .limit(1);
    // A cohort that is not there is the foreign key's to report.
    if (cohort && cohort.programmeId !== programmeId) {
      problems.cohortId = { key: "validation.cohortOfOtherProgramme", values: { cohortProgramme: cohort.programme } };
    }
  }

  const turnedOn = row.active === true && !before?.active;
  if (before && typeof cohortId === "string" && (turnedOn || touches(["cohortId"], row, before))) {
    // NULL is every cohort's, so a task or session for every cohort never matches.
    const [stranded] = await db
      .select({ id: completionRuleItems.id })
      .from(completionRuleItems)
      .leftJoin(assignments, eq(assignments.id, completionRuleItems.assignmentId))
      .leftJoin(rttSessions, eq(rttSessions.id, completionRuleItems.rttSessionId))
      .where(and(eq(completionRuleItems.ruleId, String(before.id)), or(ne(assignments.cohortId, cohortId), ne(rttSessions.cohortId, cohortId))))
      .limit(1);
    if (stranded) problems.cohortId ??= { key: "validation.completionItemCohort" };
  }

  if (typeof programmeId === "string" && programmeId.toLowerCase() === RTT_PROGRAMME_ID && closesEnrolment === true) {
    problems.closesEnrolment = { key: "dbError.completionRttCycle" };
  }

  // Turning it on (a new rule has no requirement to list, so it is never created on).
  if (turnedOn) {
    const [items] = before
      ? await db
          .select({
            total: count(),
            sessions: count(completionRuleItems.rttSessionId),
            // The ones _post/025 counts: a cancelled session is none to attend.
            live: sql<number>`count(*) FILTER (WHERE ${rttSessions.status} <> 'cancelled')`.mapWith(Number),
          })
          .from(completionRuleItems)
          .leftJoin(rttSessions, eq(rttSessions.id, completionRuleItems.rttSessionId))
          .where(eq(completionRuleItems.ruleId, String(before.id)))
      : [{ total: 0, sessions: 0, live: 0 }];
    if (!items || items.total === 0) problems.active = { key: "validation.completionRuleNoItems" };
    else if (items.sessions > 0 && Number(minAttendancePct) === 0) {
      problems.minAttendancePct = { key: "validation.completionRuleSessionsNeedAttendance" };
    } else if (items.live === 0 && Number(minAttendancePct) > 0) {
      problems.minAttendancePct = { key: "validation.completionRuleNoSessions" };
    }
  }
  return Object.keys(problems).length ? problems : null;
}

/**
 * An ON rule is neither deleted nor changed but for its On switch and its name;
 * one turned on meets the rules for turning it on (ruleRules) and, if it closes
 * enrolments, overlaps no other ON one. Judged here, inside the write's
 * transaction with the rule's row locked, and not only as a field rule
 * (validate): a CSV judges its lines before its transaction opens, and judges
 * them again when written only if the row itself has changed since. So two
 * lines of one file each found the other off and both went on, and a line
 * turned a rule on whose task another admin had moved to another cohort since
 * the file was read.
 */
async function lockWhileOn(
  op: "update" | "delete",
  before: Record<string, unknown>,
  next: Record<string, unknown> | undefined,
  db: AdminDb,
): Promise<AdminMessage | null> {
  if (before.active) {
    const changes = op === "delete" || ["programmeId", "cohortId", "closesEnrolment", "minAttendancePct"].some((f) => !sameId(before[f], next?.[f]));
    return changes ? { key: "validation.completionRuleLocked" } : null;
  }
  if (next?.active !== true) return null;
  // What it lists as this write sees it: a requirement changed or removed, and a task or session moved,
  // read this row FOR SHARE first (completion-rule-items.ts), so each commits before this or waits for it.
  const problems = await ruleRules(db, next, before);
  if (problems) return Object.values(problems)[0]!;
  const { programmeId, cohortId } = next;
  if (next.closesEnrolment !== true || typeof programmeId !== "string") return null;
  // Held to the commit of the write's transaction (a CSV line's, through its savepoint, to the file's).
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`completion_rule_on:${programmeId.toLowerCase()}`}))`);
  const [other] = await db
    .select({ label: completionRules.label })
    .from(completionRules)
    .where(
      and(
        eq(completionRules.programmeId, programmeId),
        eq(completionRules.active, true),
        eq(completionRules.closesEnrolment, true),
        ne(completionRules.id, String(before.id)),
        typeof cohortId === "string" ? or(isNull(completionRules.cohortId), eq(completionRules.cohortId, cohortId)) : undefined,
      ),
    )
    .limit(1);
  return other ? { key: "validation.completionRuleOverlap", values: { rule: other.label } } : null;
}

export const completionRulesEntity: AdminEntity = {
  slug: "completion-rules",
  // The prefix of its bulk_import / bulk_export audit actions (docs/audit-actions.md).
  auditName: "completion_rules",
  table: completionRules,
  readRoles: ["programme_admin", "super_admin"],
  mutateRoles: ["programme_admin", "super_admin"],
  auditInTransaction: true,
  displayColumns: [
    { key: "programmeId" },
    { key: "cohortId" },
    { key: "label" },
    { key: "closesEnrolment" },
    { key: "minAttendancePct" },
    { key: "active" },
  ],
  formSchema: z.object({
    programmeId: z.string().uuid(),
    // Blank: every cohort of the programme.
    cohortId: z.string().uuid().optional().nullable(),
    label: z.string().trim().min(1).max(80),
    // No default: the operator chooses, since a cycle (RTT) and a closing rule are different promises.
    closesEnrolment: z.boolean(),
    // Also a CHECK in the database (completion_rules_pct_check).
    minAttendancePct: z.coerce.number().int().min(0).max(100).default(80),
    active: z.boolean().default(false),
  }),
  formFields: ["programmeId", "cohortId", "label", "closesEnrolment", "minAttendancePct", "active"],
  writeStamp: ({ userId, op }) => (op === "create" ? { createdByUserId: userId } : { updatedAt: new Date() }),
  validate: ruleRules,
  guardMutation: lockWhileOn,
  describeRow: (r) => `completion-rule:${r.label ?? r.id}`,
};
