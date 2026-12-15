// A lesson's video (rtt_lessons.video_id) and who may play it.
//
// The video is an ordinary `generic` video_submissions row an administrator uploaded through the
// existing pipeline (upload, transcode to HLS, the playlist route). A generic video is private to its
// uploader and administrators (lib/authz.ts), so this is the one added reader: whoever the SAME
// predicate that shows them the lesson's subject (lib/rtt/scope.ts rttScope) -- a teacher of that
// place or one who started the subject, staff for the whole programme, administrators for an inactive
// one. Nothing else grants it: only a `generic` video qualifies, so a lesson that points at a
// mentorship recording, an observation clip or a teach-back opens nothing, and a lesson in another zone
// opens nothing. Taking the link away (clearing video_id) or retiring the subject ends playback at the
// next playlist request. No video list shows it: a teacher meets it only on the lesson page.
//
// Takes the database as a parameter so the behaviour suite can run it.

import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { rttLessons, rttModules, rttSubjects } from "@gml/db/schema";
import type { Actor } from "../visibility";
import { rttScope } from "./scope";

type Db = NodePgDatabase<Record<string, unknown>>;

/** May `actor` play this generic video because a lesson she is shown carries it? */
export async function lessonVideoAccess(db: Db, actor: Actor, videoId: string): Promise<boolean> {
  const scope = await rttScope(db, actor);
  const [row] = await db
    .select({ id: rttLessons.id })
    .from(rttLessons)
    .innerJoin(rttModules, eq(rttModules.id, rttLessons.rttModuleId))
    .innerJoin(rttSubjects, eq(rttSubjects.id, rttModules.rttSubjectId))
    .where(and(eq(rttLessons.videoId, videoId), scope.subjectWhere))
    .limit(1);
  return Boolean(row);
}
