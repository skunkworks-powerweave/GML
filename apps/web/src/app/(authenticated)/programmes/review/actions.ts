"use server";

// Saving a review or an acknowledgement. The person is the signed-in login;
// lib/workbook/review.ts decides whether she may, on every call.

import { redirect } from "next/navigation";
import { db } from "@gml/db";
import { getSessionOrRedirect } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { recordReview } from "@/lib/workbook/review";

export async function reviewAction(formData: FormData) {
  const session = await getSessionOrRedirect("/programmes/review");
  const field = (name: string) => {
    const v = formData.get(name);
    return typeof v === "string" ? v : "";
  };
  const enrolmentId = field("enrolment");
  const activityId = field("activity");
  const submissionId = field("submission") || null;
  const r = await recordReview(db as never, { id: session!.user.id }, { enrolmentId, activityId, submissionId, comment: field("comment") });
  // Only ids in the address: back to the page the form was on.
  const back =
    field("from") === "admin" && isUuid(submissionId ?? "")
      ? `/admin/programmes/submissions/${submissionId}`
      : isUuid(enrolmentId) && isUuid(activityId)
        ? `/programmes/review/${enrolmentId}/${activityId}`
        : "/programmes/review";
  redirect(`${back}?${r.ok ? "saved=1" : `error=${r.error}`}`);
}
