// Shared by the phone app's routes for RTT's material (plan F6, F11): what the rights record of a reading's PDF or a
// lesson's video says, and what she may keep. Who is shown what is rttScope's; whether something may be kept is
// learning_media's alone. A record is found by its source: a video by video_submission_id, a PDF by the `files` row of
// its object (lib/workbook/media.ts readingFile makes that row: the readings upload keeps none).
// The refusals and their order: packages/shared/src/api-contracts/app/rtt-media.ts.

import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { files, learningMedia, learningResume, rttLessons, rttModules, rttReadings, rttSubjects, users, videoSubmissions } from "@gml/db/schema";
import type { RttMedia, RttPlayResponse } from "@gml/shared/api-contracts/app/rtt-media";
import { appError } from "@/lib/api-guards";
import { eligible } from "@/lib/rtt/lesson-video";
import { lessonView } from "@/lib/rtt/lesson-view";
import { isReadingFileKey } from "@/lib/rtt/reading-file";
import { rttScope } from "@/lib/rtt/scope";
import { BUCKETS } from "@/lib/video/storage";
import type { Actor, Db } from "@/lib/visibility";
import { offlineCopies } from "./shown";

const RECORD = {
  id: learningMedia.id,
  rights: learningMedia.rightsStatus,
  offline: learningMedia.offlineAllowed,
  captions: learningMedia.captions,
  transcript: learningMedia.transcript,
  updatedAt: learningMedia.updatedAt,
};

export const videoRights = async (tx: Db, videoId: string) => (await tx.select(RECORD).from(learningMedia).where(eq(learningMedia.videoSubmissionId, videoId)))[0];
export const readingRights = async (tx: Db, fileKey: string) =>
  (
    await tx
      .select(RECORD)
      .from(learningMedia)
      .innerJoin(files, eq(files.id, learningMedia.fileId))
      .where(and(eq(files.bucket, BUCKETS.pdfs), eq(files.objectKey, fileKey)))
  )[0];
type Rights = Awaited<ReturnType<typeof videoRights>>;

/** The record's refusal, or null. Without a record, or with one not yet approved, it is shown but never kept. */
export function refusal(r: Rights, keeping: boolean): Response | null {
  if (keeping && (!r || r.rights === "pending")) return appError("not_approved", 403);
  if (r?.rights === "withdrawn") return appError("withdrawn", 403);
  if (keeping && !r!.offline) return appError("offline_not_allowed", 403);
  return null;
}

/** Captions and transcript, of an approved record only. */
export const wordsOf = (r: Rights) =>
  (r?.rights === "approved" ? { captions: r.captions ?? null, transcript: r.transcript ?? null } : { captions: null, transcript: null }) as Pick<RttPlayResponse, "captions" | "transcript">;

/** The video of a lesson she is shown, as the website's lesson page takes it (lib/rtt/lesson-view.ts), or 404. */
export async function lessonVideo(tx: Db, viewer: Actor, lessonId: string) {
  const [of] = await tx
    .select({ subjectId: rttModules.rttSubjectId })
    .from(rttLessons)
    .innerJoin(rttModules, eq(rttModules.id, rttLessons.rttModuleId))
    .where(eq(rttLessons.id, lessonId));
  const view = of && (await lessonView(tx, viewer, of.subjectId, lessonId));
  if (!view?.video) return appError("not_found", 404);
  const [more] = await tx.select({ duration: videoSubmissions.durationSec }).from(videoSubmissions).where(eq(videoSubmissions.id, view.video.id));
  return { videoId: view.video.id, status: view.video.status, key: view.video.hlsMasterKey, duration: more?.duration ?? null, seconds: view.place ?? null };
}

/** What she may keep: the reading PDFs and lesson videos of the subjects she is shown whose record says so. */
export async function keepable(tx: Db, viewer: Actor): Promise<RttMedia[]> {
  const { subjectWhere } = await rttScope(tx, viewer);
  const kept = and(eq(learningMedia.rightsStatus, "approved"), eq(learningMedia.offlineAllowed, true));
  const subject = { subjectId: rttSubjects.id, subjectName: rttSubjects.name };

  const readings = await tx
    .select({ id: learningMedia.id, itemId: rttReadings.id, title: rttReadings.title, ...subject, key: rttReadings.fileKey, bytes: files.sizeBytes, sha256: files.checksumSha256, updatedAt: learningMedia.updatedAt })
    .from(rttReadings)
    .innerJoin(rttSubjects, eq(rttSubjects.id, rttReadings.rttSubjectId))
    .innerJoin(files, and(eq(files.bucket, BUCKETS.pdfs), eq(files.objectKey, rttReadings.fileKey), eq(files.status, "stored"), isNull(files.deletedAt)))
    .innerJoin(learningMedia, and(eq(learningMedia.fileId, files.id), eq(learningMedia.kind, "file"), kept))
    .where(subjectWhere)
    .orderBy(asc(rttSubjects.name), asc(rttReadings.sequence), asc(rttReadings.id));

  const videos = await tx
    .select({ id: learningMedia.id, itemId: rttLessons.id, title: rttLessons.title, ...subject, duration: videoSubmissions.durationSec, seconds: learningResume.seconds, updatedAt: learningMedia.updatedAt })
    .from(rttLessons)
    .innerJoin(rttModules, eq(rttModules.id, rttLessons.rttModuleId))
    .innerJoin(rttSubjects, eq(rttSubjects.id, rttModules.rttSubjectId))
    .innerJoin(videoSubmissions, eq(videoSubmissions.id, rttLessons.videoId))
    .innerJoin(users, eq(users.id, videoSubmissions.submittedByUserId))
    .innerJoin(learningMedia, and(eq(learningMedia.videoSubmissionId, videoSubmissions.id), kept))
    .leftJoin(learningResume, and(eq(learningResume.rttLessonId, rttLessons.id), eq(learningResume.userId, viewer.id)))
    .where(and(eligible, subjectWhere))
    .orderBy(asc(rttSubjects.name), asc(rttModules.sequence), asc(rttLessons.sequence), asc(rttLessons.id));
  const copies = new Map((await offlineCopies(tx, videos.map((v) => v.id))).map((c) => [c.id, { bytes: c.bytes!, sha256: c.sha256! }]));

  const item = { offlineAllowed: true as const };
  return [
    ...readings.flatMap(({ key, bytes, sha256, updatedAt, ...r }) =>
      // The same shape the website's route asks of a key before it reads the object.
      isReadingFileKey(key)
        ? [{ ...item, ...r, kind: "file" as const, item: "reading" as const, download: bytes && sha256 ? { bytes, sha256 } : null, seconds: null, duration: null, revision: updatedAt.toISOString() }]
        : [],
    ),
    ...videos.map(({ updatedAt, ...v }) => ({ ...item, ...v, kind: "video" as const, item: "lesson" as const, download: copies.get(v.id) ?? null, seconds: v.seconds ?? null, revision: updatedAt.toISOString() })),
  ];
}
