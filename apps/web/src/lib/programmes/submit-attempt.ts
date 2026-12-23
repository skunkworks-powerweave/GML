// Send one attempt at an ordinary task, only as she saw it (WP 7.3, D-62): for
// the website's attempt page and the phone's sync. The rules of sending are
// lib/assignments.ts and the approvals queue; this adds that the draft is locked
// and compared in the same transaction.

import { sql } from "drizzle-orm";
import { submitForApproval } from "../approvals";
import { asShown, ownAttempt, submitWithoutReview, type Shown } from "../assignments";
import type { Actor, Db } from "../visibility";

/** `shown` undefined: a page from before this rule, sent as it then was. */
export function submitAttempt(db: Db, actor: Actor, submissionId: string, shown?: Shown) {
  return db.transaction(async (t) => {
    const tx = t as unknown as Db;
    const attempt = await ownAttempt(tx, actor.id, submissionId);
    if (!attempt) return { ok: false as const, error: "not_found" as const };
    if (attempt.status !== "draft") return { ok: false as const, error: "not_draft" as const };
    const same = shown ? await asShown(tx, submissionId, shown) : true;
    if (!same) return { ok: false as const, error: same === null ? ("not_draft" as const) : ("changed_elsewhere" as const) };
    if (!attempt.requiresReview) return submitWithoutReview(tx, actor, submissionId);
    const sent = await submitForApproval(tx, { itemType: "assignment_submission", itemId: submissionId, actor });
    // The notices swallow their errors; a query that failed there would have undone everything without a word.
    await tx.execute(sql`SELECT 1`);
    return sent.ok ? { ok: true as const } : { ok: false as const, error: sent.error };
  });
}
