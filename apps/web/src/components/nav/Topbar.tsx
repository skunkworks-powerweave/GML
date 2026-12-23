// Topbar (desktop). Breadcrumbs, search, language, help, bell and the user
// pill, in the Goldenmile design's 64px white header (2026-10). Started as a
// 1:1 port of `shell.jsx::Topbar`, plus the help button: the HelpPanel (spec
// 122) was mounted everywhere with no control that opened it.
//
// Spec 125 — the bell aria-label, sign-out title and language picker labels
// pull their copy from next-intl `getTranslations()` so the chrome renders in
// the user's UI language. Pure server-side translation: no 'use client'.
//
// Spec 128 — three pieces of chrome that were previously hardcoded are now
// wired to real backend data:
//   1. The bell is a Link href="/inbox" with the live unread notifications
//      count rendered as a chip (`99+` past 99).
//   2. A new queue indicator chip surfaces the the job queue transcode queue depth
//      ("N processing · K waiting · M failed") and hides when all zero.
//   3. Counts arrive as props from `(authenticated)/layout.tsx`, which calls
//      the React.cache'd loaders in `@/lib/chrome-counts`.
//
// Spec 155 — the language picker is now a real switcher. The summary chip
// reflects the user's CURRENT locale (EN / हि / བོ) and clicking a row PUTs
// to /api/user-prefs with `{ uiLanguage }` then reloads the document so the
// NextIntlClientProvider in (authenticated)/layout.tsx re-mounts with the
// new messages bundle. See `./LanguagePicker.tsx` for the client island.
//
// The search box is QuickFind's own trigger (the panel mounted once in the
// layout), labelled with QuickFind's placeholder; Ctrl K opens it too.

import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { signOut } from "@/auth";
import { formatBellBadge, formatQueueLabel, type QueueDepth } from "@/lib/chrome-counts";
import type { RoleName } from "@gml/shared/auth/roles";
import type { Locale } from "@/i18n/config";
import { Breadcrumbs } from "./Breadcrumbs";
import { HelpButton } from "@/components/help/HelpButton";
import { QuickFindTrigger } from "@/components/quickfind/QuickFindTrigger";
import { Icon } from "./Icon";
import LanguagePicker from "./LanguagePicker";
import { SignOutButton } from "./SignOutButton";

type TopbarProps = {
  user: { name?: string | null; email?: string | null; role: RoleName; image?: string | null; programmes?: boolean };
  breadcrumbs?: string[];
  /** Spec 128 — unread notifications count. Defaults to 0 → bell shows no chip. */
  unreadCount?: number;
  /** Spec 128 — transcode queue depth. Defaults to empty → chip hidden. */
  queueDepth?: QueueDepth;
  /**
   * Spec 155 — current UI locale (from `user_prefs.uiLanguage`, normalised in
   * the authenticated layout). The LanguagePicker island reads this to render
   * the active chip and mark the currently-selected option.
   */
  locale?: Locale;
};

/** QuickFind's keyboard shortcut, as printed on the keys. */
const SHORTCUT = "Ctrl K";

function initials(name?: string | null, email?: string | null): string {
  const src = name ?? email ?? "?";
  const parts = src.replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.|Mohd\.)\s+/i, "").trim().split(/\s+/);
  return (parts[0]?.[0] ?? "?").toUpperCase() + (parts[1]?.[0] ?? "").toUpperCase();
}

export async function Topbar({
  user,
  breadcrumbs = [],
  unreadCount = 0,
  queueDepth,
  locale = "en",
}: TopbarProps) {
  const tAction = await getTranslations("action");
  const tLanguage = await getTranslations("language");
  // The role and the trail's landmark name were English literals (an own
  // ROLE_LABEL map; aria-label="Breadcrumb") in every locale.
  const tRole = await getTranslations("role");
  const tCrumb = await getTranslations("crumb");
  const tStatus = await getTranslations("status");
  const tFind = await getTranslations("home.client.quickFind");
  const t = await getTranslations("home.chrome");
  const bellBadge = formatBellBadge(unreadCount);
  const queueLabel = queueDepth ? formatQueueLabel(queueDepth, (part, count) => t(`queue.${part}`, { count })) : null;
  return (
    <header
      className="gml-topbar"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        minHeight: 64,
        padding: "8px 20px",
        borderBottom: "1px solid var(--line)",
        background: "var(--card-hi)",
        position: "sticky",
        top: 0,
        zIndex: 10,
      }}
    >
      {/* The role as an eyebrow over the trail, whose current page reads as
          the header's title (globals.css, .gml-topbar nav). */}
      <div style={{ flex: "1 1 auto", minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center", gap: 1 }}>
        <div style={{ fontSize: 11.5, lineHeight: 1.2, color: "var(--slate-3)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {tRole(user.role)}
        </div>
        {/* Breadcrumbs. An explicit list still wins; otherwise they are derived
            from the URL, because the layout that renders this cannot see the page
            below it and so never supplied any. See Breadcrumbs.tsx. */}
        <nav
          aria-label={tCrumb("trail")}
          style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--ink-3)", overflow: "hidden" }}
        >
          {breadcrumbs.length === 0 ? (
            <Breadcrumbs programmes={user.programmes === true} />
          ) : (
            breadcrumbs.map((crumb, i) => (
              <span key={i} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {i > 0 ? <span aria-hidden="true" style={{ color: "var(--ink-4)" }}>›</span> : null}
                <span
                  style={{ color: i === breadcrumbs.length - 1 ? "var(--ink)" : "var(--ink-3)", fontWeight: i === breadcrumbs.length - 1 ? 600 : 400 }}
                  aria-current={i === breadcrumbs.length - 1 ? "page" : undefined}
                >
                  {crumb}
                </span>
              </span>
            ))
          )}
        </nav>
      </div>

      {/* Right cluster. Its search box gives way first when the trail is long (globals.css). */}
      <div className="gml-topbar-right" style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {/* Queue indicator — surfaces the job queue transcode queue depth (spec 128).
            Hidden when active/waiting/failed are all zero so the chrome stays
            quiet on idle systems. The tooltip was an English literal in every
            locale. */}
        {queueLabel ? (
          <span
            data-testid="topbar-queue-indicator"
            title={tStatus("queueDepth")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              height: 26,
              padding: "0 10px",
              borderRadius: 999,
              background: "var(--amber-tint)",
              color: "var(--amber-text)",
              fontSize: 12,
              fontWeight: 600,
              whiteSpace: "nowrap",
            }}
          >
            {queueLabel}
          </span>
        ) : null}

        {/* Search: opens QuickFind, the panel the layout mounts once. */}
        <QuickFindTrigger className="gml-topbar-search">
          <Icon name="search" size={17} stroke={1.7} />
          <span className="gml-topbar-search-label">{tFind("placeholder")}</span>
          <span className="gml-topbar-search-kbd" aria-hidden="true">
            {SHORTCUT}
          </span>
        </QuickFindTrigger>

        {/* Spec 155 — real language picker (client island). The button label
            reflects the user's CURRENT locale and selecting an option PUTs
            to /api/user-prefs then reloads the document so the
            NextIntlClientProvider re-mounts with the new messages bundle.
            See `./LanguagePicker.tsx` for the implementation. */}
        <LanguagePicker current={locale} ariaLabel={tLanguage("pickerLabel")} />

        {/* Help. The wrapper carries data-help-anchor="topbar-help", the FTUX
            (spec 123) "Help is always here" coach-mark target. It used to sit
            on the bell below -- a link to /inbox -- so the tour spotlit the
            notifications and told users that was help. Exactly one element may
            carry it: FTUXTour uses querySelector, which takes the first. */}
        <span data-help-anchor="topbar-help" style={{ display: "inline-flex" }}>
          <HelpButton label={tAction("help")} />
        </span>

        {/* Bell — wired to real notifications.unread (spec 128). Renders as a
            Link to /inbox; chip shows '99+' past 99 (formatBellBadge). */}
        <Link
          href="/inbox"
          aria-label={tAction("notifications")}
          data-testid="topbar-bell"
          className="gml-icon-button"
          style={{
            position: "relative",
            display: "inline-grid",
            placeItems: "center",
            width: 38,
            height: 38,
            borderRadius: 9,
            border: "1px solid var(--line-2)",
            background: "var(--card-hi)",
            color: "var(--ink)",
            textDecoration: "none",
          }}
        >
          <Icon name="bell" size={18} stroke={1.6} />
          {bellBadge ? (
            <span
              data-testid="topbar-bell-badge"
              style={{
                position: "absolute",
                top: -5,
                right: -5,
                minWidth: 18,
                height: 18,
                padding: "0 5px",
                borderRadius: 999,
                background: "var(--error)",
                color: "#ffffff",
                border: "2px solid #ffffff",
                fontSize: 10.5,
                fontWeight: 700,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                lineHeight: 1,
              }}
            >
              {bellBadge}
            </span>
          ) : null}
        </Link>

        {/* User pill: a link to /settings. It WAS the sign-out submit
            button, with no menu and no confirmation, so clicking your own
            name -- how people look for their profile -- ended the session,
            and its accessible name (the name itself) never said so. The
            phone header already split the two; this matches it. */}
        <Link
          href="/settings"
          data-testid="topbar-settings-link"
          title={user.email ?? undefined}
          className="gml-account-pill"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 9,
            height: 42,
            padding: "0 12px 0 4px",
            border: "1px solid var(--line)",
            borderRadius: 999,
            background: "var(--card-hi)",
            color: "inherit",
            textDecoration: "none",
          }}
        >
          <span
            style={{
              width: 32,
              height: 32,
              flex: "none",
              borderRadius: "50%",
              background: "var(--navy)",
              color: "#ffffff",
              display: "inline-grid",
              placeItems: "center",
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            {initials(user.name, user.email)}
          </span>
          <span className="gml-account-pill-text" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", lineHeight: 1.2 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)", whiteSpace: "nowrap" }}>{user.name ?? user.email}</span>
            <span style={{ fontSize: 11.5, color: "var(--slate-3)", whiteSpace: "nowrap" }}>{tRole(user.role)}</span>
          </span>
        </Link>

        {/* Spec 169 — the submit button is a 'use client' SignOutButton
            island so the device-local QuickFind recents (spec 121) are
            cleared from localStorage BEFORE the server-action signOut
            fires. The wipe is best-effort and never blocks sign-out. */}
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <SignOutButton
            title={user.email ? t("signOutTitle", { email: user.email }) : tAction("signOut")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              height: 38,
              padding: "0 10px",
              border: "1px solid transparent",
              borderRadius: 9,
              background: "transparent",
              color: "var(--ink-3)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            <Icon name="logout" size={16} stroke={1.7} />
            {tAction("signOut")}
          </SignOutButton>
        </form>
      </div>
    </header>
  );
}
