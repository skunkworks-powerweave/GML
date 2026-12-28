// Completing a programme (spec 172, R7: AR-01; AP-J; ADR-15).
//
// What "met" means is the database's: _post/025's completion_rule_status, for
// every rule (a programme's, or one of its cohorts') that applies to an
// enrolment, and its triggers complete an enrolment automatically when an
// active rule is met. Nothing here decides that; completionStatus reads it for
// the cohort page and its CSV, so the two always agree with what the database
// recorded. A learner never completes herself: only her evidence (marks,
// reviewed attempts, phases an administrator records) or an administrator does.
//
// An administrator's override, for either outcome, needs a reason
// (recordCompletion): completed writes an 'admin' completion row beside the
// status change, under the closing rule that applies (or none); not completed
// changes the status only. A cycle completion (a rule that never closes the
// enrolment: RTT) is recorded beside the open enrolment. revokeCompletion
// takes a completion back with a reason and reopens the enrolment it closed;
// after that the revoked record's own rule never records her again
// automatically, but another active rule she meets can, at the reopen's commit
// (a record under no rule has no rule of its own). recheckCompletion runs
// the sweep over a cohort (what no write announces: a session's time passing).
//
// Every writer of enrolment_completions here locks the enrolment row first
// (L-14): the automatic writer never waits for it (SKIP LOCKED), so it never
// records beside one of these, and none of these waits on its record.
//
// INDICATORS are the old warnings beside the buttons, which never block: sessions
// missed, phases not completed, tasks flagged required not done, a consent form
// not verified. They are stored with the audit row as they stood.
//
// db is a parameter so the behaviour suite runs this directly.

import { and, eq, isNull, inArray, or, sql } from "drizzle-orm";
import {
  ASCEND_PROGRAMME_ID,
  ascendParticipants,
  assignmentSubmissions,
  assignments,
  completionRules,
  enrolmentCompletions,
  programmeEnrolments,
  RTT_PROGRAMME_ID,
  teachers,
} from "@gml/db/schema";
import { ADMIN_ROLES, hasAnyRole } from "@gml/shared/auth/roles";
import { onlySuperAdmin } from "../ascend/super-admin-only";
import { recordAuditTx } from "../audit";
import type { Actor, Db } from "../visibility";
import type { EnrolmentProgress } from "./progress";

export type RequiredTasks = { required: number; done: number };

/**
 * Per enrolment: the tasks marked required for completion that apply to it
 * (its programme's, for all cohorts or its own), and how many it has done --
 * an approved attempt, or a submitted one where the task needs no review.
 */
export async function requiredTasks(db: Db, enrolmentIds: string[]): Promise<Map<string, RequiredTasks>> {
  const out = new Map<string, RequiredTasks>();
  if (!enrolmentIds.length) return out;
  const rows = await db
    .select({
      enrolmentId: programmeEnrolments.id,
      required: sql<number>`count(DISTINCT ${assignments.id})::int`,
      done: sql<number>`count(DISTINCT ${assignments.id}) FILTER (WHERE EXISTS (
        SELECT 1 FROM ${assignmentSubmissions} s
         WHERE s.assignment_id = ${assignments.id} AND s.enrolment_id = ${programmeEnrolments.id}
           AND (s.status = 'approved' OR (s.status = 'submitted' AND NOT ${assignments.requiresReview}))))::int`,
    })
    .from(programmeEnrolments)
    .leftJoin(
      assignments,
      and(
        eq(assignments.programmeId, programmeEnrolments.programmeId),
        eq(assignments.requiredForCompletion, true),
        eq(assignments.active, true),
        or(isNull(assignments.cohortId), eq(assignments.cohortId, programmeEnrolments.cohortId)),
      ),
    )
    .where(inArray(programmeEnrolments.id, enrolmentIds))
    .groupBy(programmeEnrolments.id);
  for (const r of rows) out.set(r.enrolmentId, { required: r.required, done: r.done });
  return out;
}

export type Indicator =
  | { key: "missed"; count: number }
  | { key: "phasesOpen"; count: number }
  | { key: "tasksOpen"; count: number }
  | { key: "consent"; state: string };

/** The warnings to read before recording completion; empty when nothing stands out. */
export function completionIndicators(p: EnrolmentProgress, tasks: RequiredTasks | undefined): Indicator[] {
  const out: Indicator[] = [];
  const missed = p.absent + p.unmarked;
  if (missed > 0) out.push({ key: "missed", count: missed });
  const phasesOpen = p.phases.filter((ph) => ph.status !== "completed" && ph.status !== "exempt").length;
  if (phasesOpen > 0) out.push({ key: "phasesOpen", count: phasesOpen });
  if (tasks && tasks.done < tasks.required) out.push({ key: "tasksOpen", count: tasks.required - tasks.done });
  // RTT has no consent forms; a tracking programme's participant should have a verified one.
  if (p.programmeId !== RTT_PROGRAMME_ID && p.consent.state !== "verified") out.push({ key: "consent", state: p.consent.state });
  return out;
}

/** A live completion record. */
export type CompletionRecord = { id: string; method: "auto" | "admin"; completedOn: string; reason: string | null; lapsedAt: Date | null; closedEnrolment: boolean };

/** One rule that applies to an enrolment, its figures as completion_rule_status counts them, and its live record. */
export type RuleStatus = {
  ruleId: string;
  label: string;
  active: boolean;
  closesEnrolment: boolean;
  minAttendancePct: number;
  /** Required sessions that apply to her: listed, of her cohort or none, not cancelled. */
  sessions: { required: number; held: number; attended: number };
  phases: { required: number; done: number; missing: string[] };
  tasks: { required: number; done: number; missing: string[] };
  met: boolean;
  completion: CompletionRecord | null;
  /** A completion under this rule was revoked: it is never recorded automatically again. */
  revokedBefore: boolean;
  /** Her login is an administrator's: another administrator completes her, never the rule. */
  ownAdmin: boolean;
};

/**
 * Each enrolment's rules -- closing ones first, and of those the one holding
 * her live completion, else an active one, else a cohort's, as recordCompletion
 * chooses -- and a live administrator's completion under no rule.
 */
export type EnrolmentCompletion = { rules: RuleStatus[]; noRule: CompletionRecord | null };

const uuids = (ids: string[]) => sql`ARRAY[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[]`;

const record = (r: Record<string, unknown>): CompletionRecord | null =>
  r.completion_id
    ? {
        id: r.completion_id as string,
        method: r.method as "auto" | "admin",
        completedOn: r.completed_on as string,
        reason: (r.reason as string | null) ?? null,
        lapsedAt: r.lapsed_at ? new Date(r.lapsed_at as string) : null,
        closedEnrolment: r.closed_enrolment as boolean,
      }
    : null;

/** What every rule that applies to these enrolments says of each, at `now`. */
export async function completionStatus(db: Db, enrolmentIds: string[], now = new Date()): Promise<Map<string, EnrolmentCompletion>> {
  const out = new Map<string, EnrolmentCompletion>();
  if (!enrolmentIds.length) return out;
  for (const id of enrolmentIds) out.set(id, { rules: [], noRule: null });
  const { rows } = await db.execute(
    sql`SELECT s.*, cr.label, cr.active, cr.closes_enrolment, cr.min_attendance_pct,
          (SELECT coalesce(array_agg(p.label ORDER BY p.sequence), '{}') FROM phases p WHERE p.id = ANY (s.missing_phase_ids)) AS missing_phases,
          (SELECT coalesce(array_agg(a.title ORDER BY a.title), '{}') FROM assignments a WHERE a.id = ANY (s.missing_assignment_ids)) AS missing_tasks,
          live.id AS completion_id, live.method, live.completed_on::text AS completed_on, live.reason, live.lapsed_at, live.closed_enrolment,
          EXISTS (SELECT 1 FROM enrolment_completions x WHERE x.enrolment_id = s.enrolment_id AND x.rule_id = s.rule_id AND x.revoked_at IS NOT NULL) AS revoked_before,
          EXISTS (SELECT 1 FROM users u WHERE u.id = coalesce(ap.user_id, t.user_id) AND u.role IN ('programme_admin', 'super_admin')) AS own_admin
        FROM public.completion_rule_status(${uuids(enrolmentIds)}, ${now}::timestamptz) s
        JOIN completion_rules cr ON cr.id = s.rule_id
        JOIN programme_enrolments e ON e.id = s.enrolment_id
        LEFT JOIN ascend_participants ap ON ap.id = e.ascend_participant_id
        LEFT JOIN teachers t ON t.id = e.teacher_id
        LEFT JOIN enrolment_completions live ON live.enrolment_id = s.enrolment_id AND live.rule_id = s.rule_id AND live.revoked_at IS NULL
        ORDER BY cr.closes_enrolment DESC, live.id IS NULL, cr.active DESC, cr.cohort_id IS NULL, cr.label, cr.id`,
  );
  for (const r of rows as Record<string, unknown>[]) {
    out.get(r.enrolment_id as string)!.rules.push({
      ruleId: r.rule_id as string,
      label: r.label as string,
      active: r.active as boolean,
      closesEnrolment: r.closes_enrolment as boolean,
      minAttendancePct: r.min_attendance_pct as number,
      sessions: { required: r.sessions_required as number, held: r.sessions_held as number, attended: r.sessions_attended as number },
      phases: { required: r.phases_required as number, done: r.phases_done as number, missing: r.missing_phases as string[] },
      tasks: { required: r.tasks_required as number, done: r.tasks_done as number, missing: r.missing_tasks as string[] },
      met: r.met as boolean,
      completion: record(r),
      revokedBefore: r.revoked_before as boolean,
      ownAdmin: r.own_admin as boolean,
    });
  }
  const noRule = await db
    .select({
      enrolmentId: enrolmentCompletions.enrolmentId,
      completion_id: enrolmentCompletions.id,
      method: enrolmentCompletions.method,
      completed_on: enrolmentCompletions.completedOn,
      reason: enrolmentCompletions.reason,
      lapsed_at: enrolmentCompletions.lapsedAt,
      closed_enrolment: enrolmentCompletions.closedEnrolment,
    })
    .from(enrolmentCompletions)
    .where(and(inArray(enrolmentCompletions.enrolmentId, enrolmentIds), isNull(enrolmentCompletions.ruleId), isNull(enrolmentCompletions.revokedAt)));
  for (const r of noRule) out.get(r.enrolmentId)!.noRule = record(r);
  return out;
}

export type CompletionResult =
  | { ok: true }
  | { ok: false; error: "forbidden" | "not_found" | "not_open" | "reason_required" | "own_request" | "rule_not_applicable" };

/** A unique-index violation's constraint, as node-postgres reports it (directly or wrapped by drizzle). */
function uniqueViolation(err: unknown): string | null {
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  if (e?.code === "23505") return e.constraint ?? "";
  if (e?.cause?.code === "23505") return e.cause.constraint ?? "";
  return null;
}

/** The enrolment, locked FOR UPDATE before any completion row is written (L-14), with the logins of her person. */
async function lockEnrolment(tx: Db, enrolmentId: string) {
  const [e] = await tx
    .select({
      programmeId: programmeEnrolments.programmeId,
      cohortId: programmeEnrolments.cohortId,
      status: programmeEnrolments.status,
      teacherUserId: teachers.userId,
      participantUserId: ascendParticipants.userId,
    })
    .from(programmeEnrolments)
    .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
    .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .where(eq(programmeEnrolments.id, enrolmentId))
    .for("update", { of: programmeEnrolments });
  return e;
}

/** A rule's figures for one enrolment, as the automatic record keeps them (_post/025). */
async function ruleFigures(tx: Db, enrolmentId: string, ruleId: string): Promise<Record<string, unknown>> {
  const { rows } = await tx.execute(
    sql`SELECT s.sessions_required, s.sessions_held, s.sessions_attended, s.phases_required, s.phases_done, s.tasks_required, s.tasks_done, cr.min_attendance_pct
        FROM public.completion_rule_status(ARRAY[${enrolmentId}::uuid], now()) s JOIN completion_rules cr ON cr.id = s.rule_id
        WHERE s.rule_id = ${ruleId}`,
  );
  const r = rows[0] as Record<string, number> | undefined;
  if (!r) return {};
  return {
    sessions: { required: r.sessions_required, held: r.sessions_held, attended: r.sessions_attended },
    phases: { required: r.phases_required, done: r.phases_done },
    tasks: { required: r.tasks_required, done: r.tasks_done },
    minAttendancePct: r.min_attendance_pct,
  };
}

/**
 * Record the outcome of an open enrolment, with a reason either way. Completed
 * writes an 'admin' completion row under `ruleId`, else the closing rule that
 * applies to her (on or off), else none. With a rule that never closes the
 * enrolment (a cycle), the completion is recorded beside her active enrolment
 * and its status stays. No self-review (plan E.8): not on an enrolment whose
 * participant or teacher login is the actor (own_request).
 */
export async function recordCompletion(
  db: Db,
  actor: Actor,
  input: { enrolmentId: string; outcome: "completed" | "not_completed"; reason: string | null; indicators: Indicator[]; ruleId?: string | null },
): Promise<CompletionResult> {
  if (!hasAnyRole(actor.role, ADMIN_ROLES)) return { ok: false, error: "forbidden" };
  const reason = input.reason?.trim().slice(0, 240) || null;
  if (!reason) return { ok: false, error: "reason_required" };
  try {
    return await db.transaction(async (tx) => {
      const t = tx as unknown as Db;
      const e = await lockEnrolment(t, input.enrolmentId);
      if (!e) return { ok: false as const, error: "not_found" as const };
      if (e.teacherUserId === actor.id || e.participantUserId === actor.id) return { ok: false as const, error: "own_request" as const };
      const applies = and(
        eq(completionRules.programmeId, e.programmeId),
        or(isNull(completionRules.cohortId), eq(completionRules.cohortId, e.cohortId)),
      );
      const [rule] = input.ruleId
        ? await tx.select({ id: completionRules.id, closes: completionRules.closesEnrolment }).from(completionRules).where(and(eq(completionRules.id, input.ruleId), applies))
        : await tx
            .select({ id: completionRules.id, closes: completionRules.closesEnrolment })
            .from(completionRules)
            .where(and(applies, eq(completionRules.closesEnrolment, true)))
            .orderBy(sql`${completionRules.active} DESC, ${completionRules.cohortId} IS NULL, ${completionRules.id}`)
            .limit(1);
      if (input.ruleId && (!rule || (!rule.closes && input.outcome !== "completed"))) {
        return { ok: false as const, error: "rule_not_applicable" as const };
      }
      const indicators = input.indicators.map((i) => i.key);
      const completion = async (closedEnrolment: boolean) => {
        const [row] = await tx
          .insert(enrolmentCompletions)
          .values({
            enrolmentId: input.enrolmentId,
            programmeId: e.programmeId,
            ruleId: rule?.id ?? null,
            method: "admin",
            closedEnrolment,
            recordedByUserId: actor.id,
            reason,
            evidence: { indicators, ...(rule ? await ruleFigures(t, input.enrolmentId, rule.id) : {}) },
          })
          .returning({ id: enrolmentCompletions.id });
        return row!.id;
      };

      // A cycle: beside her open enrolment, which stays as it is.
      if (rule && !rule.closes) {
        if (e.status !== "active") return { ok: false as const, error: "not_open" as const };
        const completionId = await completion(false);
        await recordAuditTx(tx, {
          action: "programme_enrolment.cycle_completion_recorded",
          entityType: "programme_enrolment",
          entityId: input.enrolmentId,
          userId: actor.id,
          metadata: { ruleId: rule.id, completionId, hasReason: true },
        });
        return { ok: true as const };
      }

      if (e.status !== "active" && e.status !== "paused") return { ok: false as const, error: "not_open" as const };
      const now = new Date();
      await tx
        .update(programmeEnrolments)
        .set({
          status: input.outcome,
          endedOn: sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`,
          statusReason: reason,
          statusChangedAt: now,
          statusChangedByUserId: actor.id,
          updatedAt: now,
        })
        .where(eq(programmeEnrolments.id, input.enrolmentId));
      if (input.outcome === "completed") await completion(true);
      await recordAuditTx(tx, {
        action: "programme_enrolment.completion_recorded",
        entityType: "programme_enrolment",
        entityId: input.enrolmentId,
        userId: actor.id,
        metadata: { outcome: input.outcome, from: e.status, hasReason: true, indicators },
      });
      return { ok: true as const };
    });
  } catch (err) {
    // A live record of this rule already: recorded once, as the closed status says.
    if (uniqueViolation(err) === "enrolment_completions_live_uq") return { ok: false, error: "not_open" };
    throw err;
  }
}

export type RevokeResult =
  | { ok: true }
  | { ok: false; error: "forbidden" | "not_found" | "revoke_reason_required" | "own_request" | "not_live" | "other_open" | "super_admin_only" };

/**
 * Take a completion back, with a reason. If it closed the enrolment, the
 * enrolment is reopened (active, no end date, the reason as its status
 * reason); refused (other_open) when she is open elsewhere in the programme.
 * The record's own rule never records her again automatically; an
 * administrator can. Another active rule she meets completes the reopened
 * enrolment at commit, as it would any active one (so revoking a record under
 * no rule, while such a rule applies, closes her again under that rule).
 */
export async function revokeCompletion(db: Db, actor: Actor, input: { completionId: string; reason: string | null }): Promise<RevokeResult> {
  if (!hasAnyRole(actor.role, ADMIN_ROLES)) return { ok: false, error: "forbidden" };
  const reason = input.reason?.trim().slice(0, 240) || null;
  if (!reason) return { ok: false, error: "revoke_reason_required" };
  try {
    return await db.transaction(async (tx) => {
      const t = tx as unknown as Db;
      const [target] = await tx
        .select({ enrolmentId: enrolmentCompletions.enrolmentId })
        .from(enrolmentCompletions)
        .where(eq(enrolmentCompletions.id, input.completionId));
      if (!target) return { ok: false as const, error: "not_found" as const };
      const e = await lockEnrolment(t, target.enrolmentId);
      if (!e) return { ok: false as const, error: "not_found" as const };
      if (e.teacherUserId === actor.id || e.participantUserId === actor.id) return { ok: false as const, error: "own_request" as const };
      const [c] = await tx
        .select({ ruleId: enrolmentCompletions.ruleId, closedEnrolment: enrolmentCompletions.closedEnrolment, revokedAt: enrolmentCompletions.revokedAt })
        .from(enrolmentCompletions)
        .where(eq(enrolmentCompletions.id, input.completionId))
        .for("update");
      if (!c || c.revokedAt) return { ok: false as const, error: "not_live" as const };
      const reopened = c.closedEnrolment && e.status === "completed";
      // Reopening lets the person back into ASCEND (spec 175, D2).
      if (reopened && e.programmeId === ASCEND_PROGRAMME_ID && !(await onlySuperAdmin(actor, "completion_revoked", target.enrolmentId))) {
        return { ok: false as const, error: "super_admin_only" as const };
      }
      const now = new Date();
      await tx
        .update(enrolmentCompletions)
        .set({ revokedAt: now, revokedByUserId: actor.id, revokeReason: reason, updatedAt: now })
        .where(eq(enrolmentCompletions.id, input.completionId));
      if (reopened) {
        await tx
          .update(programmeEnrolments)
          .set({ status: "active", endedOn: null, statusReason: reason, statusChangedAt: now, statusChangedByUserId: actor.id, updatedAt: now })
          .where(eq(programmeEnrolments.id, target.enrolmentId));
      }
      await recordAuditTx(tx, {
        action: "programme_enrolment.completion_revoked",
        entityType: "programme_enrolment",
        entityId: target.enrolmentId,
        userId: actor.id,
        metadata: { completionId: input.completionId, ruleId: c.ruleId, reopened },
      });
      return { ok: true as const };
    });
  } catch (err) {
    // Reopening her here would make two open enrolments in the programme.
    if (uniqueViolation(err)?.startsWith("programme_enrolments_open_")) return { ok: false, error: "other_open" };
    throw err;
  }
}

/** Check a cohort's active enrolments against the active rules now; the number of completions recorded. */
export async function recheckCompletion(db: Db, cohortId: string): Promise<number> {
  const { rows } = await db.execute(sql`SELECT public.programme_completion_sweep(${cohortId}::uuid, NULL) AS n`);
  return Number((rows[0] as { n?: number } | undefined)?.n ?? 0);
}
