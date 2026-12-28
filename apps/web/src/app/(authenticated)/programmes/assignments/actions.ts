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
import { cleanLink, draftMark, ownAttempt, saveDraft, startAttempt, submitWithoutReview } from "@/lib/assignments";
import { getSessionOrRedirect } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { submitAttempt } from "@/lib/programmes/submit-attempt";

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

export type DraftState = {
  /** `draftMark` of the text and link she has been shown. */
  seen: number;
  saved?: boolean;
  error?: string;
  /** What she typed, for a page drawn again without JavaScript. */
  mine?: { body: string; linkUrl: string };
  /** Another device's version: nothing of hers was written over it. */
  other?: { body: string | null; linkUrl: string | null };
};

/**
 * As `saveAttemptAction`, for a form that says what it showed her: saved, and sent with the `files` it listed, only when
 * nothing else changed the draft meanwhile. It answers instead of leaving the page, so that her words stay in the boxes.
 */
export async function keepAttemptAction(files: string[], prev: DraftState, formData: FormData): Promise<DraftState> {
  const session = await getSessionOrRedirect(LIST);
  const id = field(formData, "submissionId");
  if (!isUuid(id)) notFound();
  const page = `${LIST}/${id}`;
  const intent = field(formData, "intent");
  if (intent !== "save" && intent !== "submit") redirect(`${page}?error=invalid`);
  const actor = { id: session.user.id, role: session.user.role };
  const attempt = await ownAttempt(db, actor.id, id);
  if (!attempt) notFound();

  const mine = { body: field(formData, "body") ?? "", linkUrl: field(formData, "linkUrl") ?? "" };
  const seen = Number(prev?.seen);
  const badLink = cleanLink(mine.linkUrl) === "invalid";
  const linkUrl = badLink ? attempt.linkUrl : mine.linkUrl;
  const saved = await saveDraft(db, actor, id, { body: mine.body, linkUrl, seen });
  if (!saved.ok) {
    if (saved.error === "changed_elsewhere") return { seen: draftMark(attempt.attempt, saved.stored.body, saved.stored.linkUrl), mine, other: saved.stored };
    // Also when her phone has sent it meanwhile: what she typed here stays in the boxes.
    return { seen, mine, error: saved.error };
  }
  revalidatePath(page);
  const link = cleanLink(linkUrl) as string | null;
  const kept = { seen: draftMark(attempt.attempt, mine.body, link), mine };
  if (badLink) return { ...kept, error: "invalid_link" };
  if (intent === "save") return { ...kept, saved: true };

  const sent = await submitAttempt(db, actor, id, { body: mine.body, linkUrl: link, files });
  if (!sent.ok) {
    if (sent.error !== "changed_elsewhere") return { ...kept, error: sent.error };
    const now = (await ownAttempt(db, actor.id, id))!;
    return { seen: draftMark(now.attempt, now.body, now.linkUrl), mine, other: { body: now.body, linkUrl: now.linkUrl } };
  }
  revalidatePath(LIST);
  redirect(`${page}?sent=1`);
}
