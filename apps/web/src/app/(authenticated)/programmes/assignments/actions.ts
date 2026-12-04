"use server";

// A participant's task actions (spec 172, R6: AS-11): start an attempt, save a
// draft, send it. The rules are in lib/assignments.ts and the approvals queue;
// these only read the form and say what happened. Whose attempt: always the
// signed-in login's own (ownAttempt); another's id is a missing page, never a
// message. The result goes back as a fixed code -- ?saved=1, ?sent=1 or
// ?error=<code> -- and the page looks the code up; no text from the URL is shown.

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { db } from "@gml/db";
import { submitForApproval } from "@/lib/approvals";
import { cleanLink, ownAttempt, saveDraft, startAttempt, submitWithoutReview } from "@/lib/assignments";
import { getSessionOrRedirect } from "@/lib/guards";
import { isUuid } from "@/lib/ids";

const LIST = "/programmes/assignments";

const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : null;
};

export async function startAttemptAction(formData: FormData): Promise<void> {
  const session = await getSessionOrRedirect(LIST);
  const assignmentId = field(formData, "assignmentId");
  if (!isUuid(assignmentId)) redirect(`${LIST}?error=invalid`);
  const started = await startAttempt(db, { id: session.user.id, role: session.user.role }, assignmentId);
  if (!started.ok) redirect(`${LIST}?error=${started.error}`);
  revalidatePath(LIST);
  redirect(`${LIST}/${started.submissionId}`);
}

/** Save the draft's answer and link ("save"), then also send it ("submit"). */
export async function saveAttemptAction(formData: FormData): Promise<void> {
  const session = await getSessionOrRedirect(LIST);
  const id = field(formData, "submissionId");
  if (!isUuid(id)) notFound();
  const page = `${LIST}/${id}`;
  const intent = field(formData, "intent");
  if (intent !== "save" && intent !== "submit") redirect(`${page}?error=invalid`);
  const actor = { id: session.user.id, role: session.user.role };

  const attempt = await ownAttempt(db, actor.id, id);
  if (!attempt) notFound();
  const body = field(formData, "body");
  const linkUrl = field(formData, "linkUrl");
  // A link that is not a web address must not cost her the answer she typed:
  // keep the answer and the link she had, and say what is wrong with the new one.
  const badLink = cleanLink(linkUrl) === "invalid";
  const saved = await saveDraft(db, actor, id, { body, linkUrl: badLink ? attempt.linkUrl : linkUrl });
  if (!saved.ok) redirect(`${page}?error=${saved.error}`);
  if (badLink) redirect(`${page}?error=invalid_link`);
  if (intent === "save") {
    revalidatePath(page);
    redirect(`${page}?saved=1`);
  }

  const sent = attempt.requiresReview
    ? await submitForApproval(db, { itemType: "assignment_submission", itemId: id, actor })
    : await submitWithoutReview(db, actor, id);
  if (!sent.ok) redirect(`${page}?error=${sent.error}`);
  revalidatePath(page);
  revalidatePath(LIST);
  redirect(`${page}?sent=1`);
}
