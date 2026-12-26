// What the workbook's administration pages read (spec 174; plan E4, E5). Pure
// reads: each page checks the role, and every change goes through curriculum.ts,
// publish.ts, release.ts or media.ts. Nothing here reads anything a participant wrote.

import "server-only";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, notExists, notInArray, sql } from "drizzle-orm";
import {
  ASCEND_PROGRAMME_ID,
  cohorts,
  files,
  learningMedia,
  programmeStaff,
  rttReadings,
  rttSubjects,
  users,
  videoSubmissions,
  workbookActivities,
  workbookActivityVersions,
  workbookModules,
  workbookReleases,
  workbookVersionMedia,
} from "@gml/db/schema";
import { ADMIN_ROLES } from "@gml/shared/auth/roles";
import { BUCKETS } from "@gml/shared/storage/buckets";
import { fieldsOf, parseActivity, type Activity, type Text } from "@gml/shared/workbook";
import { isUuid } from "@/lib/ids";
import type { Db } from "../visibility";
import { definitionsOf, trainerWorkbookAccess } from "./access";
import { released, sha256, type ModuleContent } from "./curriculum";
import { meaning } from "./meaning";
import { peopleOf, underWay } from "./release";

const byCohort = [asc(cohorts.label), asc(cohorts.id)];

export const ascendCohorts = (db: Db) => db.select({ id: cohorts.id, label: cohorts.label }).from(cohorts).where(eq(cohorts.programmeId, ASCEND_PROGRAMME_ID)).orderBy(...byCohort);

export const ascendModules = async (db: Db) =>
  (await db.select().from(workbookModules).where(eq(workbookModules.programmeId, ASCEND_PROGRAMME_ID)).orderBy(asc(workbookModules.position), asc(workbookModules.code))).map((m) => ({
    id: m.id,
    code: m.code,
    title: (m.content as ModuleContent).title,
    archived: Boolean(m.archivedAt),
  }));

const releaseRows = (db: Db) =>
  db
    .select({ release: workbookReleases, cohort: cohorts.label, versionNo: workbookActivityVersions.versionNo, opened: sql<boolean>`${workbookReleases.opensAt} <= now()` })
    .from(workbookReleases)
    .innerJoin(cohorts, eq(cohorts.id, workbookReleases.cohortId))
    .innerJoin(workbookActivityVersions, eq(workbookActivityVersions.id, workbookReleases.versionId));

/** Every module with its activities, their versions and the cohorts that have them. */
export async function workbookTree(db: Db) {
  const modules = await ascendModules(db);
  const activities = await db.select().from(workbookActivities).where(eq(workbookActivities.programmeId, ASCEND_PROGRAMME_ID)).orderBy(asc(workbookActivities.position), asc(workbookActivities.code));
  const versions = await db
    .select({
      activityId: workbookActivityVersions.activityId,
      versionNo: workbookActivityVersions.versionNo,
      publishedAt: workbookActivityVersions.publishedAt,
      title: sql<Text | null>`${workbookActivityVersions.definition} -> 'title'`,
    })
    .from(workbookActivityVersions)
    .orderBy(asc(workbookActivityVersions.versionNo));
  const releases = await releaseRows(db).orderBy(...byCohort);
  return modules.map((m) => ({
    ...m,
    activities: activities
      .filter((a) => a.moduleId === m.id)
      .map((a) => {
        const mine = versions.filter((v) => v.activityId === a.id);
        const newest = mine.at(-1);
        return {
          id: a.id,
          code: a.code,
          title: typeof newest?.title?.en === "string" ? newest.title : null,
          archived: Boolean(a.archivedAt),
          draftNo: newest && !newest.publishedAt ? newest.versionNo : null,
          publishedNo: mine.findLast((v) => v.publishedAt)?.versionNo ?? null,
          releases: releases.filter((r) => r.release.activityId === a.id).map((r) => ({ cohortId: r.release.cohortId, cohort: r.cohort, versionNo: r.versionNo, stopped: Boolean(r.release.stoppedAt) })),
        };
      }),
  }));
}

const readable = (definition: unknown): Activity | null => {
  const parsed = parseActivity(definition);
  return parsed.ok ? parsed.activity : null;
};

/** One activity: its draft and versions, the releases, and the cohorts that do not have it. */
export async function activityView(db: Db, activityId: string) {
  if (!isUuid(activityId)) return null;
  const [found] = await db
    .select({ activity: workbookActivities, module: workbookModules })
    .from(workbookActivities)
    .innerJoin(workbookModules, eq(workbookModules.id, workbookActivities.moduleId))
    .where(and(eq(workbookActivities.id, activityId), eq(workbookActivities.programmeId, ASCEND_PROGRAMME_ID)));
  if (!found) return null;
  const rows = await db
    .select({ version: workbookActivityVersions, publisher: users.name })
    .from(workbookActivityVersions)
    .leftJoin(users, eq(users.id, workbookActivityVersions.publishedByUserId))
    .where(eq(workbookActivityVersions.activityId, activityId))
    .orderBy(desc(workbookActivityVersions.versionNo));
  const versions = rows.map((r) => ({ ...r.version, publisher: r.publisher, parsed: readable(r.version.definition) }));
  const newest = versions[0];
  const releases = await releaseRows(db).where(eq(workbookReleases.activityId, activityId)).orderBy(...byCohort);
  return {
    activity: found.activity,
    module: { id: found.module.id, code: found.module.code, title: (found.module.content as ModuleContent).title, archived: Boolean(found.module.archivedAt) },
    newest,
    /** What `publishVersion` compares, so that only what was looked at is published. */
    seen: newest && !newest.publishedAt ? sha256(newest.definition) : null,
    published: versions.filter((v) => v.publishedAt),
    releases: await db.transaction(async (tx) => {
      const out = [];
      for (const r of releases) out.push({ ...r.release, cohort: r.cohort, versionNo: r.versionNo, opened: r.opened, people: await peopleOf(tx, r.release.cohortId) });
      return out;
    }),
    openCohorts: (await ascendCohorts(db)).filter((c) => !releases.some((r) => r.release.cohortId === c.id)),
  };
}

/** What the confirmation before a release says. */
export async function cohortFactsFor(db: Db, cohortId: string) {
  if (!isUuid(cohortId)) return null;
  const [cohort] = await db.select({ label: cohorts.label }).from(cohorts).where(and(eq(cohorts.id, cohortId), eq(cohorts.programmeId, ASCEND_PROGRAMME_ID)));
  if (!cohort) return null;
  return db.transaction(async (tx) => ({ label: cohort.label, people: await peopleOf(tx, cohortId), underWay: await underWay(tx, cohortId) }));
}

/** The activities a cohort was given that have answers to hand in: what a style summary can be about. */
export async function cohortAnswerActivities(db: Db, cohortId: string) {
  if (!isUuid(cohortId)) return [];
  const rows = await db
    .select({ activityId: workbookReleases.activityId, versionId: workbookReleases.versionId, code: workbookActivities.code, moduleCode: workbookModules.code })
    .from(workbookReleases)
    .innerJoin(workbookActivities, eq(workbookActivities.id, workbookReleases.activityId))
    .innerJoin(workbookModules, eq(workbookModules.id, workbookActivities.moduleId))
    .where(and(eq(workbookReleases.cohortId, cohortId), ne(workbookReleases.donePolicy, "confirm")))
    .orderBy(asc(workbookModules.position), asc(workbookReleases.position), asc(workbookActivities.code));
  const definitions = await definitionsOf(db, rows.map((r) => r.versionId), { skipUnreadable: true });
  return rows.map((r) => ({ ...r, title: definitions.get(r.versionId)?.title ?? { en: r.code }, reviewed: definitions.get(r.versionId)?.reviewed }));
}

/**
 * The activities a trainer may read, cohort by cohort; null for somebody who holds no trainer role. Each one is
 * decided by `trainerWorkbookAccess`, which also checks the switch, the role's dates and that it has opened.
 */
export async function trainerActivities(db: Db, userId: string) {
  const [role] = await db
    .select({ id: programmeStaff.id })
    .from(programmeStaff)
    .where(and(eq(programmeStaff.userId, userId), inArray(programmeStaff.staffRole, ["trainer", "indigenous_trainer"])))
    .limit(1);
  if (!role) return null;
  // Module by module, as a participant sees them: a position counts inside its module.
  const releases = await releaseRows(db)
    .innerJoin(workbookActivities, eq(workbookActivities.id, workbookReleases.activityId))
    .innerJoin(workbookModules, eq(workbookModules.id, workbookActivities.moduleId))
    .where(eq(workbookReleases.programmeId, ASCEND_PROGRAMME_ID))
    .orderBy(...byCohort, asc(workbookModules.position), asc(workbookReleases.position), asc(workbookActivities.code));
  const mine = [];
  // shortcut: one access check for each release; a single query when there are many cohorts.
  for (const r of releases) {
    const access = await trainerWorkbookAccess(db, userId, r.release.activityId, r.release.cohortId);
    if (access) mine.push({ cohortId: r.release.cohortId, cohort: r.cohort, activityId: access.activity.id, code: access.activity.code, versionId: access.version.id, definition: access.version.definition });
  }
  return mine;
}

// ── the editor ──────────────────────────────────────────────────────────────

/** Every block that was ever published, by id: what it has meant, and how it was last worded (`newestFirst`). */
export function publishedBlocks(newestFirst: (Activity | null)[]) {
  const out: Record<string, { meanings: string[]; block: Activity["parts"][number]["blocks"][number] }> = {};
  for (const block of newestFirst.flatMap((a) => a?.parts.flatMap((p) => p.blocks) ?? [])) {
    // Own properties only: an id may be a word like "constructor".
    const known = Object.hasOwn(out, block.id) ? out[block.id]! : (out[block.id] = { meanings: [], block });
    const is = meaning(block);
    if (!known.meanings.includes(is)) known.meanings.push(is);
  }
  return out;
}

/** What the editor's media picker chooses from. */
export const mediaChoices = (db: Db) =>
  db
    .select({ id: learningMedia.id, kind: learningMedia.kind, title: learningMedia.title, rights: learningMedia.rightsStatus, mimeType: files.mimeType })
    .from(learningMedia)
    .leftJoin(files, eq(files.id, learningMedia.fileId))
    .orderBy(asc(learningMedia.title), asc(learningMedia.id));

/** One module with its activities: what its page edits and what of it can be released together. */
export async function moduleView(db: Db, moduleId: string) {
  if (!isUuid(moduleId)) return null;
  const [row] = await db
    .select()
    .from(workbookModules)
    .where(and(eq(workbookModules.id, moduleId), eq(workbookModules.programmeId, ASCEND_PROGRAMME_ID)));
  if (!row) return null;
  const tree = (await workbookTree(db)).find((m) => m.id === row.id)!;
  const defaults = await db.select().from(workbookActivities).where(eq(workbookActivities.moduleId, row.id));
  const published = await db
    .select({ id: workbookActivityVersions.id, activityId: workbookActivityVersions.activityId, versionNo: workbookActivityVersions.versionNo })
    .from(workbookActivityVersions)
    .where(and(inArray(workbookActivityVersions.activityId, defaults.map((a) => a.id)), isNotNull(workbookActivityVersions.publishedAt)))
    .orderBy(desc(workbookActivityVersions.versionNo));
  const latest = defaults.map((a) => published.find((v) => v.activityId === a.id)).filter((v) => v !== undefined);
  const definitions = await definitionsOf(db, latest.map((v) => v.id), { skipUnreadable: true });
  return {
    id: row.id,
    code: row.code,
    content: row.content as ModuleContent,
    archived: Boolean(row.archivedAt),
    released: await released(db, { moduleId: row.id }),
    activities: tree.activities.map((a) => {
      const mine = defaults.find((x) => x.id === a.id)!;
      const version = latest.find((v) => v.activityId === a.id);
      const definition = version ? definitions.get(version.id) : undefined;
      return {
        ...a,
        required: mine.required,
        donePolicy: mine.donePolicy,
        /** The newest published version and whether it has answers to hand in; null when it cannot be released. */
        latest: definition ? { versionId: version!.id, versionNo: version!.versionNo, asks: fieldsOf(definition).length > 0 } : null,
      };
    }),
  };
}

// ── wording ─────────────────────────────────────────────────────────────────

/** Every piece of wording in a definition, by where it is: ids where there are ids, so that a moved block compares with itself. */
function wording(value: unknown, path: string[], out: Map<string, string>) {
  if (Array.isArray(value)) value.forEach((v, i) => wording(v, [...path, typeof v?.id === "string" ? v.id : String(i + 1)], out));
  else if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o.en === "string") {
      for (const lang of ["en", "hi", "bo"]) if (typeof o[lang] === "string") out.set(`${path.join(" / ")} [${lang}]`, o[lang] as string);
    } else for (const [k, v] of Object.entries(o)) wording(v, [...path, k], out);
  }
  return out;
}

export function compareWording(before: unknown, after: unknown): { where: string; before: string | null; after: string | null }[] {
  const a = wording(before, [], new Map());
  const b = wording(after, [], new Map());
  return [...new Set([...b.keys(), ...a.keys()])].flatMap((where) => (a.get(where) === b.get(where) ? [] : [{ where, before: a.get(where) ?? null, after: b.get(where) ?? null }]));
}

// ── media ───────────────────────────────────────────────────────────────────

export async function mediaList(db: Db) {
  const used = new Map(
    (await db.select({ mediaId: workbookVersionMedia.mediaId, n: count() }).from(workbookVersionMedia).groupBy(workbookVersionMedia.mediaId)).map((r) => [r.mediaId, r.n]),
  );
  return (await db.select().from(learningMedia).orderBy(asc(learningMedia.title), asc(learningMedia.id))).map((m) => ({ ...m, used: used.get(m.id) ?? 0 }));
}

/** Videos and files that have no rights record yet and may be given one (`addMedia` checks again). */
export async function mediaSources(db: Db) {
  const taken = async (column: typeof learningMedia.videoSubmissionId | typeof learningMedia.fileId) =>
    (await db.select({ id: column }).from(learningMedia).where(isNotNull(column))).map((r) => r.id!);
  const [videoIds, fileIds] = [await taken(learningMedia.videoSubmissionId), await taken(learningMedia.fileId)];
  // The rule of lib/rtt/lesson-video.ts: an administrator's own general upload, ready, never from WhatsApp.
  const videos = await db
    .select({ id: videoSubmissions.id, name: files.originalFilename, createdAt: videoSubmissions.createdAt })
    .from(videoSubmissions)
    .innerJoin(users, eq(users.id, videoSubmissions.submittedByUserId))
    .leftJoin(files, eq(files.id, videoSubmissions.fileId))
    .where(
      and(
        eq(videoSubmissions.contextType, "generic"),
        ne(videoSubmissions.source, "whatsapp"),
        eq(videoSubmissions.status, "ready"),
        inArray(users.role, [...ADMIN_ROLES]),
        videoIds.length ? notInArray(videoSubmissions.id, videoIds) : undefined,
      ),
    )
    .orderBy(desc(videoSubmissions.createdAt))
    .limit(200);
  const documents = await db
    .select({ id: files.id, name: files.originalFilename, createdAt: files.createdAt })
    .from(files)
    .innerJoin(users, eq(users.id, files.ownerUserId))
    .where(
      and(
        eq(files.bucket, BUCKETS.pdfs),
        eq(files.kind, "pdf"),
        eq(files.status, "stored"),
        isNull(files.deletedAt),
        inArray(users.role, [...ADMIN_ROLES]),
        fileIds.length ? notInArray(files.id, fileIds) : undefined,
      ),
    )
    .orderBy(desc(files.createdAt))
    .limit(200);
  // An RTT reading's PDF without a record: its upload keeps no `files` row, so it is found among the readings.
  const readings = await db
    .select({ id: rttReadings.id, title: rttReadings.title, subject: rttSubjects.name })
    .from(rttReadings)
    .innerJoin(rttSubjects, eq(rttSubjects.id, rttReadings.rttSubjectId))
    .where(
      and(
        isNotNull(rttReadings.fileKey),
        notExists(db.select({ id: files.id }).from(files).innerJoin(learningMedia, eq(learningMedia.fileId, files.id)).where(and(eq(files.bucket, BUCKETS.pdfs), eq(files.objectKey, rttReadings.fileKey)))),
      ),
    )
    .orderBy(asc(rttSubjects.name), asc(rttReadings.sequence));
  return { videos, files: documents, readings: readings.map((r) => ({ id: r.id, name: `${r.subject} · ${r.title}` })) };
}
