// A lesson's video (rtt_lessons.video_id) and who may play it.
//
// The video is a video_submissions row an ADMINISTRATOR uploaded through the existing pipeline (upload,
// transcode to HLS, the playlist route) with the "general" context. Only such a row may be a lesson video:
//   - context `generic` (never a mentorship recording, observation clip, teach-back or classroom video);
//   - not from WhatsApp (an unmatched clip stays `generic` and is often a classroom recording, and its
//     caption is the sender's raw message);
//   - uploaded by a programme_admin or super_admin (a teacher's own "general" upload is private to her).
// The admin form refuses anything else (admin/entities/rtt-lessons.ts) and the checks below repeat the rule,
// so a link written by a CSV or by SQL opens nothing either.
//
// A generic video is private to its uploader and administrators (lib/authz.ts), so this is the one added
// reader: whoever the SAME predicate that shows them the lesson's subject (lib/rtt/scope.ts rttScope) -- a
// teacher of that place or one who started the subject, staff for the whole programme, administrators for
// an inactive one. Taking the link away (clearing video_id), retiring the subject or moving out of scope
// ends playback at the next playlist request. No video list shows it: a teacher meets it only on the
// lesson page.
//
// Takes the database as a parameter so the behaviour suite can run it.

import { and, eq, inArray, ne } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { rttLessons, rttModules, rttSubjects, users, videoSubmissions } from "@gml/db/schema";
import type { Actor } from "../visibility";
import { rttScope } from "./scope";

type Db = NodePgDatabase<Record<string, unknown>>;

/** What makes a video fit to be a lesson's: written once, used by the form, the page and the playlist check. */
export const eligible = and(
  eq(videoSubmissions.contextType, "generic"),
  ne(videoSubmissions.source, "whatsapp"),
  inArray(users.role, ["programme_admin", "super_admin"]),
);

/** The video, if it may be a lesson video: what the lesson page needs to show it. */
export async function lessonVideoRow(
  db: Db,
  videoId: string,
): Promise<{ id: string; status: string; hlsMasterKey: string | null; posterKey: string | null } | null> {
  const [row] = await db
    .select({ id: videoSubmissions.id, status: videoSubmissions.status, hlsMasterKey: videoSubmissions.hlsMasterKey, posterKey: videoSubmissions.posterKey })
    .from(videoSubmissions)
    .innerJoin(users, eq(users.id, videoSubmissions.submittedByUserId))
    .where(and(eq(videoSubmissions.id, videoId), eligible))
    .limit(1);
  return row ?? null;
}

/** May `actor` play this video because a lesson she is shown carries it, and it is fit to be one? */
export async function lessonVideoAccess(db: Db, actor: Actor, videoId: string): Promise<boolean> {
  const scope = await rttScope(db, actor);
  const [row] = await db
    .select({ id: rttLessons.id })
    .from(rttLessons)
    .innerJoin(rttModules, eq(rttModules.id, rttLessons.rttModuleId))
    .innerJoin(rttSubjects, eq(rttSubjects.id, rttModules.rttSubjectId))
    .innerJoin(videoSubmissions, eq(videoSubmissions.id, rttLessons.videoId))
    .innerJoin(users, eq(users.id, videoSubmissions.submittedByUserId))
    .where(and(eq(rttLessons.videoId, videoId), eligible, scope.subjectWhere))
    .limit(1);
  return Boolean(row);
}
