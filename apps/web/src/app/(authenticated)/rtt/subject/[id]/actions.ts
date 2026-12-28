"use server";

// Mark an RTT lesson or reading done (or not) for the signed-in learner, and
// keep her place in a lesson video. What is written and who may: lib/rtt/tick.ts,
// which the phone's sync uses too.
//
// The subject page had no completion state at all (F36): "Resume" always went
// to module 1 and nothing a learner did was kept. rtt_progress holds one row
// per learner per lesson or reading ticked; lib/rtt/progress.ts reads it.
//
// A plain <form> posts here, so it works with no client JavaScript on a slow
// link, and the redirect lands back on the item that was ticked.

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { db } from "@gml/db";
import { MAX_PLACE_SECONDS } from "@gml/shared/api-contracts/app/sync";
import { auth } from "@/auth";
import { isUuid } from "@/lib/ids";
import { savePlace, setTick, shownItem } from "@/lib/rtt/tick";

export async function markProgressAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const kind = formData.get("kind");
  const itemId = formData.get("itemId");
  const done = formData.get("done") === "true";
  if ((kind !== "lesson" && kind !== "reading") || !isUuid(itemId)) notFound();

  // Only on a subject she is shown, as the page is. An id of the wrong kind resolves to nothing.
  const item = await shownItem(db, { id: userId, role: session.user.role }, kind, itemId);
  if (!item) notFound();
  const { subjectId } = item;
  // The lesson page asks to come back to itself (the path is built here, never taken from the form).
  const back =
    kind === "reading"
      ? `/rtt/subject/${subjectId}#readings`
      : formData.get("from") === "lesson"
        ? `/rtt/subject/${subjectId}/lesson/${itemId}`
        : `/rtt/subject/${subjectId}?open=${item.module}#module-${item.module}`;
  // False: the item was deleted between the lookup and the write; there is nothing to tick.
  if (!(await setTick(db, userId, kind, itemId, done))) notFound();

  revalidatePath(`/rtt/subject/${subjectId}`);
  revalidatePath("/rtt/progress");
  redirect(back);
}

/** Where the player of a lesson video says she is. It answers nothing and changes nothing on the page. */
export async function saveLessonPlaceAction(lessonId: string, seconds: number): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) return;
  if (!isUuid(lessonId) || !Number.isFinite(seconds) || seconds < 0 || seconds > MAX_PLACE_SECONDS) return;
  if (!(await shownItem(db, { id: session.user.id, role: session.user.role }, "lesson", lessonId))) return;
  await savePlace(db, session.user.id, lessonId, Math.floor(seconds));
}
