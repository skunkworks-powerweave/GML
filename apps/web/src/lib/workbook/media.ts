// Workbook media (spec 174; plan E4, E5, E6): the rights record of a video, file,
// text or link, its captions, chapters and transcript, the offline permission,
// withdrawal, and what a player is given.
//
// Changing a record is for programme_admin and super_admin only, checked inside
// each function and audited in the same transaction. `mediaForPlayer` is not a
// check: it takes the access that `workbookAccess` has already granted.

import "server-only";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { files, LEARNING_MEDIA_KINDS, learningMedia, rttReadings, users, videoSubmissions } from "@gml/db/schema";
import { BUCKETS } from "@gml/shared/storage/buckets";
import { ADMIN_ROLES } from "@gml/shared/auth/roles";
import { mediaIds, type Text } from "@gml/shared/workbook";
import { toIstDate } from "@/admin/dates";
import { documentRow, objectName, sniffUpload, type DocumentRefusal } from "@/lib/documents";
import { isUuid } from "@/lib/ids";
import { lessonVideoRow } from "@/lib/rtt/lesson-video";
import { isReadingFileKey } from "@/lib/rtt/reading-file";
import { storage } from "@/lib/video/storage";
import { isAdmin, type Actor, type Db } from "../visibility";
import type { WorkbookAccess } from "./access";
import { asAdmin, audit, ids, label, line, refuse, sha256, UNSTORABLE, type AdminResult } from "./curriculum";
import type { Tx } from "./draft";
import { removeUnnamed } from "./files";

export type Cue = { start: number; end: number; text: string };
export type Chapter = { start: number; title: Text };
export type MediaLanguage = "en" | "hi" | "bo";
type Row = typeof learningMedia.$inferSelect;

const MAX_CUES = 5000;
/** One cue; all of one language's cues together are held to the transcript's limit. */
const MAX_CUE_TEXT = 1000;
const MAX_CHAPTERS = 200;
const MAX_TRANSCRIPT = 200_000;
/** The start of a tag, a closing tag or a comment. A lone `<` followed by a space is only a sign. */
const HTML = /<[a-z0-9!/?]/i;

/** Optional text: null when left empty, a refusal when too long or not storable. */
const optional = (v: unknown, max: number) => (v === undefined || v === null || (typeof v === "string" && !v.trim()) ? null : (line(v, max) ?? refuse("invalid")));

/** The record, held for the change. Withdrawn rights are final, so nothing about such a record changes. */
async function locked(tx: Tx, mediaId: string, kind?: Row["kind"]): Promise<Row> {
  ids(mediaId);
  const [row] = await tx.select().from(learningMedia).where(eq(learningMedia.id, mediaId)).for("update");
  if (!row) refuse("not_found");
  if (row.rightsStatus === "withdrawn") refuse("withdrawn");
  if (kind && row.kind !== kind) refuse("wrong_kind");
  return row;
}

const write = (tx: Tx, id: string, values: Partial<typeof learningMedia.$inferInsert>) =>
  tx
    .update(learningMedia)
    .set({ ...values, updatedAt: sql`now()` })
    .where(eq(learningMedia.id, id));

/** Whether two values as stored are the same, whatever the order of their keys. */
const same = (a: unknown, b: unknown) => sha256(a ?? null) === sha256(b ?? null);

// ── adding and rights ───────────────────────────────────────────────────────

/**
 * A rights record, pending. A video is one that may be a lesson video and is
 * ready; a file is a stored learning PDF of an administrator, never a consent
 * form or somebody's attempt. One record for each, for ever.
 */
export function addMedia(
  db: Db,
  actor: Actor,
  input: {
    kind: string;
    title: string;
    attribution?: string;
    licence?: string;
    rightsNote?: string;
    videoSubmissionId?: string;
    fileId?: string;
  },
) {
  return asAdmin(db, actor, async (tx) => {
    const kind = (LEARNING_MEDIA_KINDS as readonly string[]).includes(input.kind) ? input.kind : refuse("invalid");
    const source = { videoSubmissionId: input.videoSubmissionId ?? null, fileId: input.fileId ?? null };
    if ((kind === "video") !== isUuid(source.videoSubmissionId) || (kind === "file") !== isUuid(source.fileId)) refuse("invalid");
    if ((kind !== "video" && source.videoSubmissionId !== null) || (kind !== "file" && source.fileId !== null)) refuse("invalid");
    const values = {
      kind,
      title: line(input.title, 200) ?? refuse("invalid"),
      attribution: optional(input.attribution, 500),
      licence: optional(input.licence, 200),
      rightsNote: optional(input.rightsNote, 2000),
      ...source,
    };
    if (source.videoSubmissionId) {
      const video = await lessonVideoRow(tx as unknown as Db, source.videoSubmissionId);
      if (video?.status !== "ready") refuse("bad_source");
    }
    if (source.fileId) {
      const [file] = await tx
        .select({ id: files.id })
        .from(files)
        .innerJoin(users, eq(users.id, files.ownerUserId))
        .where(
          and(
            eq(files.id, source.fileId),
            eq(files.bucket, BUCKETS.pdfs),
            eq(files.kind, "pdf"),
            eq(files.status, "stored"),
            isNull(files.deletedAt),
            inArray(users.role, [...ADMIN_ROLES]),
          ),
        );
      if (!file) refuse("bad_source");
    }
    const [row] = await tx.insert(learningMedia).values(values).onConflictDoNothing().returning({ id: learningMedia.id });
    if (!row) {
      const [had] = await tx
        .select({ id: learningMedia.id, status: learningMedia.rightsStatus })
        .from(learningMedia)
        .where(
          or(
            source.videoSubmissionId ? eq(learningMedia.videoSubmissionId, source.videoSubmissionId) : undefined,
            source.fileId ? eq(learningMedia.fileId, source.fileId) : undefined,
          ),
        );
      refuse(had?.status === "withdrawn" ? "withdrawn" : "already_recorded", { mediaId: had?.id });
    }
    await audit(tx, actor, "media_added", "learning_media", row.id, {
      kind,
      ...(source.videoSubmissionId ? { videoSubmissionId: source.videoSubmissionId } : {}),
      ...(source.fileId ? { fileId: source.fileId } : {}),
    });
    return { mediaId: row.id };
  });
}

/**
 * The `files` row of an RTT reading's PDF, for its rights record. The upload of a reading keeps none, and a record names
 * its file by id, so the row is made for the stored object the first time, with its size and checksum. A replaced PDF
 * has a new key, and so no record.
 */
export async function readingFile(db: Db, actor: Actor, readingId: string): Promise<AdminResult<{ fileId: string }>> {
  if (!isAdmin(actor)) return { ok: false, error: "forbidden" };
  const bad = { ok: false, error: "bad_source" } as const;
  if (!isUuid(readingId)) return bad;
  const [reading] = await db.select({ title: rttReadings.title, key: rttReadings.fileKey }).from(rttReadings).where(eq(rttReadings.id, readingId));
  if (!reading || !isReadingFileKey(reading.key)) return bad;
  const key = reading.key;
  const row = () => db.select({ id: files.id }).from(files).where(and(eq(files.bucket, BUCKETS.pdfs), eq(files.objectKey, key)));
  let [file] = await row();
  if (!file) {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await new Response((await storage.stream(BUCKETS.pdfs, key)).body).arrayBuffer());
    } catch {
      return bad;
    }
    // Two at the same moment make one: bucket and key are unique.
    await db.insert(files).values({ ...documentRow(key, "application/pdf", bytes, `${reading.title}.pdf`, actor.id), bucket: BUCKETS.pdfs, kind: "pdf" }).onConflictDoNothing();
    [file] = await row();
  }
  return { ok: true, fileId: file!.id };
}

/**
 * A picture or a PDF an administrator hands in: the stored file and its rights record, pending, in one step. The type is
 * read from the bytes, and a photo that still says where it was taken is refused.
 */
export async function uploadMedia(
  db: Db,
  actor: Actor,
  input: { bytes: Uint8Array; filename: string | null; title: string; attribution?: string; licence?: string; rightsNote?: string },
): Promise<AdminResult<{ mediaId: string }> | { ok: false; error: DocumentRefusal | "location" | "storage" }> {
  if (!isAdmin(actor)) return { ok: false, error: "forbidden" };
  const sniffed = sniffUpload(input.bytes);
  if ("refused" in sniffed) return { ok: false, error: sniffed.refused };
  const key = `workbook/${objectName(sniffed.type)}`;
  try {
    await storage.put(BUCKETS.documents, key, input.bytes, sniffed.type);
  } catch (err) {
    console.error("[workbook] storage refused a media file", err);
    return { ok: false, error: "storage" };
  }
  let kept = false;
  try {
    const result = await asAdmin(db, actor, async (tx) => {
      const values = {
        title: line(input.title, 200) ?? refuse("invalid"),
        attribution: optional(input.attribution, 500),
        licence: optional(input.licence, 200),
        rightsNote: optional(input.rightsNote, 2000),
      };
      const [file] = await tx.insert(files).values(documentRow(key, sniffed.type, input.bytes, input.filename, actor.id)).returning({ id: files.id });
      const [row] = await tx.insert(learningMedia).values({ kind: "file", fileId: file!.id, ...values }).returning({ id: learningMedia.id });
      await audit(tx, actor, "media_added", "learning_media", row!.id, { kind: "file", fileId: file!.id, type: sniffed.type, bytes: input.bytes.byteLength });
      return { mediaId: row!.id };
    });
    kept = result.ok;
    return result;
  } finally {
    if (!kept) await removeUnnamed(db, key);
  }
}

export function approveMedia(db: Db, actor: Actor, input: { mediaId: string; licence: string; attribution: string; rightsNote?: string }) {
  return asAdmin(db, actor, async (tx) => {
    const was = await locked(tx, input.mediaId);
    const values = {
      rightsStatus: "approved",
      licence: line(input.licence, 200) ?? refuse("invalid"),
      attribution: line(input.attribution, 500) ?? refuse("invalid"),
      rightsNote: input.rightsNote === undefined ? was.rightsNote : optional(input.rightsNote, 2000),
    };
    const changed = (Object.keys(values) as (keyof typeof values)[]).filter((k) => was[k] !== values[k]);
    if (!changed.length) return { changed: false };
    await write(tx, was.id, values);
    // A change of an approved record says which fields, by name.
    await audit(tx, actor, "media_rights_approved", "learning_media", was.id, { kind: was.kind, ...(was.rightsStatus === "approved" ? { changed } : {}) });
    return { changed: true };
  });
}

/** May it be kept on a phone? Only with approved rights. */
export function setOffline(db: Db, actor: Actor, input: { mediaId: string; allowed: boolean }) {
  return asAdmin(db, actor, async (tx) => {
    if (typeof input.allowed !== "boolean") refuse("invalid");
    const was = await locked(tx, input.mediaId);
    if (input.allowed && was.rightsStatus !== "approved") refuse("not_approved");
    if (was.offlineAllowed === input.allowed) return { changed: false };
    await write(tx, was.id, { offlineAllowed: input.allowed });
    await audit(tx, actor, "media_offline_changed", "learning_media", was.id, { offlineAllowed: input.allowed });
    return { changed: true };
  });
}

/** Final: it is refused from now on in every version, old and new. Title, source and date stay. */
export function withdrawMedia(db: Db, actor: Actor, input: { mediaId: string; reason: string }) {
  return asAdmin(db, actor, async (tx) => {
    const reason = line(input.reason, 240) ?? refuse("reason_required");
    ids(input.mediaId);
    const [was] = await tx.select().from(learningMedia).where(eq(learningMedia.id, input.mediaId)).for("update");
    if (!was) refuse("not_found");
    if (was.rightsStatus === "withdrawn") return { changed: false };
    await write(tx, was.id, { rightsStatus: "withdrawn", withdrawnAt: new Date(), withdrawnReason: reason, offlineAllowed: false, offlineFileId: null });
    await audit(tx, actor, "media_withdrawn", "learning_media", was.id, { kind: was.kind });
    return { changed: true };
  });
}

// ── captions, chapters, transcript (videos) ─────────────────────────────────

const STAMP = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", nbsp: "\u00a0", lrm: "\u200e", rlm: "\u200f" };

function secondsOf(stamp: string): number | null {
  const m = STAMP.exec(stamp);
  return m ? ((Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(m[4])) / 1000 : null;
}

/** The cues of a WebVTT file as plain text; null when it is not one. Cue settings, notes and styles are dropped. */
export function parseVtt(source: string): Cue[] | null {
  const blocks = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/);
  // A header with a timing in it is a cue that the blank line was forgotten before.
  if (!/^WEBVTT(?:[ \t\n]|$)/.test(blocks[0]!) || blocks[0]!.includes("-->")) return null;
  const cues: Cue[] = [];
  for (const block of blocks.slice(1)) {
    const lines = block.split("\n").filter((l) => l !== "");
    if (!lines.length || /^(NOTE|STYLE|REGION)(?:[ \t]|$)/.test(lines[0]!)) continue;
    const at = lines[0]!.includes("-->") ? 0 : 1; // an identifier may come first
    const timing = /^\s*(\S+)[ \t]+-->[ \t]+(\S+)/.exec(lines[at] ?? "");
    const [start, end] = [secondsOf(timing?.[1] ?? ""), secondsOf(timing?.[2] ?? "")];
    if (start === null || end === null) return null;
    const text = lines
      .slice(at + 1)
      .join("\n")
      .replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (_, e: string) => ENTITIES[e]!);
    cues.push({ start, end, text });
  }
  return cues;
}

const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** Times in order and inside the video, words present, no markup. */
function checkedCues(raw: unknown, duration: number | null): Cue[] {
  if (!Array.isArray(raw)) refuse("invalid");
  if (raw.length > MAX_CUES) refuse("too_large");
  let last = 0;
  let total = 0;
  return raw.map((c: Partial<Cue> | null) => {
    const { start, end, text } = c ?? {};
    if (!isTime(start) || !isTime(end) || end <= start || start < last || (duration !== null && start > duration)) refuse("bad_times");
    if (typeof text !== "string" || !text.trim() || text.includes("-->")) refuse("bad_captions");
    total += text.length;
    if (text.length > MAX_CUE_TEXT || total > MAX_TRANSCRIPT) refuse("too_large");
    if (UNSTORABLE.test(text)) refuse("invalid");
    if (HTML.test(text)) refuse("html");
    last = start;
    return { start, end, text };
  });
}

const languageOf = (v: unknown) => (v === "en" || v === "hi" || v === "bo" ? v : refuse("invalid"));

async function durationOf(tx: Tx, videoSubmissionId: string): Promise<number | null> {
  const [row] = await tx.select({ seconds: videoSubmissions.durationSec }).from(videoSubmissions).where(eq(videoSubmissions.id, videoSubmissionId));
  return row?.seconds ?? null;
}

/** A by-language value with one language set, or removed by `undefined`; null when none is left. */
function withLanguage<T>(all: unknown, language: MediaLanguage, value: T | undefined): Record<string, T> | null {
  const next = { ...((all ?? {}) as Record<string, T>) };
  if (value === undefined) delete next[language];
  else next[language] = value;
  return Object.keys(next).length ? next : null;
}

/** One language's captions, from a WebVTT file or as cues. An empty list takes the language away. */
export function setCaptions(db: Db, actor: Actor, input: { mediaId: string; language: MediaLanguage; vtt?: string; cues?: Cue[] }) {
  return asAdmin(db, actor, async (tx) => {
    const language = languageOf(input.language);
    if ((input.vtt === undefined) === (input.cues === undefined)) refuse("invalid");
    const was = await locked(tx, input.mediaId, "video");
    const raw = input.vtt === undefined ? input.cues : ((typeof input.vtt === "string" ? parseVtt(input.vtt) : null) ?? refuse("bad_captions"));
    const cues = checkedCues(raw, await durationOf(tx, was.videoSubmissionId!));
    const captions = withLanguage(was.captions, language, cues.length ? cues : undefined);
    if (same(captions, was.captions)) return { changed: false, cues: cues.length };
    await write(tx, was.id, { captions });
    await audit(tx, actor, "media_captions_changed", "learning_media", was.id, { language, cues: cues.length });
    return { changed: true, cues: cues.length };
  });
}

export function setChapters(db: Db, actor: Actor, input: { mediaId: string; chapters: Chapter[] }) {
  return asAdmin(db, actor, async (tx) => {
    const was = await locked(tx, input.mediaId, "video");
    const raw: unknown = input.chapters;
    if (!Array.isArray(raw)) refuse("invalid");
    if (raw.length > MAX_CHAPTERS) refuse("too_large");
    const duration = await durationOf(tx, was.videoSubmissionId!);
    let last = -1;
    const chapters = raw.map((c: Partial<Chapter> | null) => {
      const start = c?.start;
      const title = label(200).safeParse(c?.title);
      if (!isTime(start) || start <= last || (duration !== null && start > duration)) refuse("bad_times");
      if (!title.success) refuse("invalid");
      if (Object.values(title.data).some((t) => HTML.test(t))) refuse("html");
      last = start;
      return { start, title: title.data };
    });
    const next = chapters.length ? chapters : null;
    if (same(next, was.chapters)) return { changed: false };
    await write(tx, was.id, { chapters: next });
    await audit(tx, actor, "media_chapters_changed", "learning_media", was.id, { chapters: chapters.length });
    return { changed: true };
  });
}

/** One language's transcript, plain text. An empty one takes the language away. */
export function setTranscript(db: Db, actor: Actor, input: { mediaId: string; language: MediaLanguage; text: string }) {
  return asAdmin(db, actor, async (tx) => {
    const language = languageOf(input.language);
    if (typeof input.text !== "string" || UNSTORABLE.test(input.text)) refuse("invalid");
    const text = input.text.trim();
    if (text.length > MAX_TRANSCRIPT) refuse("too_large");
    if (HTML.test(text)) refuse("html");
    const was = await locked(tx, input.mediaId, "video");
    const transcript = withLanguage(was.transcript, language, text || undefined);
    if (same(transcript, was.transcript)) return { changed: false };
    await write(tx, was.id, { transcript });
    await audit(tx, actor, "media_transcript_changed", "learning_media", was.id, { language });
    return { changed: true };
  });
}

// ── what a player is given ──────────────────────────────────────────────────

export type PlayerMedia = { id: string; kind: string; title: string; attribution: string | null } & (
  | {
      available: true;
      licence: string | null;
      videoSubmissionId: string | null;
      fileId: string | null;
      offlineAllowed: boolean;
      captions: Partial<Record<MediaLanguage, Cue[]>> | null;
      chapters: Chapter[] | null;
      transcript: Partial<Record<MediaLanguage, string>> | null;
    }
  /** Its title and source stay, so that the page can say what was there. */
  | { available: false; withdrawnOn: string | null }
);

/**
 * The media of the version she sees. `access` comes from `workbookAccess`; one
 * that shows only her own work names no media. An id is not a permission: the
 * video and file routes check again.
 */
export async function mediaForPlayer(db: Db, access: Pick<WorkbookAccess, "version">): Promise<PlayerMedia[]> {
  const wanted = mediaIds(access.version.definition);
  if (!wanted.length) return [];
  const rows = await db.select().from(learningMedia).where(inArray(learningMedia.id, wanted));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return wanted.flatMap((id): PlayerMedia[] => {
    const r = byId.get(id);
    if (!r) return [];
    const head = { id: r.id, kind: r.kind, title: r.title, attribution: r.attribution };
    if (r.rightsStatus !== "approved") return [{ ...head, available: false, withdrawnOn: r.withdrawnAt ? toIstDate(r.withdrawnAt) : null }];
    const { licence, videoSubmissionId, fileId, offlineAllowed } = r;
    return [
      {
        ...head,
        available: true,
        licence,
        videoSubmissionId,
        fileId,
        offlineAllowed,
        captions: r.captions as Partial<Record<MediaLanguage, Cue[]>> | null,
        chapters: r.chapters as Chapter[] | null,
        transcript: r.transcript as Partial<Record<MediaLanguage, string>> | null,
      },
    ];
  });
}
