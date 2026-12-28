// Writing the ASCEND workbook's modules, activities and drafts (spec 174; plan E4, D8).
//
// programme_admin and super_admin only, checked inside each function. Every
// change is one transaction with its audit row, which carries ids and version
// numbers, never content (one exception: the old wording of a corrected module).
// publish.ts, release.ts and media.ts use `asAdmin` and the helpers here.
//
// Lock order among the content: module, activity, version, media.

import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNull, max } from "drizzle-orm";
import { z } from "zod";
import {
  ASCEND_PROGRAMME_ID,
  auditLog,
  users,
  WORKBOOK_DONE_POLICIES,
  WORKBOOK_SESSION_PHASES,
  workbookActivities,
  workbookActivityVersions,
  workbookModules,
  workbookReleases,
} from "@gml/db/schema";
import { canonicalJson, ID_PATTERN, parseActivity, type Problem } from "@gml/shared/workbook";
import { recordAuditTx } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { isAdmin, type Actor, type Db } from "../visibility";
import type { Tx } from "./draft";

export type AdminError =
  | "forbidden"
  | "invalid"
  | "not_found"
  | "conflict"
  | "code_taken"
  | "released"
  | "archived"
  | "too_large"
  | "problems"
  | "no_draft"
  | "reason_required"
  | "reason_personal"
  | "version_unknown"
  | "bad_cohort"
  | "already_released"
  | "has_questions"
  | "no_questions"
  | "opened"
  | "fixed"
  | "due_before_open"
  | "in_use"
  | "own"
  | "already_done"
  | "exempted"
  | "not_open"
  | "not_seen"
  | "enrolment_closed"
  | "withdrawn"
  | "not_approved"
  | "media_not_approved"
  | "wrong_kind"
  | "bad_source"
  | "already_recorded"
  | "bad_captions"
  | "bad_times"
  | "html"
  | "reviewer_required";

export type AdminRefused = { ok: false; error: AdminError; activityId?: string; mediaId?: string; mediaIds?: string[]; problems?: Problem[] };
export type AdminResult<T> = ({ ok: true } & T) | AdminRefused;
type More = Omit<AdminRefused, "ok" | "error">;

// ── what the administration side shares ─────────────────────────────────────

class Refusal extends Error {
  constructor(readonly result: AdminRefused) {
    super(result.error);
  }
}

/** Leaves the transaction, writing nothing, with this answer. */
export function refuse(error: AdminError, more: More = {}): never {
  throw new Refusal({ ok: false, error, ...more });
}

/** Database rules two requests or a stale page can meet, and what each means. */
const KNOWN: Record<string, AdminError> = {
  workbook_modules_programme_code_uq: "code_taken",
  workbook_modules_phase_fk: "invalid",
  workbook_activities_module_code_uq: "code_taken",
  workbook_activity_versions_definition_check: "too_large",
  workbook_releases_activity_cohort_uq: "already_released",
  workbook_release_rules: "fixed",
  completion_rule_items_assignment_fk: "in_use",
};

/** One administrator's change: the role, one transaction, and a known answer for a known refusal. */
export async function asAdmin<T extends object>(db: Db, actor: Actor, write: (tx: Tx) => Promise<T>): Promise<AdminResult<T>> {
  if (!isAdmin(actor)) return { ok: false, error: "forbidden" };
  try {
    return { ok: true, ...(await db.transaction(write)) };
  } catch (err) {
    if (err instanceof Refusal) return err.result;
    const e = err as { constraint?: unknown; cause?: { constraint?: unknown } };
    const constraint = e.constraint ?? e.cause?.constraint;
    if (typeof constraint === "string" && Object.hasOwn(KNOWN, constraint)) return { ok: false, error: KNOWN[constraint]! };
    throw err;
  }
}

/** The audit row of a change, in its transaction. */
export const audit = (tx: Tx, actor: Actor, action: string, entityType: string, entityId: string, metadata: Record<string, unknown> = {}) =>
  recordAuditTx(tx, { action: `workbook.${action}`, entityType, entityId, userId: actor.id, metadata });

export const sha256 = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");

export const NO_KEY_UPDATE = "no key update"; // i18n-ignore: a Postgres row-lock strength, never shown

/** What jsonb and text cannot store: NUL, and half of a surrogate pair. */
export const UNSTORABLE = /[\u0000\ud800-\udfff]/u;

/** Trimmed text of 1 to `max` characters, or null. */
export function line(v: unknown, max: number): string | null {
  if (typeof v !== "string" || UNSTORABLE.test(v)) return null;
  const s = v.trim();
  return s && Array.from(s).length <= max ? s : null;
}

export const ids = (...values: unknown[]) => values.every(isUuid) || refuse("invalid");

const words = (n: number) => z.string().refine((s) => line(s, n) !== null);
export const label = (n: number) => z.object({ en: words(n), hi: words(n).optional(), bo: words(n).optional() }).strict();
const moduleContent = z.object({ title: label(200), outcomes: z.array(label(500)).max(20) }).strict();
export type ModuleContent = z.infer<typeof moduleContent>;

const CODE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,23}$/;
const codeOf = (v: unknown) => (typeof v === "string" && CODE.test(v.trim()) ? v.trim() : refuse("invalid"));
const contentOf = (v: unknown) => {
  const r = moduleContent.safeParse(v);
  return r.success ? r.data : refuse("invalid");
};

async function lockModule(tx: Tx, moduleId: string, strength: "share" | "no key update" = NO_KEY_UPDATE) {
  ids(moduleId);
  const [row] = await tx
    .select()
    .from(workbookModules)
    .where(and(eq(workbookModules.id, moduleId), eq(workbookModules.programmeId, ASCEND_PROGRAMME_ID)))
    .for(strength);
  return row ?? refuse("not_found");
}

export async function lockActivity(tx: Tx, activityId: string, strength: "share" | "no key update" = NO_KEY_UPDATE, more: More = {}) {
  ids(activityId);
  const [row] = await tx.select().from(workbookActivities).where(eq(workbookActivities.id, activityId)).for(strength);
  return row ?? refuse("not_found", more);
}

/**
 * The module and the activity, in that order, for a change or a new release. Archived, either of them, is closed to both:
 * nothing is edited, published, released, reopened or given a cohort, and what cohorts already have goes on.
 */
export async function lockContent(tx: Tx, activityId: string, strength: "share" | "no key update" = NO_KEY_UPDATE, more: More = {}) {
  if (!isUuid(activityId)) refuse("invalid", more);
  const [found] = await tx.select({ moduleId: workbookActivities.moduleId }).from(workbookActivities).where(eq(workbookActivities.id, activityId));
  if (!found) refuse("not_found", more);
  const [parent] = await tx.select({ archivedAt: workbookModules.archivedAt }).from(workbookModules).where(eq(workbookModules.id, found.moduleId)).for("share");
  const activity = await lockActivity(tx, activityId, strength, more);
  if (parent!.archivedAt || activity.archivedAt) refuse("archived", more);
  return activity;
}

/** Is any activity of these released to a cohort, open or not? */
export async function released(tx: Tx | Db, where: { activityId: string } | { moduleId: string }): Promise<boolean> {
  const [row] = await tx
    .select({ id: workbookReleases.id })
    .from(workbookReleases)
    .innerJoin(workbookActivities, eq(workbookActivities.id, workbookReleases.activityId))
    .where("activityId" in where ? eq(workbookActivities.id, where.activityId) : eq(workbookActivities.moduleId, where.moduleId))
    .limit(1);
  return Boolean(row);
}

// ── modules ─────────────────────────────────────────────────────────────────

export type ModuleInput = { code: string; content: unknown; phaseId?: string | null };

const phaseOf = (v: unknown) => (v === null || v === undefined || v === "" ? null : isUuid(v) ? v : refuse("invalid"));

export function createModule(db: Db, actor: Actor, input: ModuleInput) {
  return asAdmin(db, actor, async (tx) => {
    const values = { code: codeOf(input.code), content: contentOf(input.content), phaseId: phaseOf(input.phaseId) };
    const [{ last }] = (await tx.select({ last: max(workbookModules.position) }).from(workbookModules).where(eq(workbookModules.programmeId, ASCEND_PROGRAMME_ID))) as [{ last: number | null }];
    const [row] = await tx
      .insert(workbookModules)
      .values({ programmeId: ASCEND_PROGRAMME_ID, position: (last ?? 0) + 1, ...values })
      .returning({ id: workbookModules.id });
    await audit(tx, actor, "module_created", "workbook_module", row!.id);
    return { moduleId: row!.id };
  });
}

/** Code, wording and cycle. Once an activity of it is released, code and wording change only through `correctModule`. */
export function updateModule(db: Db, actor: Actor, input: { moduleId: string } & Partial<ModuleInput>) {
  return asAdmin(db, actor, async (tx) => {
    const was = await lockModule(tx, input.moduleId);
    if (was.archivedAt) refuse("archived");
    const code = input.code === undefined ? was.code : codeOf(input.code);
    const content = input.content === undefined ? was.content : contentOf(input.content);
    const phaseId = input.phaseId === undefined ? was.phaseId : phaseOf(input.phaseId);
    const reworded = code !== was.code || canonicalJson(content) !== canonicalJson(was.content);
    if (!reworded && phaseId === was.phaseId) return { changed: false };
    if (reworded && (await released(tx, { moduleId: was.id }))) refuse("released");
    await tx.update(workbookModules).set({ code, content, phaseId, updatedAt: new Date() }).where(eq(workbookModules.id, was.id));
    await audit(tx, actor, "module_updated", "workbook_module", was.id);
    return { changed: true };
  });
}

/** The wording of a module people may already be reading. The audit row keeps what it said before. */
export function correctModule(db: Db, actor: Actor, input: { moduleId: string; content: unknown }) {
  return asAdmin(db, actor, async (tx) => {
    const was = await lockModule(tx, input.moduleId);
    const content = contentOf(input.content);
    if (canonicalJson(content) === canonicalJson(was.content)) return { changed: false };
    await tx.update(workbookModules).set({ content, updatedAt: new Date() }).where(eq(workbookModules.id, was.id));
    await audit(tx, actor, "module_corrected", "workbook_module", was.id, { old: was.content });
    return { changed: true };
  });
}

/** True when `given` is each of `held` once. A list from a page that is out of date is not. */
const sameSet = (given: unknown, held: string[]): given is string[] =>
  Array.isArray(given) && given.length === held.length && new Set(given).size === held.length && held.every((id) => given.includes(id));

export function orderModules(db: Db, actor: Actor, input: { moduleIds: string[] }) {
  return asAdmin(db, actor, async (tx) => {
    const held = await tx
      .select({ id: workbookModules.id })
      .from(workbookModules)
      .where(and(eq(workbookModules.programmeId, ASCEND_PROGRAMME_ID), isNull(workbookModules.archivedAt)))
      .orderBy(asc(workbookModules.id))
      .for(NO_KEY_UPDATE);
    if (!sameSet(input.moduleIds, held.map((m) => m.id))) refuse("conflict");
    for (const [i, id] of input.moduleIds.entries()) await tx.update(workbookModules).set({ position: i + 1, updatedAt: new Date() }).where(eq(workbookModules.id, id));
    await audit(tx, actor, "modules_reordered", "programme", ASCEND_PROGRAMME_ID, { moduleIds: input.moduleIds });
    return {};
  });
}

const archivedOf = (v: unknown) => (typeof v === "boolean" ? v : refuse("invalid"));

/** Archived: closed for changes and new releases, with its activities (`lockContent`). `archived: false` opens it again. */
export function archiveModule(db: Db, actor: Actor, input: { moduleId: string; archived: boolean }) {
  return asAdmin(db, actor, async (tx) => {
    const archived = archivedOf(input.archived);
    const was = await lockModule(tx, input.moduleId);
    if (Boolean(was.archivedAt) === archived) return { changed: false };
    await tx.update(workbookModules).set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() }).where(eq(workbookModules.id, was.id));
    await audit(tx, actor, archived ? "module_archived" : "module_unarchived", "workbook_module", was.id);
    return { changed: true };
  });
}

// ── activities ──────────────────────────────────────────────────────────────

/** What a new release is offered. A release keeps its own values. */
export type ActivityDefaults = { donePolicy?: string; required?: boolean; sessionPhase?: string | null; minutes?: number | null };

export const policyOf = (v: unknown, more: More = {}) =>
  (WORKBOOK_DONE_POLICIES as readonly unknown[]).includes(v) ? (v as (typeof WORKBOOK_DONE_POLICIES)[number]) : refuse("invalid", more);
export const sessionPhaseOf = (v: unknown, more: More = {}) =>
  v === null || v === "" ? null : (WORKBOOK_SESSION_PHASES as readonly unknown[]).includes(v) ? (v as string) : refuse("invalid", more);
const requiredOf = (v: unknown) => (typeof v === "boolean" ? v : refuse("invalid"));
const minutesOf = (v: unknown) => (v === null ? null : Number.isInteger(v) && (v as number) > 0 && (v as number) <= 32767 ? (v as number) : refuse("invalid"));

/** The activity row, its audit row and, with `definition`, its first draft: all or nothing. */
async function newActivity(tx: Tx, actor: Actor, moduleId: string, input: { code: string } & ActivityDefaults, definition?: unknown) {
  const parent = await lockModule(tx, moduleId, "share");
  if (parent.archivedAt) refuse("archived");
  const values = {
    code: codeOf(input.code),
    donePolicy: policyOf(input.donePolicy),
    required: input.required === undefined ? true : requiredOf(input.required),
    sessionPhase: input.sessionPhase === undefined ? null : sessionPhaseOf(input.sessionPhase),
    minutes: input.minutes === undefined ? null : minutesOf(input.minutes),
  };
  const draft = definition === undefined ? undefined : editable(definition);
  const [{ last }] = (await tx.select({ last: max(workbookActivities.position) }).from(workbookActivities).where(eq(workbookActivities.moduleId, parent.id))) as [{ last: number | null }];
  const [row] = await tx
    .insert(workbookActivities)
    .values({ programmeId: parent.programmeId, moduleId: parent.id, position: (last ?? 0) + 1, ...values })
    .returning({ id: workbookActivities.id });
  await audit(tx, actor, "activity_created", "workbook_activity", row!.id, { moduleId: parent.id });
  if (draft) {
    const [v] = await tx.insert(workbookActivityVersions).values({ activityId: row!.id, versionNo: 1, definition: draft }).returning({ id: workbookActivityVersions.id });
    await audit(tx, actor, "draft_saved", "workbook_activity_version", v!.id, { activityId: row!.id, versionNo: 1 });
  }
  return { activityId: row!.id };
}

export function createActivity(db: Db, actor: Actor, input: { moduleId: string; code: string; definition?: unknown } & ActivityDefaults) {
  return asAdmin(db, actor, (tx) => newActivity(tx, actor, input.moduleId, input, input.definition));
}

/** A new activity in the same module with the newest wording and the same ids: its questions are its own, being another activity's. */
export function duplicateActivity(db: Db, actor: Actor, input: { activityId: string; code: string }) {
  return asAdmin(db, actor, async (tx) => {
    ids(input.activityId);
    const [found] = await tx.select({ moduleId: workbookActivities.moduleId }).from(workbookActivities).where(eq(workbookActivities.id, input.activityId));
    // The module first, as everywhere here: the other way round, this and `orderActivities` can wait for each other.
    await lockModule(tx, found?.moduleId ?? refuse("not_found"), "share");
    const source = await lockActivity(tx, input.activityId, "share");
    const [newest] = await newestVersion(tx, source.id);
    return newActivity(tx, actor, source.moduleId, { ...source, code: input.code }, newest?.definition);
  });
}

/** The defaults may change at any time; the code, which people see, not once released. */
export function updateActivity(db: Db, actor: Actor, input: { activityId: string; code?: string } & ActivityDefaults) {
  return asAdmin(db, actor, async (tx) => {
    const was = await lockContent(tx, input.activityId);
    const next = {
      code: input.code === undefined ? was.code : codeOf(input.code),
      donePolicy: input.donePolicy === undefined ? was.donePolicy : policyOf(input.donePolicy),
      required: input.required === undefined ? was.required : requiredOf(input.required),
      sessionPhase: input.sessionPhase === undefined ? was.sessionPhase : sessionPhaseOf(input.sessionPhase),
      minutes: input.minutes === undefined ? was.minutes : minutesOf(input.minutes),
    };
    if (Object.entries(next).every(([k, v]) => was[k as keyof typeof next] === v)) return { changed: false };
    if (next.code !== was.code && (await released(tx, { activityId: was.id }))) refuse("released");
    await tx.update(workbookActivities).set({ ...next, updatedAt: new Date() }).where(eq(workbookActivities.id, was.id));
    await audit(tx, actor, "activity_updated", "workbook_activity", was.id);
    return { changed: true };
  });
}

export function orderActivities(db: Db, actor: Actor, input: { moduleId: string; activityIds: string[] }) {
  return asAdmin(db, actor, async (tx) => {
    const parent = await lockModule(tx, input.moduleId);
    const held = await tx
      .select({ id: workbookActivities.id })
      .from(workbookActivities)
      .where(and(eq(workbookActivities.moduleId, parent.id), isNull(workbookActivities.archivedAt)))
      .orderBy(asc(workbookActivities.id))
      .for(NO_KEY_UPDATE);
    if (!sameSet(input.activityIds, held.map((a) => a.id))) refuse("conflict");
    for (const [i, id] of input.activityIds.entries()) await tx.update(workbookActivities).set({ position: i + 1, updatedAt: new Date() }).where(eq(workbookActivities.id, id));
    await audit(tx, actor, "activities_reordered", "workbook_module", parent.id, { activityIds: input.activityIds });
    return {};
  });
}

export function archiveActivity(db: Db, actor: Actor, input: { activityId: string; archived: boolean }) {
  return asAdmin(db, actor, async (tx) => {
    const archived = archivedOf(input.archived);
    const was = await lockActivity(tx, input.activityId);
    if (Boolean(was.archivedAt) === archived) return { changed: false };
    await tx.update(workbookActivities).set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() }).where(eq(workbookActivities.id, was.id));
    await audit(tx, actor, archived ? "activity_archived" : "activity_unarchived", "workbook_activity", was.id);
    return { changed: true };
  });
}

// ── the draft ───────────────────────────────────────────────────────────────

export const newestVersion = (tx: Tx, activityId: string) =>
  tx.select().from(workbookActivityVersions).where(eq(workbookActivityVersions.activityId, activityId)).orderBy(desc(workbookActivityVersions.versionNo)).limit(1);

/** The newest version of an activity: the draft when there is one. `hash` is what `saveDraft` takes as `base`. */
export function readDraft(db: Db, actor: Actor, input: { activityId: string }) {
  return asAdmin(db, actor, async (tx) => {
    ids(input.activityId);
    const [activity] = await tx.select({ id: workbookActivities.id }).from(workbookActivities).where(eq(workbookActivities.id, input.activityId));
    if (!activity) refuse("not_found");
    const [v] = await newestVersion(tx, input.activityId);
    return {
      versionId: v?.id ?? null,
      versionNo: v?.versionNo ?? 0,
      published: Boolean(v?.publishedAt),
      definition: (v?.definition ?? null) as unknown,
      hash: v ? sha256(v.definition) : null,
    };
  });
}

const MAX_DEFINITION_BYTES = 2097152;

/** `value` as the JSON it will be stored as, or a refusal: it must be one object of text the database can hold. */
function storableObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) refuse("invalid");
  let json: string;
  try {
    json = JSON.stringify(value, (k, v) => {
      if (UNSTORABLE.test(k) || (typeof v === "string" && UNSTORABLE.test(v))) throw new Error();
      return v as unknown;
    });
  } catch {
    refuse("invalid");
  }
  if (Buffer.byteLength(json) > MAX_DEFINITION_BYTES) refuse("too_large");
  return JSON.parse(json) as Record<string, unknown>;
}

/** What a draft may never be, finished or not: something the editor could not open again, or one id for two things. */
const FAULTS = ["unknown_key", "unknown_type", "bad_schema", "wrong_type", "bad_id", "duplicate_id"];

/** An id used twice where one is needed: among the parts and blocks, or inside one list. The parser looks only at a finished one. */
function repeatsAnId(definition: Record<string, unknown>): boolean {
  const all = new Set<unknown>();
  const list = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[];
  for (const p of list(definition.parts)) {
    for (const x of [p, ...list(p?.blocks)]) {
      if (all.has(x?.id)) return true;
      all.add(x?.id);
    }
  }
  const inside = (v: unknown): boolean => {
    if (Array.isArray(v)) {
      const ids = v.flatMap((x) => (x && typeof x === "object" && typeof x.id === "string" && ID_PATTERN.test(x.id) ? [x.id] : []));
      return new Set(ids).size < ids.length || v.some(inside);
    }
    return Boolean(v) && typeof v === "object" && Object.values(v as object).some(inside);
  };
  return inside(definition);
}

/** `value` as a draft that may be stored: the shared parser finds no fault beyond what is not written yet. */
function editable(value: unknown): Record<string, unknown> {
  const definition = storableObject(value);
  const parsed = parseActivity(definition);
  // A web address that is half typed reads as the wrong form; publishing still asks for a whole one.
  const faults = parsed.ok ? [] : parsed.problems.filter((p) => FAULTS.includes(p.code) && !(p.code === "wrong_type" && p.where.endsWith(".url")));
  if (faults.length || repeatsAnId(definition)) refuse("invalid", { problems: faults });
  return definition;
}

/** Can the editor open what is stored? */
export function canEdit(definition: unknown): boolean {
  try {
    editable(definition);
    return true;
  } catch (err) {
    if (err instanceof Refusal) return false;
    throw err;
  }
}

const marked = (definition: unknown): unknown[] => {
  const reviewed = (definition as { reviewed?: unknown } | undefined)?.reviewed;
  return Array.isArray(reviewed) ? reviewed : [];
};

/** Who saved a version last. A new person always gets a new audit row, so the newest names them. */
async function lastSaved(tx: Tx, versionId: string) {
  const [last] = await tx
    .select({ userId: auditLog.userId, name: users.name, at: auditLog.createdAt })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(eq(auditLog.entityType, "workbook_activity_version"), eq(auditLog.entityId, versionId), eq(auditLog.action, "workbook.draft_saved")))
    .orderBy(desc(auditLog.createdAt))
    .limit(1);
  return last;
}

/**
 * The one draft of an activity, which need not be complete yet. `base` is the
 * `hash` the editor was given (null when there was no version), so two
 * administrators do not overwrite each other. Saving what is there already
 * changes nothing, so a repeated request is harmless. A language newly listed
 * as `reviewed` needs the reviewer's name in `reviewers`; it goes to the audit log.
 */
export function saveDraft(db: Db, actor: Actor, input: { activityId: string; definition: unknown; base: string | null; reviewers?: Partial<Record<"hi" | "bo", string>> }) {
  return asAdmin(db, actor, async (tx) => {
    const definition = editable(input.definition);
    const activity = await lockContent(tx, input.activityId);
    const [newest] = await newestVersion(tx, activity.id);
    const hash = sha256(definition);
    const had = newest ? sha256(newest.definition) : null;
    if (newest && had === hash) return { versionId: newest.id, versionNo: newest.versionNo, hash, changed: false };
    if ((input.base ?? null) !== had) refuse("conflict");
    const reviews = marked(definition)
      .filter((language) => !marked(newest?.definition).includes(language))
      .map((language) => ({ language, reviewer: line(input.reviewers?.[language as "hi" | "bo"], 120) ?? refuse("reviewer_required") }));
    const draft = newest && !newest.publishedAt ? newest : null;
    const versionNo = draft?.versionNo ?? (newest?.versionNo ?? 0) + 1;
    const [row] = draft
      ? await tx.update(workbookActivityVersions).set({ definition, updatedAt: new Date() }).where(eq(workbookActivityVersions.id, draft.id)).returning({ id: workbookActivityVersions.id })
      : await tx.insert(workbookActivityVersions).values({ activityId: activity.id, versionNo, definition }).returning({ id: workbookActivityVersions.id });
    // The editor saves every few seconds and the audit log is never emptied: one row for an hour of one person's work.
    const last = await lastSaved(tx, row!.id);
    if (last?.userId !== actor.id || Date.now() - last.at.getTime() >= 3_600_000) {
      await audit(tx, actor, "draft_saved", "workbook_activity_version", row!.id, { activityId: activity.id, versionNo });
    }
    for (const review of reviews) await audit(tx, actor, "translation_reviewed", "workbook_activity_version", row!.id, { activityId: activity.id, versionNo, ...review });
    return { versionId: row!.id, versionNo, hash, changed: true };
  });
}

/** The newest version with who saved it last and when: what the editor shows when somebody else changed it. */
export function editorDraft(db: Db, actor: Actor, input: { activityId: string }) {
  return asAdmin(db, actor, async (tx) => {
    ids(input.activityId);
    const [v] = await newestVersion(tx, input.activityId);
    if (!v) refuse("not_found");
    const last = await lastSaved(tx, v.id);
    return { definition: v.definition as unknown, hash: sha256(v.definition), by: last?.name ?? null, at: v.updatedAt };
  });
}
