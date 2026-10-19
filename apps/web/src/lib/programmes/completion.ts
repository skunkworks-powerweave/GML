// Recording that a participant completed a programme (spec 172, R7: AR-01;
// ADR-15). An administrator records it -- completed, or not completed -- on an
// open enrolment; there is no automatic rule (BQ-25 decides any criteria).
// What the record shows beside the button are INDICATORS, warnings that never
// block: sessions she missed, phases not completed, required tasks not done,
// a consent form not verified. The status change and its audit row (with the
// indicators as they stood) commit together.
//
// db is a parameter so the behaviour suite runs this directly.

import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { ascendParticipants, assignmentSubmissions, assignments, programmeEnrolments, RTT_PROGRAMME_ID, teachers } from "@gml/db/schema";
import { ADMIN_ROLES, hasAnyRole } from "@gml/shared/auth/roles";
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

export type CompletionResult = { ok: true } | { ok: false; error: "forbidden" | "not_found" | "not_open" | "reason_required" | "own_request" };

/**
 * Record the outcome of an open enrolment. A "not completed" outcome says why.
 * No self-review (plan E.8): not on an enrolment whose participant or teacher
 * login is the actor (own_request).
 */
export async function recordCompletion(
  db: Db,
  actor: Actor,
  input: { enrolmentId: string; outcome: "completed" | "not_completed"; reason: string | null; indicators: Indicator[] },
): Promise<CompletionResult> {
  if (!hasAnyRole(actor.role, ADMIN_ROLES)) return { ok: false, error: "forbidden" };
  const reason = input.reason?.trim().slice(0, 240) || null;
  if (input.outcome === "not_completed" && !reason) return { ok: false, error: "reason_required" };
  return db.transaction(async (tx) => {
    const [e] = await tx
      .select({ status: programmeEnrolments.status, teacherUserId: teachers.userId, participantUserId: ascendParticipants.userId })
      .from(programmeEnrolments)
      .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
      .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
      .where(eq(programmeEnrolments.id, input.enrolmentId))
      .for("update", { of: programmeEnrolments });
    if (!e) return { ok: false as const, error: "not_found" as const };
    if (e.teacherUserId === actor.id || e.participantUserId === actor.id) return { ok: false as const, error: "own_request" as const };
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
    await recordAuditTx(tx, {
      action: "programme_enrolment.completion_recorded",
      entityType: "programme_enrolment",
      entityId: input.enrolmentId,
      userId: actor.id,
      metadata: { outcome: input.outcome, from: e.status, hasReason: !!reason, indicators: input.indicators.map((i) => i.key) },
    });
    return { ok: true as const };
  });
}
