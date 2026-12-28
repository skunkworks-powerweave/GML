"use server";

// A participant's workbook actions (spec 174, WP 2.1). The rules are all in
// lib/workbook: these take the person from the session, never from the
// request, and pass the rest on to be checked there.
//
// The saving actions answer "signed_out" instead of redirecting, so that the
// page keeps what she typed. They do not revalidate: the page holds her work.
// The form actions (Start, Revise, Move) go back to the activity, with a fixed
// ?error= code at most.

import { redirect } from "next/navigation";
import { db } from "@gml/db";
import { auth } from "@/auth";
import type { SignedOut } from "@/components/workbook/saver";
import { getSessionOrRedirect } from "@/lib/guards";
import { finishConfirm, openActivity, saveAnswers, type SaveInput, type SaveResult } from "@/lib/workbook/draft";
import { removeUpload } from "@/lib/workbook/files";
import { deleteNote, deleteSavedCopy, saveNote, type NoteInput, type NoteResult } from "@/lib/workbook/notes";
import { moveToNewVersion } from "@/lib/workbook/release";
import { submitWorkbookAttempt, type SubmitInput, type SubmitResult } from "@/lib/workbook/submit";

const SIGNED_OUT: SignedOut = { ok: false, error: "signed_out" };

async function me() {
  const session = await auth();
  return session?.user?.id ? { id: session.user.id, role: session.user.role } : null;
}

export async function saveAnswersAction(input: SaveInput): Promise<SaveResult | SignedOut> {
  const who = await me();
  return who ? saveAnswers(db, who.id, input) : SIGNED_OUT;
}

export async function saveNoteAction(input: NoteInput): Promise<NoteResult | SignedOut> {
  const who = await me();
  return who ? saveNote(db, who.id, input) : SIGNED_OUT;
}

export async function finishAction(input: { activityId: string; versionId: string; enrolmentId: string }): Promise<SaveResult | SignedOut> {
  const who = await me();
  return who ? finishConfirm(db, who.id, input.activityId, { versionId: input.versionId, enrolmentId: input.enrolmentId }) : SIGNED_OUT;
}

export async function submitAction(input: SubmitInput): Promise<SubmitResult | SignedOut> {
  const who = await me();
  return who ? submitWorkbookAttempt(db, who, input) : SIGNED_OUT;
}

export async function removeUploadAction(input: { activityId: string; enrolmentId: string; fileId: string }) {
  const who = await me();
  return who ? removeUpload(db, who.id, input) : SIGNED_OUT;
}

export async function deleteNoteAction(input: { id: string; baseRevision: number }): Promise<NoteResult | SignedOut> {
  const who = await me();
  return who ? deleteNote(db, who.id, input) : SIGNED_OUT;
}

export async function deleteCopyAction(id: string) {
  const who = await me();
  return who ? deleteSavedCopy(db, who.id, id) : SIGNED_OUT;
}

const field = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : "";
};

/** Her activity page. The codes are only path segments of it; the ids decide nothing here. */
function pageOf(formData: FormData) {
  const path = `/programmes/learn/${encodeURIComponent(field(formData, "module"))}/${encodeURIComponent(field(formData, "activity"))}`;
  const enrolmentId = field(formData, "enrolmentId");
  return { path, enrolmentId: enrolmentId || undefined, href: `${path}?enrolment=${encodeURIComponent(enrolmentId)}` };
}

/** "Start", and "Revise" on work sent back. */
export async function startAction(formData: FormData): Promise<void> {
  const { href, enrolmentId } = pageOf(formData);
  const session = await getSessionOrRedirect("/programmes/learn");
  const result = await openActivity(db, session.user.id, field(formData, "activityId"), { versionId: field(formData, "versionId"), enrolmentId });
  redirect(result.ok ? href : `${href}&error=${result.error}`);
}

/** "Move my answers to the new version", after the preview. */
export async function moveAction(formData: FormData): Promise<void> {
  const { href, enrolmentId } = pageOf(formData);
  const session = await getSessionOrRedirect("/programmes/learn");
  const result = await moveToNewVersion(db, session.user.id, field(formData, "activityId"), { apply: true, toVersionId: field(formData, "toVersionId"), enrolmentId });
  redirect(result.ok ? href : `${href}&error=${result.error}`);
}
