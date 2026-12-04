"use server";

// Save or submit a training observation (spec 172, RT-20; TA-05/TA-06).
//
// Only the training observer staffed on the session writes one
// (requireCapability: anyone else gets notFound), of a trainer or assistant
// staffed on the same session, never herself. A draft can be saved again; a
// submitted one is final -- _post/019's trigger refuses any change to it, for
// every writer. The write and its audit row commit together (recordAuditTx).

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "@gml/db";
import { sessionStaff, trainingObservations } from "@gml/db/schema";
import { recordAuditTx } from "@/lib/audit";
import { requireCapability } from "@/lib/guards";
import { isUuid } from "@/lib/ids";

/** The feedback fields, in the form's order. */
const FIELDS = [
  "deliveryFeedback",
  "pedagogyFeedback",
  "contentFeedback",
  "engagementFeedback",
  "recommendations",
  "overallComment",
] as const;
const MAX = 4000;

export async function saveObservationAction(formData: FormData): Promise<void> {
  const sessionId = formData.get("sessionId");
  const observedId = formData.get("observedId");
  if (!isUuid(sessionId)) notFound();
  const { session, duty } = await requireCapability("observation.write", sessionId);
  const back = `/training/observe/${sessionId}`;
  if (!isUuid(observedId)) redirect(`${back}?error=invalid`);

  const text: Partial<Record<(typeof FIELDS)[number], string | null>> = {};
  for (const f of FIELDS) {
    const v = formData.get(f);
    if (v !== null && typeof v !== "string") redirect(`${back}?error=invalid`);
    const trimmed = (v ?? "").trim();
    if (trimmed.length > MAX) redirect(`${back}?error=invalid`);
    text[f] = trimmed || null;
  }
  const submit = formData.get("intent") === "submit";
  if (submit && FIELDS.every((f) => !text[f])) redirect(`${back}?error=empty`);

  // The person observed: a live trainer or assistant duty on this session, not her own.
  const [observed] = await db
    .select({ id: sessionStaff.id })
    .from(sessionStaff)
    .where(
      and(
        eq(sessionStaff.id, observedId),
        eq(sessionStaff.rttSessionId, sessionId),
        isNull(sessionStaff.removedAt),
        inArray(sessionStaff.responsibility, ["trainer", "assistant_trainer"]),
        ne(sessionStaff.userId, session.user.id),
      ),
    )
    .limit(1);
  if (!observed) redirect(`${back}?error=invalid`);

  const now = new Date();
  const outcome = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: trainingObservations.id, status: trainingObservations.status })
      .from(trainingObservations)
      .where(and(eq(trainingObservations.observerSessionStaffId, duty.id), eq(trainingObservations.observedSessionStaffId, observed.id)))
      .for("update");
    if (existing?.status === "submitted") return "submitted" as const;
    const values = {
      ...text,
      updatedAt: now,
      ...(submit ? { status: "submitted", submittedAt: now, submittedByUserId: session.user.id } : {}),
    };
    const [row] = existing
      ? await tx.update(trainingObservations).set(values).where(eq(trainingObservations.id, existing.id)).returning({ id: trainingObservations.id })
      : await tx
          .insert(trainingObservations)
          .values({ rttSessionId: sessionId, observerSessionStaffId: duty.id, observedSessionStaffId: observed.id, ...values })
          .returning({ id: trainingObservations.id });
    await recordAuditTx(tx, {
      action: submit ? "training.observation.submitted" : "training.observation.saved",
      entityType: "training_observation",
      entityId: row!.id,
      userId: session.user.id,
      metadata: { rttSessionId: sessionId, observedSessionStaffId: observed.id, filled: FIELDS.filter((f) => text[f]) },
    });
    return submit ? ("submitted_now" as const) : ("saved" as const);
  });

  if (outcome === "submitted") redirect(`${back}?error=submitted`);
  revalidatePath(back);
  redirect(`${back}?${outcome === "saved" ? "saved=1" : "submitted=1"}`);
}
