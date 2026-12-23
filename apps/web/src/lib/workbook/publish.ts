// Publishing a version (spec 174; plan E4). programme_admin and super_admin only.
//
// Publishing changes no cohort: a release names the version it uses. The
// activity's lock makes two publishers, or a publisher and an editor, take
// turns; a share lock on each rights record does the same with a withdrawal.

import "server-only";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { files, learningMedia, workbookActivityVersions, workbookVersionMedia } from "@gml/db/schema";
import { mediaIds, parseActivity, publishProblems, type Activity, type Block, type Problem } from "@gml/shared/workbook";
import type { Actor, Db } from "../visibility";
import { definitionsOf } from "./access";
import { asAdmin, audit, line, lockActivity, lockContent, newestVersion, refuse, sha256 } from "./curriculum";
import type { Tx } from "./draft";

/** What an id stands for. Answers, ticks and notes are stored under ids, so one may not come to mean another thing. */
const KEEPS = ["longText", "shortText", "note", "acknowledge", "practice", "upload"];
const meaning = (b: Block) => {
  if (b.type === "choice") return `choice ${b.options.map((o) => o.id).sort().join(" ")}`;
  // A table's cells are stored by row and column: numbered rows are not named ones.
  if (b.type === "rows") return b.rows ? "rows" : "slots";
  return KEEPS.includes(b.type) ? b.type : "content";
};
const meanings = (a: Activity) =>
  a.parts.flatMap((p, i) => [
    { id: p.id, is: "part", where: `parts.${i}.id` },
    ...p.blocks.map((b, j) => ({ id: b.id, is: meaning(b), where: `parts.${i}.blocks.${j}.id` })),
  ]);

/** A question keeps its id only with the same type and the same options; the editor gives anything else a new one (plan E4). */
function changedMeaning(draft: Activity, published: Activity[]): Problem[] {
  const was = new Map<string, Set<string>>();
  for (const { id, is } of published.flatMap(meanings)) was.set(id, (was.get(id) ?? new Set()).add(is));
  return meanings(draft).flatMap((x) => (was.get(x.id)?.has(x.is) === false ? [{ where: x.where, code: "changed_question" }] : []));
}

/** What stops this definition being published, and the media it names. */
async function check(tx: Tx, activityId: string, definition: unknown): Promise<{ problems: Problem[]; media: string[] }> {
  const parsed = parseActivity(definition);
  if (!parsed.ok) return { problems: parsed.problems, media: [] };
  const media = mediaIds(parsed.activity);
  const records = media.length
    ? await tx
        .select({ id: learningMedia.id, kind: learningMedia.kind, rights: learningMedia.rightsStatus, mimeType: files.mimeType })
        .from(learningMedia)
        .leftJoin(files, eq(files.id, learningMedia.fileId))
        .where(inArray(learningMedia.id, media))
        .orderBy(asc(learningMedia.id))
        .for("share", { of: learningMedia })
    : [];
  const earlier = await tx
    .select({ id: workbookActivityVersions.id })
    .from(workbookActivityVersions)
    .where(and(eq(workbookActivityVersions.activityId, activityId), isNotNull(workbookActivityVersions.publishedAt)));
  const published = [...(await definitionsOf(tx, earlier.map((v) => v.id))).values()];
  return { problems: [...publishProblems(parsed.activity, new Map(records.map((r) => [r.id, r]))), ...changedMeaning(parsed.activity, published)], media };
}

/** The same list publishing would refuse with, for the editor to show beforehand. */
export function draftProblems(db: Db, actor: Actor, input: { activityId: string }) {
  return asAdmin(db, actor, async (tx) => {
    const activity = await lockActivity(tx, input.activityId, "share");
    const [newest] = await newestVersion(tx, activity.id);
    if (!newest) refuse("no_draft");
    return { problems: (await check(tx, activity.id, newest.definition)).problems };
  });
}

/**
 * Publishes the draft. `seen` is the `hash` of what the person previewed: an
 * edit made since refuses. With nothing left to publish the answer is the
 * version there is, so a repeat, or a second person at once, makes no other.
 */
export function publishVersion(db: Db, actor: Actor, input: { activityId: string; note?: string; seen: string }) {
  return asAdmin(db, actor, async (tx) => {
    const note = input.note === undefined || input.note === "" ? null : (line(input.note, 500) ?? refuse("invalid"));
    const activity = await lockContent(tx, input.activityId);
    const [newest] = await newestVersion(tx, activity.id).for("update");
    if (!newest) refuse("no_draft");
    const hash = sha256(newest.definition);
    if (input.seen !== hash) refuse("conflict");
    const is = { versionId: newest.id, versionNo: newest.versionNo };
    if (newest.publishedAt) return { ...is, changed: false };

    const { problems, media } = await check(tx, activity.id, newest.definition);
    if (problems.length) refuse("problems", { problems });
    if (media.length) await tx.insert(workbookVersionMedia).values(media.map((mediaId) => ({ versionId: newest.id, mediaId })));
    await tx
      .update(workbookActivityVersions)
      .set({ publishedAt: sql`now()`, publishedByUserId: actor.id, contentSha256: hash, note, updatedAt: sql`now()` })
      .where(eq(workbookActivityVersions.id, newest.id));
    await audit(tx, actor, "version_published", "workbook_activity_version", newest.id, { activityId: activity.id, versionNo: newest.versionNo, media: media.length });
    return { ...is, changed: true };
  });
}
