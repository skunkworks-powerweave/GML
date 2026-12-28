// Forbidden — the 403 / auth-failure landing page.
//
// Renders distinct copy per `?reason=`, because a single generic "your role
// does not permit access" made degraded states indistinguishable from genuine
// role-gate failures -- a user whose session had simply expired was told they
// lacked permission, and went to ask an administrator for a role they already
// had.
//
// Reason matrix:
//
//   reason="rate_limited"       -> Supabase Auth refused further sign-in
//                                  attempts from this source.
//   reason="email_unavailable"  -> outbound email is not configured on this
//                                  deployment (AUTH_EMAIL_ENABLED unset), so
//                                  magic-link and self-service reset are off.
//                                  Steers the user to password sign-in.
//   reason="session_expired"    -> the access token aged out and could not be
//                                  refreshed. Encourages re-sign-in.
//   default                     -> role gate. proxy.ts rewrites here with an
//                                  explicit 403 (gate=role, below).
//
// THE `locked` VARIANT IS GONE, along with the machinery behind it. This page
// used to call auth() purely to read `session.user.locked_until` and render
// "try again in N minutes". That column no longer exists: the hand-rolled
// lockout it belonged to was a denial-of-service tool -- anyone who knew an
// address could lock it at will, the counter never decayed, so a single further
// guess re-locked it for another hour, indefinitely, at one request per hour.
// Supabase Auth rate-limits sign-in centrally with no per-account flag a
// stranger can set on someone else's behalf. Removing the read also removes a
// session lookup from a page that is, by definition, rendered to people who
// have just failed an authorization check.
//
// SM-1 audit anchor: this page is a passive rendering surface and writes
// nothing. The paths that redirect here write their own audit rows, so SM-1
// coverage is preserved at the source.

import { PublicHelp } from "@/components/tour/PublicHelp";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

type ForbiddenReason = "rate_limited" | "email_unavailable" | "session_expired" | "default";

/** Reason → its copy under home.forbidden, and where its button goes. */
const COPY: Record<ForbiddenReason, { key: string; href: string; action: "own" | "signIn" }> = {
  rate_limited: { key: "rateLimited", href: "/login", action: "own" },
  email_unavailable: { key: "emailUnavailable", href: "/login", action: "signIn" },
  session_expired: { key: "sessionExpired", href: "/login", action: "signIn" },
  default: { key: "default", href: "/", action: "own" },
};

const KNOWN_REASONS: ForbiddenReason[] = [
  "rate_limited",
  "email_unavailable",
  "session_expired",
];

function resolveReason(raw: string | undefined): ForbiddenReason {
  if (raw && (KNOWN_REASONS as readonly string[]).includes(raw)) {
    return raw as ForbiddenReason;
  }
  return "default";
}

export default async function Forbidden({
  searchParams,
}: {
  searchParams?: Promise<{ reason?: string }>;
}) {
  const sp: { reason?: string; gate?: string } = searchParams ? await searchParams : {};
  // proxy.ts rewrites a role refusal here with gate=role. This throws to app/forbidden.tsx, which
  // shows this same page with a 403.
  if (sp.gate === "role") forbidden();
  const reason = resolveReason(sp.reason);

  // In the reader's language (home.forbidden.<reason>); "Sign in" is the
  // chrome's own button label.
  const t = await getTranslations("home.forbidden");
  const tAction = await getTranslations("action");
  const copy = COPY[reason];
  const title = t(`${copy.key}.title`);
  const message = t(`${copy.key}.message`);
  const primaryHref = copy.href;
  const primaryLabel = copy.action === "signIn" ? tAction("signIn") : t(`${copy.key}.action`);

  return (
    <main
      className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-6 text-center"
      data-testid="forbidden-page"
      data-reason={reason}
    >
      <p className="text-5xl">403</p>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-sm text-neutral-600">{message}</p>
      <Link
        href={primaryHref}
        className="rounded-md bg-teal hover:bg-teal-deep px-4 py-2 text-sm text-white"
      >
        {primaryLabel}
      </Link>
      <PublicHelp page="forbidden" />
    </main>
  );
}
