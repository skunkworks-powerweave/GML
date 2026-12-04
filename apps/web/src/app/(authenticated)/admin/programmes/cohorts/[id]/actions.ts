"use server";

// The cohort page's completion actions (spec 172, AR-01; AP-J): record a
// participant's outcome, completed or not completed, with a reason either way
// (a cycle completion names its rule); revoke a completion with a reason; and
// check the cohort against its rules now. The indicators stored with the audit
// row are recomputed here, never taken from the form. Who may, and what is
// written, is lib/programmes/completion.ts's.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@gml/db";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { completionIndicators, recheckCompletion, recordCompletion, requiredTasks, revokeCompletion } from "@/lib/programmes/completion";
import { enrolmentProgress } from "@/lib/programmes/progress";

const ADMINS = ["programme_admin", "super_admin"] as const;
const pageOf = (cohortId: unknown) => (isUuid(cohortId) ? `/admin/programmes/cohorts/${cohortId}` : "/admin/programmes");
const text = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : null);

export async function completionAction(formData: FormData): Promise<void> {
  const session = await requireRole([...ADMINS]);
  const cohortId = formData.get("cohortId");
  const enrolmentId = formData.get("enrolmentId");
  const outcome = formData.get("outcome");
  // A cycle completion names its rule; the outcome buttons name none.
  const ruleId = formData.get("ruleId");
  const page = pageOf(cohortId);
  if (!isUuid(enrolmentId) || (outcome !== "completed" && outcome !== "not_completed") || (ruleId !== null && !isUuid(ruleId))) {
    redirect(`${page}?error=invalid`);
  }
  const progress = await enrolmentProgress(db, enrolmentId);
  if (!progress || progress.cohortId !== cohortId) redirect(`${page}?error=not_found`);
  const indicators = completionIndicators(progress, (await requiredTasks(db, [enrolmentId])).get(enrolmentId));
  const result = await recordCompletion(db, { id: session.user.id, role: session.user.role }, {
    enrolmentId,
    outcome,
    reason: text(formData.get("reason")),
    indicators,
    ruleId: isUuid(ruleId) ? ruleId : null,
  });
  revalidatePath(page);
  redirect(result.ok ? `${page}?done=${outcome}` : `${page}?error=${result.error}`);
}

export async function revokeCompletionAction(formData: FormData): Promise<void> {
  const session = await requireRole([...ADMINS]);
  const cohortId = formData.get("cohortId");
  const completionId = formData.get("completionId");
  const page = pageOf(cohortId);
  if (!isUuid(completionId)) redirect(`${page}?error=invalid`);
  const result = await revokeCompletion(db, { id: session.user.id, role: session.user.role }, { completionId, reason: text(formData.get("reason")) });
  revalidatePath(page);
  redirect(result.ok ? `${page}?done=revoked` : `${page}?error=${result.error}`);
}

export async function recheckAction(formData: FormData): Promise<void> {
  await requireRole([...ADMINS]);
  const cohortId = formData.get("cohortId");
  if (!isUuid(cohortId)) redirect(`${pageOf(cohortId)}?error=invalid`);
  await recheckCompletion(db, cohortId);
  const page = pageOf(cohortId);
  revalidatePath(page);
  redirect(`${page}?done=rechecked`);
}
