// What one RTT lesson shows: read here for the website's lesson page
// (/rtt/subject/[id]/lesson/[lessonId]) and the phone app's route, so that both
// follow one rule. Nothing is signed here: the page signs its own poster.
//
// Takes the database as a parameter so the behaviour suite can run it.

import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { learningResume, rttSubjects } from "@gml/db/schema";
import { lessonNeighbours, moduleCounts, subjectLessons } from "@/lib/learning/progress";
import { lessonVideoRow } from "@/lib/rtt/lesson-video";
import { doneItems } from "@/lib/rtt/progress";
import { rttScope } from "@/lib/rtt/scope";
import type { Actor } from "@/lib/visibility";

type Db = NodePgDatabase<Record<string, unknown>>;

/**
 * The lesson in its subject, or null: the subject is not one `viewer` is shown
 * (the same rttScope predicate as the subject page), or the lesson is not that
 * subject's -- a lesson id pasted under another subject is no way round it.
 */
export async function lessonView(db: Db, viewer: Actor, subjectId: string, lessonId: string) {
  const scope = await rttScope(db, viewer);
  const [subject] = await db
    .select({ id: rttSubjects.id, name: rttSubjects.name })
    .from(rttSubjects)
    .where(and(eq(rttSubjects.id, subjectId), scope.subjectWhere))
    .limit(1);
  if (!subject) return null;

  const lessons = await subjectLessons(db, subjectId);
  const nav = lessonNeighbours(lessons, lessonId);
  if (!nav) return null;
  const lesson = lessons[nav.index]!;
  const done = await doneItems(db, viewer.id, lessons.map((l) => l.id), []);
  const counts = moduleCounts(lessons, done.lessons);
  const here = counts.get(lesson.moduleId) ?? { done: 0, total: 0 };

  // Its video, if one is attached and fit to be a lesson's (the rule lessonVideoAccess applies to the
  // playlist): a link to any other kind of recording shows as "not available" and never plays.
  const video = lesson.videoId ? await lessonVideoRow(db, lesson.videoId) : null;

  // Where she was in it, on any device.
  const [resume] = await db
    .select({ seconds: learningResume.seconds })
    .from(learningResume)
    .where(and(eq(learningResume.userId, viewer.id), eq(learningResume.rttLessonId, lesson.id)))
    .limit(1);

  return { scope, subject, lessons, nav, lesson, done, here, video, place: resume?.seconds };
}

/**
 * Changes exactly when the lesson's title, text or linked video does, so that a
 * phone fetches only those lessons again. Order, names around it and ticks are
 * in the subject's answer, which it asks for every time.
 * Raise the number when the form of a lesson's answer changes.
 */
export const lessonHash = (l: { title: string; bodyMd: string | null; videoId: string | null }) =>
  createHash("sha256")
    .update(JSON.stringify([1, l.title, l.bodyMd, l.videoId]))
    .digest("hex");
