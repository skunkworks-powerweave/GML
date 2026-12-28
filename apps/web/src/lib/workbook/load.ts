// The workbook content loader (spec 174, WP 2.4): one folder of JSON files, kept outside the repository, becomes
// DRAFTS. It never publishes and never changes a published version; every write is the same function the
// administrator pages use, so there is one rule for drafts, media records and audit rows.
// The command is apps/web/scripts/load-workbook.ts; how to use it: docs/workbook-loader.md.

import "server-only";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { and, asc, eq, isNull } from "drizzle-orm";
import { ASCEND_PROGRAMME_ID, learningMedia, workbookActivities, workbookModules } from "@gml/db/schema";
import { parseActivity, type Activity } from "@gml/shared/workbook";
import { isUuid } from "@/lib/ids";
import type { Actor, Db } from "../visibility";
import { createActivity, createModule, orderActivities, readDraft, released, saveDraft, updateActivity, updateModule } from "./curriculum";
import { addMedia } from "./media";

const SOURCES = ["demo", "gml-approved"];
const MEDIA_FILE = "media.json";
const MODULES_FILE = "modules.json";

export type LoadOptions = {
  /** Activity codes wanted; every file without it. */
  only?: string[];
  /** For `"mediaId": "@name"` in a file: name to learning_media id. */
  media?: Record<string, string>;
};
export type LoadProblem = { file: string; code: string; where?: string };
type Tally = { created: number; updated: number; unchanged: number };
export type LoadReport = {
  modules: Tally;
  activities: Tally;
  media: { created: { id: string; title: string }[]; unchanged: number };
  problems: LoadProblem[];
  /** Blocks whose named media has no id yet. Not a problem: the page works without them. */
  leftOut: { file: string; block: string; name: string }[];
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The file's JSON object, or null when it is not one. */
function read(path: string): Obj | null {
  try {
    const v: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/** The name in a block's `"mediaId": "@name"`, or null. */
const mediaName = (block: unknown) => (isObj(block) && typeof block.mediaId === "string" && block.mediaId.startsWith("@") ? block.mediaId.slice(1) : null);
const blocksOf = (definition: unknown) => list(isObj(definition) ? definition.parts : null).flatMap((p) => list(isObj(p) ? p.blocks : null));

/**
 * The definition with its media names replaced by ids, and without the blocks whose name has none.
 * `emptied` are the parts this would leave with nothing in them; "parts" when only words would be left of the whole task.
 */
function withMedia(definition: unknown, ids: Record<string, string>) {
  const leftOut: { block: string; name: string }[] = [];
  const emptied: string[] = [];
  if (!isObj(definition) || !Array.isArray(definition.parts)) return { definition, leftOut, emptied };
  const parts = definition.parts.map((part: unknown, i) => {
    if (!isObj(part) || !Array.isArray(part.blocks)) return part;
    const blocks = part.blocks.flatMap((block: unknown) => {
      const name = mediaName(block);
      if (name === null) return [block];
      if (Object.hasOwn(ids, name)) return [{ ...(block as Obj), mediaId: ids[name] }];
      leftOut.push({ block: String((block as Obj).id), name });
      return [];
    });
    if (part.blocks.length && !blocks.length) emptied.push(`parts.${i}`);
    return { ...part, blocks };
  });
  const left = { ...definition, parts };
  if (leftOut.length && !emptied.length && blocksOf(left).every((b) => isObj(b) && b.type === "text")) emptied.push("parts"); // i18n-ignore: a place in the file, for the load report
  return { definition: left, leftOut, emptied };
}

const labelled = (title: Activity["title"], label: string) => Object.fromEntries(Object.entries(title).map(([locale, words]) => [locale, `${words} (${label})`])) as Activity["title"];

/** What a refusal of curriculum.ts is called in the report. */
const refusal = (error: string) => (error === "invalid" ? "bad_values" : error);

export async function loadWorkbook(db: Db, actor: Actor, dir: string, opts: LoadOptions = {}): Promise<LoadReport> {
  const report: LoadReport = {
    modules: { created: 0, updated: 0, unchanged: 0 },
    activities: { created: 0, updated: 0, unchanged: 0 },
    media: { created: [], unchanged: 0 },
    problems: [],
    leftOut: [],
  };
  const problem = (file: string, code: string, where?: string) => report.problems.push(where ? { file, code, where } : { file, code });

  const index = read(join(dir, MODULES_FILE));
  if (!index) return problem(MODULES_FILE, "bad_json"), report;
  if (!SOURCES.includes(index.source as string)) return problem(MODULES_FILE, "not_marked"), report;
  const modules = list(index.modules)
    .filter(isObj)
    .sort((a, b) => Number(a.position) - Number(b.position));
  const moduleCodes = new Set(modules.map((m) => String(m.code)));

  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json") && name !== MODULES_FILE && name !== MEDIA_FILE)
    .sort()
    .map((name) => {
      const value = read(join(dir, name));
      return { name, value, code: typeof value?.code === "string" ? value.code : name.slice(0, -".json".length) };
    });

  // The ids given on the command line are checked before anything is written.
  const given = opts.media ?? {};
  const used = new Set(files.flatMap((f) => blocksOf(f.value?.definition).map(mediaName)));
  for (const [name, id] of Object.entries(given)) {
    if (!used.has(name)) problem("--media", "unknown_media_name", name);
    else if (!isUuid(id) || !(await db.select({ id: learningMedia.id }).from(learningMedia).where(eq(learningMedia.id, id))).length) problem("--media", "media_not_found", name);
  }
  if (report.problems.length) return report;

  for (const code of opts.only ?? []) if (!files.some((f) => f.code === code)) problem("--only", "unknown_code", code);

  // Each activity file on its own: a file with a problem is listed and skipped.
  type Ready = { file: string; module: string; code: string; value: Obj; definition: Activity };
  const ready: Ready[] = [];
  const seen = new Set<string>();
  for (const { name, value, code } of files) {
    if (opts.only && !opts.only.includes(code)) continue;
    if (!value) {
      problem(name, "bad_json");
      continue;
    }
    const demo = value.source === "demo";
    const label = typeof value.label === "string" ? value.label.trim() : "";
    const wrong = !SOURCES.includes(value.source as string)
      ? "not_marked"
      : demo && !label
        ? "label_missing"
        : !demo && label
          ? "label_on_approved"
          : !moduleCodes.has(String(value.module))
            ? "unknown_module"
            : typeof value.code !== "string"
              ? "bad_values"
              : seen.has(`${value.module}/${code}`)
                ? "duplicate_code"
                : null;
    if (wrong) {
      problem(name, wrong);
      continue;
    }
    seen.add(`${value.module}/${code}`);
    const media = withMedia(value.definition, given);
    if (media.emptied.length) {
      for (const where of media.emptied) problem(name, "part_empty_without_media", where);
      continue;
    }
    const parsed = parseActivity(media.definition);
    if (!parsed.ok) {
      for (const p of parsed.problems) problem(name, p.code, p.where);
      continue;
    }
    report.leftOut.push(...media.leftOut.map((l) => ({ file: name, ...l })));
    const definition = demo ? { ...parsed.activity, title: labelled(parsed.activity.title, label) } : parsed.activity;
    ready.push({ file: name, module: String(value.module), code: code.trim(), value, definition });
  }

  // Modules.
  const moduleIds = new Map<string, string>();
  const held = new Map(
    (await db.select({ id: workbookModules.id, code: workbookModules.code }).from(workbookModules).where(eq(workbookModules.programmeId, ASCEND_PROGRAMME_ID))).map((m) => [m.code, m.id]),
  );
  for (const m of modules) {
    const code = String(m.code).trim();
    const content = { title: m.title, outcomes: m.outcomes ?? [] };
    const id = held.get(code);
    if (!id) {
      const made = await createModule(db, actor, { code, content });
      if (!made.ok) problem(MODULES_FILE, refusal(made.error), code);
      else {
        moduleIds.set(String(m.code), made.moduleId);
        report.modules.created++;
      }
      continue;
    }
    moduleIds.set(String(m.code), id);
    const set = await updateModule(db, actor, { moduleId: id, content });
    if (!set.ok) problem(MODULES_FILE, refusal(set.error), code);
    else report.modules[set.changed ? "updated" : "unchanged"]++;
  }

  // Activities and their drafts.
  const position = (v: unknown) => (typeof v === "number" ? v : Number.MAX_SAFE_INTEGER);
  ready.sort((a, b) => position(a.value.position) - position(b.value.position));
  const touched = new Set<string>();
  for (const a of ready) {
    const moduleId = moduleIds.get(a.module);
    if (!moduleId) {
      problem(a.file, "unknown_module");
      continue;
    }
    const defaults = {
      donePolicy: a.value.donePolicy as string,
      required: a.value.required as boolean | undefined,
      sessionPhase: (a.value.phase ?? null) as string | null,
      minutes: (a.value.minutes ?? null) as number | null,
    };
    const [was] = await db.select({ id: workbookActivities.id, minutes: workbookActivities.minutes }).from(workbookActivities).where(and(eq(workbookActivities.moduleId, moduleId), eq(workbookActivities.code, a.code)));
    let activityId = was?.id;
    let changed = false;
    if (activityId) {
      // The one default that is not pinned by a release: people in the activity would see it change at once.
      if (defaults.minutes !== was!.minutes && (await released(db, { activityId }))) {
        problem(a.file, "released", "minutes");
        continue;
      }
      const set = await updateActivity(db, actor, { activityId, ...defaults });
      if (!set.ok) {
        problem(a.file, refusal(set.error));
        continue;
      }
      changed = set.changed;
    } else {
      const made = await createActivity(db, actor, { moduleId, code: a.code, ...defaults });
      if (!made.ok) {
        problem(a.file, refusal(made.error));
        continue;
      }
      activityId = made.activityId;
    }
    touched.add(a.module);
    const draft = await readDraft(db, actor, { activityId });
    const saved = draft.ok ? await saveDraft(db, actor, { activityId, definition: a.definition, base: draft.hash }) : draft;
    if (!saved.ok) {
      problem(a.file, refusal(saved.error));
      continue;
    }
    report.activities[!was ? "created" : changed || saved.changed ? "updated" : "unchanged"]++;
  }

  // The files' order, also when some of them are loaded later than others.
  for (const code of touched) {
    const moduleId = moduleIds.get(code)!;
    const places = new Map(files.filter((f) => f.value && String(f.value.module) === code).map((f) => [f.code.trim(), f.value!.position]));
    const rows = await db
      .select({ id: workbookActivities.id, code: workbookActivities.code, position: workbookActivities.position })
      .from(workbookActivities)
      .where(and(eq(workbookActivities.moduleId, moduleId), isNull(workbookActivities.archivedAt)))
      .orderBy(asc(workbookActivities.position));
    const place = (r: (typeof rows)[number]) => {
      const p = places.get(r.code);
      return typeof p === "number" ? p : r.position;
    };
    const wanted = [...rows].sort((a, b) => place(a) - place(b));
    if (wanted.every((r, i) => r.id === rows[i]!.id)) continue;
    const ordered = await orderActivities(db, actor, { moduleId, activityIds: wanted.map((r) => r.id) });
    if (!ordered.ok) problem(MODULES_FILE, refusal(ordered.error), code);
  }

  if (existsSync(join(dir, MEDIA_FILE))) await loadMedia(db, actor, join(dir, MEDIA_FILE), report);
  return report;
}

/** Text and link records, pending. An administrator approves rights; a video or a file is uploaded, never loaded. */
async function loadMedia(db: Db, actor: Actor, path: string, report: LoadReport) {
  const problem = (code: string, where?: string) => report.problems.push(where ? { file: MEDIA_FILE, code, where } : { file: MEDIA_FILE, code });
  const file = read(path);
  if (!file) return problem("bad_json");
  if (!SOURCES.includes(file.source as string)) return problem("not_marked");
  for (const [i, m] of list(file.media).entries()) {
    if (!isObj(m) || typeof m.title !== "string") {
      problem("bad_values", `media.${i}`);
      continue;
    }
    if (m.kind !== "text" && m.kind !== "link") {
      problem("wrong_kind", `media.${i}`);
      continue;
    }
    const title = m.title.trim();
    const had = await db
      .select({ id: learningMedia.id })
      .from(learningMedia)
      .where(and(eq(learningMedia.kind, m.kind), eq(learningMedia.title, title)));
    if (had.length) {
      report.media.unchanged++;
      continue;
    }
    const text = (v: unknown) => (typeof v === "string" ? v : undefined);
    const made = await addMedia(db, actor, { kind: m.kind, title, attribution: text(m.attribution), licence: text(m.licence), rightsNote: text(m.rightsNote) });
    if (!made.ok) problem(refusal(made.error), `media.${i}`);
    else report.media.created.push({ id: made.mediaId, title });
  }
}
