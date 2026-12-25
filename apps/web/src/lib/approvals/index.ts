import "server-only";

// The approvals queue: one place where everything that needs a decision waits.
//
//   submitForApproval   the owner sends an item: a pending row is recorded,
//                       the item's handler marks it (e.g. a session becomes
//                       "pending"), the approvers get an inbox message
//   decideApproval      an approver approves, requests changes or rejects:
//                       the row records who, when and why, the handler applies
//                       it to the item, the submitter gets an inbox message.
//                       Never the submitter herself (own_request)
//   listApprovals /     the queue and its count, for what the viewer may decide
//   pendingApprovalCount
//   latestApprovals     each item's most recent request: its state and the
//                       approver's comment, shown to the owner
//
// Who decides: a system role in the handler's deciderRoles, or the handler's
// own scope (scopeFor; spec 172 AP-E, a trainer who reviews her cohort's
// attempts). A scope is applied in SQL, before the queue's limit, and read
// again under lock inside the decision's transaction.
//
// Both writes run in one transaction with the handler's own change, so an
// item is never "approved" in the queue and still "pending" on its page. A
// decision is taken only while the row is still pending (compare-and-set), so
// two approvers cannot both decide the same request. Every submission and
// decision is audited. Handlers: ./registry.ts. Design:
// docs/superpowers/specs/2026-09-28-teaching-records-design.md.

import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { APPROVAL_DECISIONS, approvals, notWorkbookRequest, users, type ApprovalDecision, type ApprovalItemType } from "@gml/db/schema";
import { hasAnyRole } from "@gml/shared/auth/roles";
import { recordAudit, recordAuditTx } from "@/lib/audit";
import { notifyLocalized } from "@/lib/notify-localized";
import type { Actor, Db } from "@/lib/visibility";
import { APPROVAL_HANDLERS } from "./registry";
import type { ApprovalHandler, DbOrTx, ItemSummary } from "./types";

export { isEditable } from "./handlers/records";
export type { ItemSummary } from "./types";

export type ApprovalResult =
  | { ok: true; approvalId: string }
  | { ok: false; error: "not_allowed" | "already_pending" | "not_pending" | "comment_required" | "not_found" | "decision_not_allowed" | "own_request" };

/** The notification kind approvals write (lib/notification-kinds.ts). */
const NOTIFY_KIND = "approval";

async function defaultApprovers(db: Db, roles: readonly string[]): Promise<string[]> {
  const rows = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(eq(users.active, true), inArray(users.role, roles as never)));
  return rows.map((r) => r.id);
}

/** How `actor` may decide items of this kind: by her role, within the handler's scope (AP-E), or not at all. */
async function grantOf(db: DbOrTx, handler: ApprovalHandler, actor: Actor, opts?: { lock?: boolean }): Promise<"role" | SQL | null> {
  if (hasAnyRole(actor.role, handler.deciderRoles)) return "role";
  return (await handler.scopeFor?.(db, actor, opts)) ?? null;
}

/** Every kind of item `actor` may decide, with how. */
async function grantsOf(db: DbOrTx, actor: Actor): Promise<Map<ApprovalItemType, "role" | SQL>> {
  const types = Object.keys(APPROVAL_HANDLERS) as ApprovalItemType[];
  const grants = await Promise.all(types.map((t) => grantOf(db, APPROVAL_HANDLERS[t], actor)));
  return new Map(types.flatMap((t, i) => (grants[i] ? [[t, grants[i]] as const] : [])));
}

/** Send `itemId` of `itemType` for approval, as `actor`, with an optional note. */
export async function submitForApproval(
  db: Db,
  input: { itemType: ApprovalItemType; itemId: string; actor: Actor; note?: string | null },
): Promise<ApprovalResult> {
  const handler = APPROVAL_HANDLERS[input.itemType];
  if (!(await handler.canSubmit(db, input.actor, input.itemId))) return { ok: false, error: "not_allowed" };

  let approvalId: string;
  try {
    approvalId = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(approvals)
        .values({
          itemType: input.itemType,
          itemId: input.itemId,
          note: input.note?.trim() || null,
          submittedByUserId: input.actor.id,
        })
        .returning({ id: approvals.id });
      await handler.onSubmit?.(tx, input.itemId);
      if (handler.auditInTransaction) await recordAuditTx(tx, submittedAudit(input, row!.id));
      return row!.id;
    });
  } catch (err) {
    // approvals_one_pending_uq: this item already has an open request.
    if ((err as { code?: string }).code === "23505" || (err as { cause?: { code?: string } }).cause?.code === "23505") {
      return { ok: false, error: "already_pending" };
    }
    throw err;
  }

  if (!handler.auditInTransaction) await recordAudit(submittedAudit(input, approvalId));

  const summary = (await handler.describe(db, [input.itemId])).get(input.itemId);
  const approverIds = handler.approverUserIds
    ? await handler.approverUserIds(db, input.itemId)
    : await defaultApprovers(db, handler.deciderRoles);
  await notifyLocalized(
    db,
    "approvals",
    approverIds.map((userId) => ({
      userId,
      kind: NOTIFY_KIND,
      entityType: "approval",
      entityId: approvalId,
      text: (t) => ({
        subject: t("notify.submitted", { kind: t(`kinds.${input.itemType}`), title: summary?.title ?? "" }),
        body: input.note?.trim() || null,
      }),
    })),
    { excludeUserId: input.actor.id },
  );
  return { ok: true, approvalId };
}

const submittedAudit = (input: { itemType: ApprovalItemType; itemId: string; actor: Actor }, approvalId: string) => ({
  action: "approval.submitted",
  entityType: input.itemType,
  entityId: input.itemId,
  userId: input.actor.id,
  metadata: { approvalId },
});

/** Decide a pending request. Changes requested and rejections need a comment. */
export async function decideApproval(
  db: Db,
  input: { approvalId: string; decision: ApprovalDecision; comment?: string | null; actor: Actor },
): Promise<ApprovalResult> {
  const comment = input.comment?.trim() || null;
  if (input.decision !== "approved" && !comment) return { ok: false, error: "comment_required" };

  const [row] = await db.select().from(approvals).where(eq(approvals.id, input.approvalId)).limit(1);
  if (!row) return { ok: false, error: "not_found" };
  if (row.status !== "pending") return { ok: false, error: "not_pending" };
  const handler = APPROVAL_HANDLERS[row.itemType];
  const grant = await grantOf(db, handler, input.actor);
  if (!grant) return { ok: false, error: "not_allowed" };
  // No self-review (plan E.8), for every item type: a login can both submit and
  // decide (a teacher made an admin after she enrolled; a mentor's own clip).
  if (row.submittedByUserId === input.actor.id) return { ok: false, error: "own_request" };
  if (grant === "role" && handler.canDecide && !(await handler.canDecide(db, input.actor, row.itemId))) {
    return { ok: false, error: "not_allowed" };
  }
  if (!decisionsFor(row.itemType, grant === "role" ? "role" : "scope").includes(input.decision)) {
    return { ok: false, error: "decision_not_allowed" };
  }

  const decidedAudit = () => ({
    action: "approval.decided",
    entityType: row.itemType,
    entityId: row.itemId,
    userId: input.actor.id,
    metadata: { approvalId: row.id, decision: input.decision },
  });
  const refused = await db.transaction(async (tx): Promise<"not_allowed" | "not_pending" | null> => {
    if (grant !== "role") {
      // Her scope again, her reviewing roles held FOR SHARE until this commits:
      // a revoke that came first is seen here, one that comes later waits.
      const again = await handler.scopeFor!(tx, input.actor, { lock: true });
      const [inScope] = again
        ? await tx.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.id, row.id), again)).limit(1)
        : [];
      if (!inScope) return "not_allowed";
    }
    const [updated] = await tx
      .update(approvals)
      .set({ status: input.decision, decidedByUserId: input.actor.id, decidedAt: new Date(), comment })
      .where(and(eq(approvals.id, row.id), eq(approvals.status, "pending")))
      .returning({ id: approvals.id });
    if (!updated) return "not_pending";
    await handler.onDecision(tx, row.itemId, input.decision, { actor: input.actor, comment });
    if (handler.auditInTransaction) await recordAuditTx(tx, decidedAudit());
    return null;
  });
  if (refused) return { ok: false, error: refused };

  if (!handler.auditInTransaction) await recordAudit(decidedAudit());

  if (row.submittedByUserId) {
    const summary = (await handler.describe(db, [row.itemId])).get(row.itemId);
    await notifyLocalized(db, "approvals", [
      {
        userId: row.submittedByUserId,
        kind: NOTIFY_KIND,
        entityType: row.itemType,
        entityId: row.itemId,
        text: (t) => ({
          subject: t(`notify.${input.decision}`, { kind: t(`kinds.${row.itemType}`), title: summary?.title ?? "" }),
          body: comment,
        }),
      },
    ]);
  }
  return { ok: true, approvalId: row.id };
}

/**
 * The decisions an item of this type takes (all three unless its handler
 * narrows them); for a decider through the handler's scope, its scopedDecisions.
 */
export function decisionsFor(type: ApprovalItemType, grant: "role" | "scope" = "role"): readonly ApprovalDecision[] {
  const handler = APPROVAL_HANDLERS[type];
  return (grant === "scope" && handler.scopedDecisions) || handler.decisions || APPROVAL_DECISIONS;
}

/** The item types `actor` may decide, by her role or within a handler's scope. */
export async function decidableTypes(db: DbOrTx, actor: Actor): Promise<ApprovalItemType[]> {
  return [...(await grantsOf(db, actor)).keys()];
}

/** Does `actor`'s system role decide some kind of item? A reviewer through a scope alone does not. */
export function decidesByRole(actor: Actor): boolean {
  return Object.values(APPROVAL_HANDLERS).some((h) => hasAnyRole(actor.role, h.deciderRoles));
}

export type QueueEntry = {
  id: string;
  itemType: ApprovalItemType;
  itemId: string;
  status: string;
  note: string | null;
  submittedAt: Date;
  submittedBy: string | null;
  submittedByUserId: string | null;
  decidedAt: Date | null;
  decidedBy: string | null;
  comment: string | null;
  summary: ItemSummary | null;
};

/**
 * The queue `actor` sees: requests of the types they may decide, filtered by
 * status (default pending), newest first. Items a handler's canDecide refuses
 * (another mentor's mentee) are left out, and so are the pending requests the
 * viewer sent herself: she may not decide them (own_request), so they are not
 * waiting on her, in the list or in the menu badge that counts it. A kind she
 * decides within a handler's scope is narrowed in SQL, before the limit, and
 * its people are named by name only, never by e-mail (SEC-5).
 */
export async function listApprovals(
  db: Db,
  actor: Actor,
  opts: { status?: string; itemType?: ApprovalItemType; limit?: number } = {},
): Promise<QueueEntry[]> {
  const grants = await grantsOf(db, actor);
  const types = [...grants.keys()].filter((t) => !opts.itemType || t === opts.itemType);
  if (types.length === 0) return [];
  const status = opts.status ?? "pending";
  const submitter = sql<string | null>`(select coalesce(u.name, u.email) from users u where u.id = ${approvals.submittedByUserId})`;
  const decider = sql<string | null>`(select coalesce(u.name, u.email) from users u where u.id = ${approvals.decidedByUserId})`;
  const submitterName = sql<string | null>`(select nullif(btrim(u.name), '') from users u where u.id = ${approvals.submittedByUserId})`;
  const deciderName = sql<string | null>`(select nullif(btrim(u.name), '') from users u where u.id = ${approvals.decidedByUserId})`;
  // Words about workbook answers are read on the request itself, where consent is asked and the opening is recorded.
  const silent = (words: typeof approvals.note | typeof approvals.comment) => sql<string | null>`case when ${notWorkbookRequest} then ${words} end`;
  const rows = await db
    .select({
      id: approvals.id,
      itemType: approvals.itemType,
      itemId: approvals.itemId,
      status: approvals.status,
      note: silent(approvals.note),
      submittedAt: approvals.submittedAt,
      submittedBy: submitter,
      submittedByUserId: approvals.submittedByUserId,
      decidedAt: approvals.decidedAt,
      decidedBy: decider,
      comment: silent(approvals.comment),
      submitterName,
      deciderName,
    })
    .from(approvals)
    .where(
      and(
        or(...types.map((t) => (grants.get(t) === "role" ? eq(approvals.itemType, t) : and(eq(approvals.itemType, t), grants.get(t) as SQL)))),
        eq(approvals.status, status),
        // Null-safe: a request nobody submitted (a form, a legacy row) is everyone's to decide.
        status === "pending" ? sql`${approvals.submittedByUserId} is distinct from ${actor.id}` : undefined,
      ),
    )
    .orderBy(desc(approvals.submittedAt))
    .limit(opts.limit ?? 200);

  const out: QueueEntry[] = [];
  for (const type of types) {
    const mine = rows.filter((r) => r.itemType === type);
    if (mine.length === 0) continue;
    const handler = APPROVAL_HANDLERS[type];
    const byRole = grants.get(type) === "role";
    const summaries = await handler.describe(db, mine.map((r) => r.itemId));
    for (const { submitterName, deciderName, ...r } of mine) {
      if (byRole && handler.canDecide && !(await handler.canDecide(db, actor, r.itemId))) continue;
      out.push({
        ...r,
        ...(byRole ? {} : { submittedBy: submitterName, decidedBy: deciderName }),
        itemType: type,
        summary: summaries.get(r.itemId) ?? null,
      });
    }
  }
  return out.sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime());
}

/** How many requests wait on `actor` (the menu badge). */
export async function pendingApprovalCount(db: Db, actor: Actor): Promise<number> {
  return (await listApprovals(db, actor, { status: "pending" })).length;
}

/** Each item's most recent request -- its state and the approver's comment -- for the owner's pages. */
export async function latestApprovals(db: Db, itemType: ApprovalItemType, itemIds: string[]) {
  const out = new Map<
    string,
    { status: string; comment: string | null; decidedAt: Date | null; submittedAt: Date; submittedByUserId: string | null }
  >();
  if (itemIds.length === 0) return out;
  const rows = await db
    .select({
      itemId: approvals.itemId,
      status: approvals.status,
      comment: approvals.comment,
      decidedAt: approvals.decidedAt,
      submittedAt: approvals.submittedAt,
      submittedByUserId: approvals.submittedByUserId,
    })
    .from(approvals)
    .where(and(eq(approvals.itemType, itemType), inArray(approvals.itemId, itemIds)))
    .orderBy(desc(approvals.submittedAt));
  for (const r of rows) if (!out.has(r.itemId)) out.set(r.itemId, r);
  return out;
}
