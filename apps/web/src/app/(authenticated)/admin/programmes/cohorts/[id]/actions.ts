"use server";

// Record a participant's outcome -- completed, or not completed with a reason --
// on her open enrolment (spec 172, AR-01). The indicators stored with the
// audit row are recomputed here, never taken from the form.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@gml/db";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { completionIndicators, recordCompletion, requiredTasks } from "@/lib/programmes/completion";
import { enrolmentProgress } from "@/lib/programmes/progress";

export async function completionAction(formData: FormData): Promise<void> {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const cohortId = formData.get("cohortId");
  const enrolmentId = formData.get("enrolmentId");
  const outcome = formData.get("outcome");
  const page = isUuid(cohortId) ? `/admin/programmes/cohorts/${cohortId}` : "/admin/programmes";
  if (!isUuid(enrolmentId) || (outcome !== "completed" && outcome !== "not_completed")) redirect(`${page}?error=invalid`);
  const progress = await enrolmentProgress(db, enrolmentId);
  if (!progress || progress.cohortId !== cohortId) redirect(`${page}?error=not_found`);
  const indicators = completionIndicators(progress, (await requiredTasks(db, [enrolmentId])).get(enrolmentId));
  const reason = formData.get("reason");
  const result = await recordCompletion(db, { id: session.user.id, role: session.user.role }, {
    enrolmentId,
    outcome,
    reason: typeof reason === "string" ? reason : null,
    indicators,
  });
  revalidatePath(page);
  redirect(result.ok ? `${page}?done=${outcome}` : `${page}?error=${result.error}`);
}
