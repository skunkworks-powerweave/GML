// Tell the person who uploaded a video that it can now be watched.
//
// Written by the worker when a transcode has made a video 'ready' (transcode.ts), through the same
// notify() every other producer uses: the in-app inbox kind `video.transcoded`, which the settings page
// can switch off (the filter is applied when the inbox is read). One row, to the uploader only
// (video_submissions.submitted_by_user_id; none for a clip nobody is credited with, then nothing is
// written). It names no caption, context or other person: a notification row is stored text, so it says
// only that her video is ready and points at it.
//
// The worker has no message catalogue, so the three interface languages are written out here, picked
// from the recipient's saved language (user_prefs.ui_language, English if none). hi and bo are drafts, as
// the rest of the interface (D6).
//
// Best effort, and idempotent: a failure here is logged and never changes the video or its job (a ready
// video must not be un-readied by its bell), and a video that is transcoded again writes nothing twice.

import { and, eq } from "drizzle-orm";
import { db } from "@gml/db";
import { notify } from "@gml/db/notify";
import { notifications, userPrefs, videoSubmissions } from "@gml/db/schema";

export const READY_TEXT = {
  en: { subject: "Your video is ready to watch", body: "It has finished processing and can now be played." },
  hi: { subject: "आपका वीडियो देखने के लिए तैयार है", body: "इसकी प्रोसेसिंग पूरी हो गई है और अब इसे चलाया जा सकता है।" },
  bo: { subject: "ཁྱེད་ཀྱི་བརྙན་ཟློས་བལྟ་བར་གྲ་སྒྲིག་ཚར།", body: "འདི་ལས་སྒྲིག་ཚར་ཡོད་པས་ད་ལྟ་གཏོང་ཐུབ།" },
} as const;

/** The words for a saved interface language; anything unknown reads in English. */
export function readyText(language: string | null | undefined): { subject: string; body: string } {
  return language === "hi" || language === "bo" ? READY_TEXT[language] : READY_TEXT.en;
}

/** Returns how many notifications were written (0 or 1). Never throws. */
export async function notifyVideoReady(videoSubmissionId: string): Promise<number> {
  try {
    const [video] = await db
      .select({ userId: videoSubmissions.submittedByUserId })
      .from(videoSubmissions)
      .where(eq(videoSubmissions.id, videoSubmissionId))
      .limit(1);
    if (!video?.userId) return 0;

    const [already] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, video.userId),
          eq(notifications.kind, "video.transcoded"),
          eq(notifications.entityType, "video_submission"),
          eq(notifications.entityId, videoSubmissionId),
        ),
      )
      .limit(1);
    if (already) return 0;

    const [prefs] = await db.select({ language: userPrefs.uiLanguage }).from(userPrefs).where(eq(userPrefs.userId, video.userId)).limit(1);
    return await notify(db, [
      { userId: video.userId, kind: "video.transcoded", ...readyText(prefs?.language), entityType: "video_submission", entityId: videoSubmissionId },
    ]);
  } catch (err) {
    console.error(`[transcode] ${videoSubmissionId} ready, but its notification could not be written:`, err);
    return 0;
  }
}
