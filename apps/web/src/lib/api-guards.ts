import "server-only";
import { NextResponse } from "next/server";
import { auth, bearerSession } from "@/auth";
import { hasAnyRole, type RoleName } from "@gml/shared/auth/roles";
import { APP_VERSION_HEADER } from "@gml/shared/api-contracts/app/common";
import { appApiOn, appVersionRefused } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import type { Session } from "@/auth";

/**
 * Authorization guard for ROUTE HANDLERS.
 *
 * `requireRole()` in lib/guards.tsx calls `redirect()`, which is right for a
 * page but wrong for an API: a fetch/curl caller gets a 307 to /forbidden
 * instead of a status it can branch on, and a client following redirects sees
 * an HTML page where it expected JSON.
 *
 * It also puts the check AT the boundary. The admin CSV routes previously had
 * no auth code at all -- the only guard lived two files away inside csv.ts, so
 * the authorization property of a public endpoint was not visible in the
 * endpoint. Any refactor of that helper silently opened both routes.
 *
 * Returns either `{ session }` or `{ response }`; callers return the response.
 *
 * `request` is for the routes of the phone app (/api/app/v1) ONLY: with it, the
 * caller is whoever its bearer token names (appSession); without it, whoever
 * the session cookie names. Never one in place of the other.
 */
export async function requireApiRole(
  roles: readonly RoleName[],
  request?: Request,
): Promise<{ session: Session; response?: never } | { session?: never; response: NextResponse }> {
  if (request) {
    const gate = await appSession(request);
    return gate.session && !hasAnyRole(gate.session.user.role, roles) ? { response: appError("forbidden", 403) } : gate;
  }
  const session = await auth();
  if (!session?.user?.id) {
    return {
      response: NextResponse.json({ error: "unauthenticated" }, { status: 401 }),
    };
  }
  if (!hasAnyRole(session.user.role, roles)) {
    return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  }
  return { session };
}

/**
 * What a request of the app may do although others are refused. "leaving": she signs out, also when a new password is
 * due and from an app that is too old. "anyVersion": only the version is not looked at.
 */
type Allowance = "leaving" | "anyVersion";

/** Session-only variant for endpoints open to any signed-in user. `request`: as for requireApiRole. */
export async function requireApiSession(
  request?: Request,
  allow?: Allowance,
): Promise<{ session: Session; response?: never } | { session?: never; response: NextResponse }> {
  if (request) return appSession(request, allow);
  const session = await auth();
  if (!session?.user?.id) {
    return {
      response: NextResponse.json({ error: "unauthenticated" }, { status: 401 }),
    };
  }
  return { session };
}

/** A refusal of an app route: a code, kept by nobody. Without the header a 404 may be cached. */
export const appError = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });

/** The app API is not there unless APP_API=on: the 404 to return, or null. The guard asks this first; a route that reads its body before the guard asks it itself. */
export const appApiOff = () => (appApiOn() ? null : appError("not_found", 404));

/** 426 for an app older than this server takes, or null. What she has not sent stays on her phone. */
export const appTooOld = (request: Request) => (appVersionRefused(request.headers.get(APP_VERSION_HEADER)) ? appError("update_required", 426) : null);

/** The access token of an app request, from its Authorization header and nowhere else. */
export const bearerToken = (request: Request) => /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;

/** Who an app request comes from. No cookie is read, so another site's page cannot make a browser send one. */
async function appSession(request: Request, allow?: Allowance): Promise<{ session: Session; response?: never } | { session?: never; response: NextResponse }> {
  const off = appApiOff() ?? (allow ? null : appTooOld(request));
  if (off) return { response: off };
  const token = bearerToken(request);
  const session = token && (await bearerSession(token));
  if (session === "unavailable") return { response: appError("unavailable", 503) };
  if (!session) return { response: appError("unauthenticated", 401) };
  // On the website this is the proxy's redirect to /settings; nothing redirects a phone.
  if (session.user.mustChangePassword && allow !== "leaving") return { response: appError("password_change_required", 403) };
  return { session };
}

/**
 * A per-user throttle for an endpoint that writes to the append-only audit
 * log on every call: the 429 (or, when the limiter cannot count, a 503 --
 * fail closed, as lib/rate-limit.ts does) to return, or null to go on.
 */
export async function apiRateLimit(bucket: string, userId: string, limit: number, windowMs: number): Promise<NextResponse | null> {
  try {
    const rl = await rateLimit({ bucket, id: userId, limit, windowMs });
    if (rl.ok) return null;
    return NextResponse.json(
      { error: "rate_limited", retryAfterMs: rl.retryAfterMs },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil(rl.retryAfterMs / 1000))) } },
    );
  } catch {
    return NextResponse.json({ error: "rate_limit_unavailable" }, { status: 503 });
  }
}
