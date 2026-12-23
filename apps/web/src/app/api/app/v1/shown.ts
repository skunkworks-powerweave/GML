// Shared by the phone app's routes (spec 174, F3). What she is shown is decided
// in lib/workbook/access.ts; here it is only gathered the way a phone keeps it.

import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@gml/db";
import { learningMedia, workbookActivityVersions, workbookVersionMedia } from "@gml/db/schema";
import { appError } from "@/lib/api-guards";
import { modeOf, participantWork, type Mode } from "@/lib/workbook/access";
import { sha256 } from "@/lib/workbook/curriculum";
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
