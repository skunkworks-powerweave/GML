// Section-gate helpers, used by the gated layouts (assertSectionGate) and the
// gate-prompt page (spec 009). proxy.ts does not enforce gates.

import "server-only";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db } from "@gml/db";
import { sectionGates } from "@gml/db/schema";
import { activeGrant } from "./visibility";

// Mirrors the section_gate_slug enum in packages/db/src/schema/enums.ts.
// `admin` was omitted here, which is the type-level half of why that gate was
// inert.
export type GateSlug = "mentorship" | "observation" | "admin" | "tkt" | "ttt";

/**
 * Returns the current grant if any; null otherwise.
 *
 * The query itself is activeGrant() in lib/visibility.ts -- one definition of
 * "holds the section password", shared with the surfaces that re-serve gated
 * rows outside the section, and executed by tests/behaviour.
 */
export async function getActiveGrant(userId: string, slug: GateSlug) {
  return activeGrant(db, userId, slug);
}

/** Returns the current active gate password row (latest version). */
export async function getCurrentGate(slug: GateSlug) {
  const [row] = await db
    .select()
    .from(sectionGates)
    .where(eq(sectionGates.slug, slug))
    .orderBy(desc(sectionGates.version))
    .limit(1);
  return row ?? null;
}

/**
 * Server-side section-gate enforcement.
 *
 * THE BUG THIS CLOSES. Authorization for a gated section was a cookie whose
 * value was compared to the literal string "1":
 *
 *     if (reqCookies?.get?.(`gml-gate-${slug}`)?.value !== "1") redirect(...)
 *
 * Unsigned, not bound to a user, and never checked against the database. Any
 * authenticated user could send `Cookie: gml-gate-observation=1` and walk
 * straight in -- verified against a running stack, see docs/verification.md.
 * `section_gate_grants` was written on every successful unlock and then read by
 * nothing: getActiveGrant() above had ZERO call sites.
 *
 * It also made password ROTATION a no-op. /api/admin/gates/[slug]/rotate
 * deletes the grant rows and its own comment says that is what stops "a stale
 * grant cookie" working -- but since the decision never consulted those rows,
 * every issued cookie kept working for its full 8 hours after a rotation.
 * "Section-level rotatable passwords" is a stated hard requirement of this
 * product.
 *
 * Reading the grant makes rotation real: delete the rows and the very next
 * request re-prompts. The cookie stays, but only as a fast-redirect UX hint in
 * the proxy -- it is no longer the authorization decision.
 *
 * This runs in a server LAYOUT rather than the proxy because getActiveGrant is
 * `server-only` and uses Drizzle. One indexed lookup per gated request
 * (section_gate_grants_user_slug_idx covers user_id, gate_slug, expires_at).
 */
export async function assertSectionGate(
  userId: string,
  slug: GateSlug,
  nextPath: string,
): Promise<void> {
  const grant = await getActiveGrant(userId, slug);
  if (!grant) {
    redirect(`/gate/${slug}?next=${encodeURIComponent(nextPath)}`);
  }
}
