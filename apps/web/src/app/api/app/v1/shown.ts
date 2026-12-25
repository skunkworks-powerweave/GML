// Shared by the phone app's routes (spec 174, F3). What she is shown is decided
// in lib/workbook/access.ts; here it is only gathered the way a phone keeps it.

import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull, like, or } from "drizzle-orm";
import { db } from "@gml/db";
import { assignmentSubmissionFiles, cohorts, files, learningMedia, programmeEnrolments, programmes, workbookActivityVersions, workbookVersionMedia } from "@gml/db/schema";
import type { BootstrapResponse } from "@gml/shared/api-contracts/app/bootstrap";
import { appError } from "@/lib/api-guards";
import { workbookVideoAccess } from "@/lib/authz";
import { appOfflineDays } from "@/lib/env";
import { modeOf, myEnrolmentIds, participantWork, type Mode } from "@/lib/workbook/access";
import { sha256 } from "@/lib/workbook/curriculum";
import { attemptFiles, type Upload } from "@/lib/workbook/files";
import { myNotes } from "@/lib/workbook/notes";
import { BUCKETS } from "@/lib/video/storage";
import { workbookHome } from "@/lib/workbook/state";
import type { Db } from "@/lib/visibility";

/** All reads of one answer see the database at one moment: a revision and the text it belongs to never come from two. */
export const snapshot = <T>(read: (tx: Db) => Promise<T>): Promise<T> =>
  db.transaction((tx) => read(tx as unknown as Db), { isolationLevel: "repeatable read", accessMode: "read only" });

/** Run a route; what fails unexpectedly is a 503, which the phone tries again. The log says what failed, never the values. */
export async function answered(route: string, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    const cause = (err as { cause?: unknown }).cause ?? err; // drizzle's own message carries the query's values
    console.error(`[app-api] ${route} failed:`, cause instanceof Error ? cause.message : typeof cause);
    return appError("unavailable", 503);
  }
}

/** Her activities with what she may do in each: every enrolment, whatever she may at least see her own work of. */
export async function shownWork(tx: Db, userId: string) {
  return (await participantWork(tx, userId)).flatMap((work) => {
    const mode = modeOf(work);
    return mode ? [{ work, mode }] : [];
  });
}

/** Raise it when the answer of versions/{id} changes its form: a phone keeps an activity until its hash changes. */
const FORM = 1;

/**
 * For each version: the media it names, and the hash of what versions/{id} says
 * about it. A published definition never changes; its media records do, and an
 * enrolment that has ended ("own") is given less. All three are in the hash.
 */
export async function versionFacts(tx: Db, versionIds: string[]) {
  const wanted = [...new Set(versionIds)];
  if (!wanted.length) return new Map<string, never>();
  const versions = await tx
    .select({ id: workbookActivityVersions.id, content: workbookActivityVersions.contentSha256 })
    .from(workbookActivityVersions)
    .where(inArray(workbookActivityVersions.id, wanted));
  const media = await tx
    .select({
      versionId: workbookVersionMedia.versionId,
      id: learningMedia.id,
      kind: learningMedia.kind,
      rightsStatus: learningMedia.rightsStatus,
      offlineAllowed: learningMedia.offlineAllowed,
      updatedAt: learningMedia.updatedAt,
    })
    .from(workbookVersionMedia)
    .innerJoin(learningMedia, eq(learningMedia.id, workbookVersionMedia.mediaId))
    .where(inArray(workbookVersionMedia.versionId, wanted))
    .orderBy(asc(learningMedia.id));
  return new Map(
    versions.map(({ id, content }) => {
      const mine = media.filter((m) => m.versionId === id);
      const records = mine.map((m) => [m.id, m.rightsStatus, m.offlineAllowed, m.updatedAt.toISOString()]);
      return [id, { media: mine, hash: (mode: Mode) => sha256([FORM, content, mode === "own", records]) }] as const;
    }),
  );
}

/**
 * The files a phone may fetch of these videos (made by the worker, plan F11):
 * the record still says it may be kept, and the file's own row still says it is
 * there. Both are looked at every time.
 */
export const offlineCopies = (tx: Db, mediaIds: string[]) =>
  tx
    .select({ id: learningMedia.id, key: files.objectKey, bytes: files.sizeBytes, sha256: files.checksumSha256 })
    .from(learningMedia)
    .innerJoin(files, and(eq(files.id, learningMedia.offlineFileId), eq(files.kind, "video_offline"), eq(files.status, "stored"), isNull(files.deletedAt)))
    .where(and(inArray(learningMedia.id, mediaIds), eq(learningMedia.rightsStatus, "approved"), eq(learningMedia.offlineAllowed, true)));

/**
 * The pictures and PDFs a phone may keep of these media: the record says so, and the stored file has its size and
 * checksum.
 */
export const keptFiles = (tx: Db, mediaIds: string[]) =>
  tx
    .select({ id: learningMedia.id, bytes: files.sizeBytes, sha256: files.checksumSha256 })
    .from(learningMedia)
    .innerJoin(
      files,
      and(
        eq(files.id, learningMedia.fileId),
        eq(files.status, "stored"),
        isNull(files.deletedAt),
        inArray(files.bucket, [BUCKETS.documents, BUCKETS.pdfs]),
        or(like(files.mimeType, "image/%"), eq(files.mimeType, "application/pdf")),
        isNotNull(files.sizeBytes),
        isNotNull(files.checksumSha256),
      ),
    )
    .where(and(inArray(learningMedia.id, mediaIds), eq(learningMedia.kind, "file"), eq(learningMedia.rightsStatus, "approved"), eq(learningMedia.offlineAllowed, true)));

/**
 * The video behind a media id of what she may read now, or the refusal, in the order of api-contracts/app/media.ts.
 * `keeping`: to keep it, so what is online only is refused too.
 */
export async function videoOf(tx: Db, userId: string, mediaId: string, keeping: boolean): Promise<string | Response> {
  const versions = (await shownWork(tx, userId)).filter((s) => s.mode !== "own").map((s) => s.work.versionId);
  const [media] = versions.length
    ? await tx
        .select({ rights: learningMedia.rightsStatus, offlineAllowed: learningMedia.offlineAllowed, videoId: learningMedia.videoSubmissionId })
        .from(learningMedia)
        .innerJoin(workbookVersionMedia, eq(workbookVersionMedia.mediaId, learningMedia.id))
        .where(and(eq(learningMedia.id, mediaId), eq(learningMedia.kind, "video"), inArray(workbookVersionMedia.versionId, versions)))
        .limit(1)
    : [];
  if (!media?.videoId) return appError("not_found", 404);
  if (media.rights !== "approved") return appError(media.rights === "withdrawn" ? "withdrawn" : "not_approved", 403);
  if (keeping && !media.offlineAllowed) return appError("offline_not_allowed", 403);
  // The rule that plays it on the website has the last word: a video no longer fit to be material is nobody's.
  if (!(await workbookVideoAccess(tx, userId, media.videoId))) return appError("not_found", 404);
  return media.videoId;
}

// ── what bootstrap and the sync both say ────────────────────────────────────

const DAY_MS = 86_400_000;
export const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
/** Until then the phone may show what it holds without contact with the server. */
export const offlineUntil = (now: Date) => new Date(now.getTime() + appOfflineDays() * DAY_MS).toISOString();

type Module = NonNullable<BootstrapResponse["enrolments"][number]["workbook"]>["modules"][number];
type Activity = Module["activities"][number];
type Shown = Awaited<ReturnType<typeof shownWork>>[number];

/** The files of her latest attempts, by attempt. Work sent back keeps its own; the next attempt starts without. */
async function uploadsOf(tx: Db, shown: Shown[]) {
  const latest = shown.flatMap(({ work }) => {
    const last = work.attempts.at(-1);
    return last && last.status !== "changes_requested" ? [last.id] : [];
  });
  // Most attempts have none: one question says which have.
  const some = latest.length
    ? await tx.selectDistinct({ id: assignmentSubmissionFiles.submissionId }).from(assignmentSubmissionFiles).where(inArray(assignmentSubmissionFiles.submissionId, latest))
    : [];
  const uploads = new Map<string, Upload[]>();
  for (const { id } of some) uploads.set(id, await attemptFiles(tx, id));
  return uploads;
}

function workOf({ work: { attempts, progress } }: Shown, uploads: Map<string, Upload[]>): Activity["work"] {
  const latest = attempts.at(-1);
  return {
    attempt: latest?.attempt ?? 0,
    status: latest?.status ?? null,
    revision: latest?.status === "draft" ? latest.revision : 0,
    answers: (latest?.answers ?? {}) as NonNullable<Activity["work"]>["answers"],
    submittedAt: iso(latest?.submittedAt),
    feedback: attempts.findLast((a) => a.feedback)?.feedback ?? null,
    progressRevision: progress?.revision ?? 0,
    parts: (progress?.parts ?? []) as string[],
    resume: (progress?.resume ?? {}) as NonNullable<Activity["work"]>["resume"],
    startedAt: iso(progress?.startedAt),
    doneAt: iso(progress?.doneAt),
    files: (latest && uploads.get(latest.id)) ?? [],
  };
}

/** Her enrolments with their modules, activities and her own work, and the media of what she may read. */
export async function learningOf(tx: Db, userId: string): Promise<Pick<BootstrapResponse, "enrolments" | "media">> {
  const enrolments = await tx
    .select({ id: programmeEnrolments.id, programmeName: programmes.name, cohortLabel: cohorts.label, status: programmeEnrolments.status })
    .from(programmeEnrolments)
    .innerJoin(programmes, eq(programmes.id, programmeEnrolments.programmeId))
    .innerJoin(cohorts, eq(cohorts.id, programmeEnrolments.cohortId))
    .where(inArray(programmeEnrolments.id, myEnrolmentIds(userId)))
    .orderBy(asc(programmeEnrolments.enrolledOn), asc(programmeEnrolments.id));
  const home = await workbookHome(tx, userId);
  const shown = await shownWork(tx, userId);
  const facts = await versionFacts(tx, shown.map((s) => s.work.versionId));
  const uploads = await uploadsOf(tx, shown);

  const activityOf = (enrolmentId: string, a: (typeof home)["enrolments"][number]["modules"][number]["activities"][number]): Activity => {
    // The app's contract has no paper date: it shows "done" (cycle 1, P7b).
    const { activityId, versionId, title, reviewed, paperOn: _, ...rest } = a;
    const mine = shown.find((s) => s.work.enrolment.id === enrolmentId && s.work.activity.id === activityId);
    const version = facts.get(versionId);
    return {
      ...rest,
      id: activityId,
      title,
      reviewed,
      donePolicy: a.donePolicy as Activity["donePolicy"],
      sessionPhase: a.sessionPhase as Activity["sessionPhase"],
      opensAt: iso(a.opensAt),
      mode: mine?.mode ?? null,
      // Not open yet: its title and its day only, as on the website.
      version: mine && version ? { id: versionId, hash: version.hash(mine.mode), media: version.media.map((m) => m.id) } : null,
      work: mine ? workOf(mine, uploads) : null,
    };
  };

  const readable = new Set(shown.filter((s) => s.mode !== "own").map((s) => s.work.versionId));
  const media = new Map([...facts].flatMap(([versionId, v]) => (readable.has(versionId) ? v.media.map((m) => [m.id, m] as const) : [])));
  const ids = [...media.keys()];
  const copies = new Map([...(await offlineCopies(tx, ids)), ...(await keptFiles(tx, ids))].map((c) => [c.id, { bytes: c.bytes!, sha256: c.sha256! }]));

  return {
    enrolments: enrolments.map((e) => {
      const workbook = home.enrolments.find((h) => h.enrolmentId === e.id);
      return {
        ...e,
        workbook: workbook
          ? {
              current: workbook.current,
              next: workbook.next,
              added: workbook.added,
              modules: workbook.modules.map(({ moduleId, activities, ...m }) => ({ ...m, id: moduleId, activities: activities.map((a) => activityOf(e.id, a)) })),
            }
          : null,
      };
    }),
    media: [...media.values()].map((m) => ({ id: m.id, kind: m.kind, offlineAllowed: m.offlineAllowed, download: copies.get(m.id) ?? null })),
  };
}

/** Her private notes: the author only. */
export const notesOf = async (tx: Db, userId: string): Promise<BootstrapResponse["notes"]> =>
  (await myNotes(tx, userId)).map((n) => ({
    id: n.id,
    enrolmentId: n.enrolmentId,
    activityId: n.activityId,
    blockId: n.blockId,
    body: n.body,
    revision: n.revision,
    updatedAt: n.updatedAt.toISOString(),
  }));
