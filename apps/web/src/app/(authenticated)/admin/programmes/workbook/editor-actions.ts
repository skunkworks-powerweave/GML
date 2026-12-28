"use server";

// The curriculum editor's changes (spec 174, WP 4.3). As in actions.ts, the role is checked here and again inside
// every lib/workbook function, which also checks each id and everything that was sent.

import { redirect } from "next/navigation";
import { db } from "@gml/db";
import { ADMIN_ROLES, hasAnyRole } from "@gml/shared/auth/roles";
import { auth } from "@/auth";
import type { LoadReply, SaveInput, SaveReply } from "@/components/workbook/editor/autosave";
import { fromTemplate, TEMPLATE_POLICY, TEMPLATES, type Template } from "@/components/workbook/editor/model";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import {
  correctModule,
  createActivity,
  createModule,
  duplicateActivity,
  editorDraft,
  orderActivities,
  orderModules,
  saveDraft,
  updateModule,
} from "@/lib/workbook/curriculum";
import { draftProblems } from "@/lib/workbook/publish";
import { releaseModule } from "@/lib/workbook/release";
import { back } from "./ui";

const BASE = "/admin/programmes/workbook";

const text = (fd: FormData, k: string) => (typeof fd.get(k) === "string" ? (fd.get(k) as string) : "");
const ids = (fd: FormData, k: string) => text(fd, k).split(",").filter(Boolean);
const modulePath = (id: string) => (isUuid(id) ? `${BASE}/module/${id}` : BASE);
const activityPath = (id: string) => (isUuid(id) ? `${BASE}/${id}` : BASE);
const template = (fd: FormData): Template | undefined => TEMPLATES.find((t) => t === text(fd, "start"));

async function admin() {
  const session = await requireRole(["programme_admin", "super_admin"]);
  return { id: session.user.id, role: session.user.role };
}

// ── the draft: these answer, so that the page keeps what was typed ──────────

async function who() {
  const session = await auth();
  if (!session?.user?.id) return "signed_out" as const;
  return hasAnyRole(session.user.role, ADMIN_ROLES) ? { id: session.user.id, role: session.user.role } : ("forbidden" as const);
}

export async function saveDraftAction(input: SaveInput): Promise<SaveReply> {
  const actor = await who();
  if (typeof actor === "string") return { ok: false, error: actor };
  const saved = await saveDraft(db, actor, { activityId: input?.activityId, definition: input?.definition, base: input?.base ?? null, reviewers: input?.reviewers });
  if (!saved.ok) return { ok: false, error: saved.error };
  // What now stops publishing. None when what was sent is what is published.
  const found = await draftProblems(db, actor, { activityId: input.activityId });
  return { ok: true, hash: saved.hash, versionNo: saved.versionNo, changed: saved.changed, problems: found.ok ? found.problems : [] };
}

export async function loadDraftAction(activityId: string): Promise<LoadReply> {
  const actor = await who();
  if (typeof actor === "string") return { ok: false, error: actor };
  const found = await editorDraft(db, actor, { activityId });
  return found.ok ? { ok: true, definition: found.definition, hash: found.hash, by: found.by, at: found.at.toISOString() } : { ok: false, error: found.error };
}

// ── plain form posts ────────────────────────────────────────────────────────

export async function createModuleAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const result = await createModule(db, actor, { code: text(fd, "code"), content: { title: { en: text(fd, "title") }, outcomes: [] } });
  if (result.ok) redirect(`${modulePath(result.moduleId)}?notice=saved`);
  back(BASE, result, "saved");
}

/** The translations the form does not show are carried along. */
const words = (fd: FormData, k: string) => {
  const [en, hi, bo] = [text(fd, `${k}.en`), text(fd, `${k}.hi`), text(fd, `${k}.bo`)];
  return { en, ...(hi ? { hi } : {}), ...(bo ? { bo } : {}) };
};

/** With a code field, code and wording; without one (the module is released), a correction of the wording. */
export async function saveModuleAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const moduleId = text(fd, "moduleId");
  const outcomes = [];
  for (let i = 0; fd.has(`outcome${i}.en`) && i < 40; i++) if (text(fd, `outcome${i}.en`).trim()) outcomes.push(words(fd, `outcome${i}`));
  const content = { title: words(fd, "title"), outcomes };
  const result = fd.has("code") ? await updateModule(db, actor, { moduleId, code: text(fd, "code"), content }) : await correctModule(db, actor, { moduleId, content });
  back(modulePath(moduleId), result, "saved");
}

export async function orderModulesAction(fd: FormData): Promise<void> {
  const actor = await admin();
  back(BASE, await orderModules(db, actor, { moduleIds: ids(fd, "moduleIds") }), "saved");
}

export async function orderActivitiesAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const moduleId = text(fd, "moduleId");
  back(modulePath(moduleId), await orderActivities(db, actor, { moduleId, activityIds: ids(fd, "activityIds") }), "saved");
}

export async function createActivityAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const moduleId = text(fd, "moduleId");
  const start = template(fd);
  const result = start
    ? await createActivity(db, actor, { moduleId, code: text(fd, "code"), donePolicy: TEMPLATE_POLICY[start], definition: fromTemplate(start) })
    : ({ ok: false, error: "invalid" } as const);
  if (result.ok) redirect(`${activityPath(result.activityId)}?notice=saved`);
  back(modulePath(moduleId), result, "saved");
}

export async function duplicateActivityAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const activityId = text(fd, "activityId");
  const result = await duplicateActivity(db, actor, { activityId, code: text(fd, "code") });
  if (result.ok) redirect(`${activityPath(result.activityId)}?notice=saved`);
  back(activityPath(activityId), result, "saved");
}

/** The first draft of an activity that has no version yet. */
export async function startDraftAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const activityId = text(fd, "activityId");
  const start = template(fd);
  const result = start ? await saveDraft(db, actor, { activityId, definition: fromTemplate(start), base: null }) : ({ ok: false, error: "invalid" } as const);
  back(activityPath(activityId), result, "saved");
}

export async function releaseModuleAction(fd: FormData): Promise<void> {
  const actor = await admin();
  const moduleId = text(fd, "moduleId");
  const activities = fd.getAll("pick").map((v) => {
    const activityId = String(v);
    const required = text(fd, `required_${activityId}`);
    return {
      activityId,
      versionId: text(fd, `versionId_${activityId}`),
      required: required === "yes" ? true : required === "no" ? false : (required as unknown as boolean),
      donePolicy: text(fd, `donePolicy_${activityId}`),
    };
  });
  const result = await releaseModule(db, actor, {
    moduleId,
    cohortId: text(fd, "cohortId"),
    activities,
    opensAt: text(fd, "opensAt") || null,
    dueOn: text(fd, "dueOn") || null,
    reason: text(fd, "reason"),
  });
  back(modulePath(moduleId), result, "released", "#releases");
}
