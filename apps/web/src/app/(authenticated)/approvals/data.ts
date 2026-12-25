// What /approvals and /approvals/[id] read, as functions of the database so
// tests/behaviour can run them.
//
// WHO SEES WHAT is lib/approvals' decision, not this file's: the queue is
// listApprovals (the item types the viewer may decide, and within them only
// the items a handler's canDecide admits -- a mentor's own mentees -- or, for
// a reviewer through a handler's scope, the items that scope holds: a
// trainer's own cohort's attempts, spec 172 AP-E), and one request is visible
// on exactly the same terms. A request the viewer could not decide answers
// 404, whatever its id. Whoever decides nothing at all is sent to /forbidden
// (requireDecider): her system role is not the test, because a member or a
// teacher reviews through her programme role.

import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { db as appDb } from "@gml/db";
import { approvals, APPROVAL_ITEM_TYPES, type ApprovalItemType } from "@gml/db/schema";
import { ADMIN_ROLES, hasAnyRole } from "@gml/shared/auth/roles";
import { auth } from "@/auth";
import { decidableTypes, type ItemSummary } from "@/lib/approvals";
import { APPROVAL_HANDLERS } from "@/lib/approvals/registry";
import { accountRequestDetails, approvalHistory, type AccountRequestDetails } from "@/lib/approvals/account-requests";
import { actorFrom, type Actor, type Db } from "@/lib/visibility";
import { answersWithheld } from "@/lib/programmes/submission";

/**
 * The signed-in login and the item types she decides, by her role or within a
 * handler's scope. Without a session: /login. Deciding nothing: /forbidden.
 */
export async function requireDecider() {
  const actor = actorFrom(await auth());
  if (!actor) redirect("/login");
  const types = await decidableTypes(appDb as never, actor);
  if (types.length === 0) redirect("/forbidden");
  return { actor, types };
}

/** How `actor` decides the items of `type` she may decide: by her system role, or within the handler's scope (AP-E). */
export function grantKind(actor: Actor, type: ApprovalItemType): "role" | "scope" {
  return hasAnyRole(actor.role, APPROVAL_HANDLERS[type].deciderRoles) ? "role" : "scope";
}

/**
 * The item's own page, when it is not the request page itself and the viewer
 * may open it: an administrator's page (an attempt's /admin page) is no link
 * for the trainer who reviews the attempt here.
 */
export function recordLink(actor: Actor, summary: ItemSummary | null | undefined, openHref: string): string | null {
  const href = summary?.href;
  if (!href || href === openHref) return null;
  return href.startsWith("/admin/") && !hasAnyRole(actor.role, ADMIN_ROLES) ? null : href;
}

/** The queue's status tabs, in order. */
export const APPROVAL_STATUSES = ["pending", "approved", "changes_requested", "rejected"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** A status as a chip colour. */
export const STATUS_CHIP: Record<string, string> = {
  pending: "chip chip-saffron",
  approved: "chip chip-lichen",
  changes_requested: "chip chip-indigo",
  rejected: "chip chip-rust",
};

export function parseStatus(raw: unknown): ApprovalStatus {
  return (APPROVAL_STATUSES as readonly unknown[]).includes(raw) ? (raw as ApprovalStatus) : "pending";
}

/** The type filter, only ever one the viewer may decide. */
export function parseType(raw: unknown, allowed: ApprovalItemType[]): ApprovalItemType | undefined {
  return (APPROVAL_ITEM_TYPES as readonly unknown[]).includes(raw) && allowed.includes(raw as ApprovalItemType)
    ? (raw as ApprovalItemType)
    : undefined;
}

/** Who sent and who decided a request, as login ids (null: none, or removed since). */
export type RequestLogins = { submittedByUserId: string | null; decidedByUserId: string | null };

/**
 * The sender and decider ids of each of `ids`. A reviewer through a scope
 * reads names only (SEC-5), so a null label is either a login with no name on
 * file (approvals queue.unnamed) or no login at all (queue.someone): the id
 * tells them apart.
 */
export async function requestLogins(db: Db, ids: string[]): Promise<Map<string, RequestLogins>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: approvals.id, submittedByUserId: approvals.submittedByUserId, decidedByUserId: approvals.decidedByUserId })
    .from(approvals)
    .where(inArray(approvals.id, ids));
  return new Map(rows.map(({ id, ...logins }) => [id, logins]));
}

export type OpenedApproval = {
  approval: typeof approvals.$inferSelect;
  /** How the viewer decides it (decisionsFor). */
  grant: "role" | "scope";
  summary: ItemSummary | null;
  history: (Awaited<ReturnType<typeof approvalHistory>>[number] & RequestLogins)[];
  account: AccountRequestDetails | null;
};

/** One request with its item's whole history, or null when `actor` may not decide it. */
export async function openApproval(db: Db, actor: Actor, approvalId: string): Promise<OpenedApproval | null> {
  const [approval] = await db.select().from(approvals).where(eq(approvals.id, approvalId)).limit(1);
  if (!approval) return null;
  const handler = APPROVAL_HANDLERS[approval.itemType];
  const grant = grantKind(actor, approval.itemType);
  if (grant === "role") {
    if (handler.canDecide && !(await handler.canDecide(db, actor, approval.itemId))) return null;
  } else {
    // Her scope, as her queue applies it: the same SQL, on this one request.
    const scope = await handler.scopeFor?.(db, actor);
    if (!scope) return null;
    const [inScope] = await db.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.id, approval.id), scope)).limit(1);
    if (!inScope) return null;
  }

  const [summaries, history, account] = await Promise.all([
    handler.describe(db, [approval.itemId]),
    // Names only, never an e-mail, for a reviewer through a scope (SEC-5), as in her queue.
    approvalHistory(db, approval.itemType, approval.itemId, grant === "role" ? "nameOrEmail" : "name"),
    approval.itemType === "account_request"
      ? accountRequestDetails(db, [approval.itemId]).then((m) => m.get(approval.itemId) ?? null)
      : Promise.resolve(null),
  ]);
  const logins = await requestLogins(db, history.map((h) => h.id));
  // The words of a request can quote an answer: they are withheld with it.
  const silent = approval.itemType === "assignment_submission" && (await answersWithheld(db, approval.itemId)) ? { note: null, comment: null } : {};
  return {
    approval: { ...approval, ...silent },
    grant,
    summary: summaries.get(approval.itemId) ?? null,
    history: history.map((h) => ({ submittedByUserId: null, decidedByUserId: null, ...h, ...logins.get(h.id), ...silent })),
    account,
  };
}
