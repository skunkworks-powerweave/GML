"use server";

// The administrator's changes to the workbook, as plain form posts (spec 174): the result comes back as ?notice= or
// ?error= on the page. The role is checked here and again inside every lib/workbook function, which also checks
// each id. Where to go back to is built here from ids, never from a posted address.

import { and, eq, isNull, ne } from "drizzle-orm";
import { db } from "@gml/db";
import { learningMedia } from "@gml/db/schema";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { archiveActivity, archiveModule } from "@/lib/workbook/curriculum";
import { addMedia, approveMedia, readingFile, setCaptions, setChapters, setOffline, setTranscript, withdrawMedia, type MediaLanguage } from "@/lib/workbook/media";
import { filterQuery, progressFilter } from "@/lib/workbook/metrics";
import { publishVersion } from "@/lib/workbook/publish";
import { exempt, releaseActivity, removeExemption, reopenRelease, stopRelease, updateRelease, useVersion as giveVersion, removePaper, confirmPaper } from "@/lib/workbook/release";
import { parseChapters } from "./chapters";
import { back } from "./ui";

const BASE = "/admin/programmes/workbook";

const text = (fd: FormData, k: string) => (typeof fd.get(k) === "string" ? (fd.get(k) as string) : "");
const flag = (v: string) => (v === "yes" ? true : v === "no" ? false : (v as unknown as boolean));

async function admin() {
  const session = await requireRole(["programme_admin", "super_admin"]);
  return { id: session.user.id, role: session.user.role };
}

const activityPath = (fd: FormData) => {
  const id = text(fd, "activityId");
  return isUuid(id) ? `${BASE}/${id}` : BASE;
};

export async function archiveModuleAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const archived = text(fd, "archived") === "yes";
  back(BASE, await archiveModule(db, actor, { moduleId: text(fd, "moduleId"), archived }), archived ? "archived" : "restored");
}

export async function archiveActivityAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const archived = text(fd, "archived") === "yes";
  back(activityPath(fd), await archiveActivity(db, actor, { activityId: text(fd, "activityId"), archived }), archived ? "archived" : "restored");
}

export async function publishAction(fd: FormData): Promise<void> {
  const actor = await admin();
  back(activityPath(fd), await publishVersion(db, actor, { activityId: text(fd, "activityId"), note: text(fd, "note"), seen: text(fd, "seen") }), "published");
}

export async function releaseAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const result = await releaseActivity(db, actor, {
    activityId: text(fd, "activityId"),
    versionId: text(fd, "versionId"),
    cohortId: text(fd, "cohortId"),
    required: flag(text(fd, "required")),
    donePolicy: text(fd, "donePolicy"),
    opensAt: text(fd, "opensAt") || null,
    dueOn: text(fd, "dueOn") || null,
    reason: text(fd, "reason"),
  });
  back(activityPath(fd), result, "released", "#releases");
}

export async function updateReleaseAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const result = await updateRelease(db, actor, {
    releaseId: text(fd, "releaseId"),
    required: fd.has("required") ? flag(text(fd, "required")) : undefined,
    donePolicy: text(fd, "donePolicy") || undefined,
    opensAt: text(fd, "opensAt") || undefined,
    dueOn: fd.has("dueOn") ? text(fd, "dueOn") || null : undefined,
    reason: text(fd, "reason"),
  });
  back(activityPath(fd), result, "updated", "#releases");
}

export async function useVersionAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const result = await giveVersion(db, actor, { releaseId: text(fd, "releaseId"), versionId: text(fd, "versionId"), apply: true });
  back(activityPath(fd), result, "moved", "#releases");
}

export async function stopAction(fd: FormData): Promise<void> {
  const actor = await admin();
  back(activityPath(fd), await stopRelease(db, actor, { releaseId: text(fd, "releaseId") }), "stopped", "#releases");
}

export async function reopenAction(fd: FormData): Promise<void> {
  const actor = await admin();
  back(activityPath(fd), await reopenRelease(db, actor, { releaseId: text(fd, "releaseId") }), "reopened", "#releases");
}

/** The progress page with the filters it was posted from. */
const progressPath = (fd: FormData) => {
  const { filter } = progressFilter({ cohort: text(fd, "cohort"), module: text(fd, "module"), district: text(fd, "district"), zone: text(fd, "zone") });
  const query = filterQuery(filter).toString();
  return `${BASE}/progress${query ? `?${query}` : ""}`;
};

export async function exemptAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const result = await exempt(db, actor, { enrolmentId: text(fd, "enrolmentId"), activityId: text(fd, "activityId"), reason: text(fd, "reason") });
  back(progressPath(fd), result, "exempted", "#people");
}

export async function removeExemptionAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const result = await removeExemption(db, actor, { enrolmentId: text(fd, "enrolmentId"), activityId: text(fd, "activityId") });
  back(progressPath(fd), result, "unexempted", "#people");
}

/** The paper card of the person the form was posted from. */
const paperPath = (fd: FormData) => {
  const url = new URL(progressPath(fd), "http://x");
  if (isUuid(text(fd, "enrolmentId"))) url.searchParams.set("person", text(fd, "enrolmentId"));
  return `${url.pathname}${url.search}`;
};

export async function confirmPaperAction(fd: FormData): Promise<void> {
  const actor = await admin();
  // "I have seen the finished work on paper", ticked by the person confirming: asked here, not only by the page.
  const result =
    text(fd, "seen") === "on"
      ? await confirmPaper(db, actor, { enrolmentId: text(fd, "enrolmentId"), activityIds: fd.getAll("activityId").map(String) })
      : ({ ok: false, error: "not_seen" } as const);
  const said = result.ok ? { ok: true as const, changed: result.changed > 0 } : result;
  back(paperPath(fd), said, "paperConfirmed", "#paper");
}

export async function removePaperAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const result = await removePaper(db, actor, { enrolmentId: text(fd, "enrolmentId"), activityId: text(fd, "activityId"), reason: text(fd, "reason") });
  back(paperPath(fd), result, "paperRemoved", "#paper");
}

// ── media ───────────────────────────────────────────────────────────────────

const mediaPath = (id: string) => (isUuid(id) ? `${BASE}/media?id=${id}` : `${BASE}/media`);
const language = (fd: FormData) => text(fd, "language") as MediaLanguage;

/**
 * A text or a link has nothing but these words, so the same words again are the same record, sent twice.
 * shortcut: two requests at the very same moment still make two; the button is off while one is being sent.
 */
async function sameRecord(kind: string, fd: FormData) {
  if (kind !== "text" && kind !== "link") return undefined;
  const same = (column: typeof learningMedia.attribution | typeof learningMedia.licence | typeof learningMedia.rightsNote, k: string) =>
    text(fd, k).trim() ? eq(column, text(fd, k).trim()) : isNull(column);
  const [found] = await db
    .select({ id: learningMedia.id })
    .from(learningMedia)
    .where(
      and(
        eq(learningMedia.kind, kind),
        eq(learningMedia.title, text(fd, "title").trim()),
        same(learningMedia.attribution, "attribution"),
        same(learningMedia.licence, "licence"),
        same(learningMedia.rightsNote, "rightsNote"),
        ne(learningMedia.rightsStatus, "withdrawn"),
      ),
    )
    .limit(1);
  return found;
}

export async function addMediaAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const kind = text(fd, "kind");
  const there = await sameRecord(kind, fd);
  if (there) back(mediaPath(there.id), { ok: true }, "unchanged");
  let fileId = text(fd, "fileId");
  // An RTT reading is chosen by itself: its PDF gets its `files` row first (lib/workbook/media.ts readingFile).
  if (kind === "file" && fileId.startsWith("reading:")) {
    const made = await readingFile(db, actor, fileId.slice("reading:".length));
    if (!made.ok) back(mediaPath(""), made, "saved");
    fileId = made.fileId;
  }
  const result = await addMedia(db, actor, {
    kind,
    title: text(fd, "title"),
    attribution: text(fd, "attribution"),
    licence: text(fd, "licence"),
    rightsNote: text(fd, "rightsNote"),
    ...(kind === "video" ? { videoSubmissionId: text(fd, "videoSubmissionId") } : {}),
    ...(kind === "file" ? { fileId } : {}),
  });
  back(mediaPath(result.ok ? result.mediaId : ""), result, "saved");
}

export async function approveMediaAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const mediaId = text(fd, "mediaId");
  back(mediaPath(mediaId), await approveMedia(db, actor, { mediaId, licence: text(fd, "licence"), attribution: text(fd, "attribution"), rightsNote: text(fd, "rightsNote") }), "saved");
}

export async function offlineAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const mediaId = text(fd, "mediaId");
  back(mediaPath(mediaId), await setOffline(db, actor, { mediaId, allowed: flag(text(fd, "allowed")) }), "saved");
}

export async function captionsAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const mediaId = text(fd, "mediaId");
  const file = fd.get("file");
  const vtt = file instanceof File && file.size ? await file.text() : text(fd, "vtt");
  // Removing is its own tick: an empty box must not take captions away.
  const input = text(fd, "remove") === "yes" ? { cues: [] } : { vtt };
  back(mediaPath(mediaId), await setCaptions(db, actor, { mediaId, language: language(fd), ...input }), "saved");
}

export async function chaptersAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const mediaId = text(fd, "mediaId");
  const chapters = parseChapters(text(fd, "chapters"));
  back(mediaPath(mediaId), chapters ? await setChapters(db, actor, { mediaId, chapters }) : { ok: false, error: "bad_times" }, "saved");
}

export async function transcriptAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const mediaId = text(fd, "mediaId");
  back(mediaPath(mediaId), await setTranscript(db, actor, { mediaId, language: language(fd), text: text(fd, "text") }), "saved");
}

export async function withdrawMediaAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const mediaId = text(fd, "mediaId");
  back(mediaPath(mediaId), await withdrawMedia(db, actor, { mediaId, reason: text(fd, "reason") }), "saved");
}
