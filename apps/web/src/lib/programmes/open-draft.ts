// The draft of an ordinary task that a phone's change or file goes into (WP 7.3),
// started when she has none open: as "Start" on the website, by the same rules
// (lib/assignments.ts, _post/021). Call inside a transaction.

import { and, desc, eq, sql } from "drizzle-orm";
import { assignments, assignmentSubmissions, programmeEnrolments } from "@gml/db/schema";
import { isWorkbookTask } from "@/admin/entities/assignments";
import { ownEnrolmentWhere, startAttempt } from "../assignments";
import type { Actor, Db } from "../visibility";

export type OpenDraft =
  | { ok: true; submissionId: string; attempt: number }
  | { ok: false; error: "not_found" | "enrolment_closed" | "not_open" | "already_submitted" | "no_draft" };

/** `start` false: only a draft that is there. It stays locked until the transaction ends, so the website cannot send it meanwhile. */
export async function openDraft(tx: Db, actor: Actor, enrolmentId: string, assignmentId: string, start: boolean): Promise<OpenDraft> {
  const no = (error: Extract<OpenDraft, { ok: false }>["error"]) => ({ ok: false as const, error });
  // Hers, and a task of that programme.
  const [mine] = await tx
    .select({ status: programmeEnrolments.status })
    .from(programmeEnrolments)
    .innerJoin(assignments, eq(assignments.programmeId, programmeEnrolments.programmeId))
    .where(and(eq(programmeEnrolments.id, enrolmentId), eq(assignments.id, assignmentId), ownEnrolmentWhere(actor.id)));
  if (!mine || (await isWorkbookTask(tx, assignmentId))) return no("not_found");
  if (mine.status !== "active" && mine.status !== "paused") return no("enrolment_closed");
  // Two of her phones at once take turns, so that both see one draft.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${assignmentId}::text || ${enrolmentId}::text))`);
  const latest = () =>
    tx
      .select({ submissionId: assignmentSubmissions.id, attempt: assignmentSubmissions.attempt, status: assignmentSubmissions.status })
      .from(assignmentSubmissions)
      .where(and(eq(assignmentSubmissions.enrolmentId, enrolmentId), eq(assignmentSubmissions.assignmentId, assignmentId)))
      .orderBy(desc(assignmentSubmissions.attempt))
      .limit(1)
      .for("update")
      .then((rows) => rows[0]);
  let last = await latest();
  if (!last || last.status === "changes_requested") {
    if (!start) return no("no_draft");
    const started = await startAttempt(tx, actor, assignmentId, enrolmentId);
    // "in_progress": the website was first, and its draft is read below.
    if (!started.ok && started.error !== "in_progress") return no("not_open");
    last = (await latest())!;
  }
  if (last.status === "draft") return { ok: true, submissionId: last.submissionId, attempt: last.attempt };
  return no(last.status === "rejected" ? "not_open" : "already_submitted");
}
