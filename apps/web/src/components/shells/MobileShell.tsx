// Mobile shell: top app bar + content + bottom tabs. Used for viewport ≤ 768px.
// Goldenmile design (2026-10): a 56px navy bar with the brand mark, search,
// the bell and the account controls; the destination's tab row under it
// (WorkspaceTabs, teacher and super_admin); the white tab bar at the bottom.
//
// Spec 125 — the BottomTabs subcomponent is an async server component (it
// calls `getTranslations()`), and so is this shell now: its own header
// controls -- "Sign out", the settings link's accessible name, the ? button's
// -- were English literals in every locale, while the desktop topbar's
// equivalents were translated. It used to stay sync for spec 026's
// "export function MobileShell" source pin, which now accepts `async`; RSC
// awaits async components at the render boundary.
//
// The help button stays where it was, floating above the tab bar's right end
// (MobileHelpFAB): the quiz and form runners keep their action bars clear of
// it, and the design's header has no room left for a fifth control.

import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { RoleName } from "@gml/shared/auth/roles";
import { signOut } from "@/auth";
import { formatBellBadge } from "@/lib/chrome-counts";
import { SignOutButton } from "@/components/nav/SignOutButton";
import { BottomTabs } from "@/components/nav/BottomTabs";
import { Icon } from "@/components/nav/Icon";
import { NetworkStatusServer } from "@/components/nav/NetworkStatusServer";
import { ConfidentialityFooter } from "@/components/ConfidentialityFooter";
import { MobileHelpFAB } from "@/components/MobileHelpFAB";
import { QuickFindTrigger } from "@/components/quickfind/QuickFindTrigger";
import { WorkspaceTabs } from "@/components/ui/WorkspaceTabs";
import type { NavCounts } from "@/lib/chrome-counts";
import { MAIN_CONTENT_ID, SkipLink } from "./SkipLink";

type MobileShellProps = {
  user: { id: string; name?: string | null; email?: string | null; role: RoleName; image?: string | null; training?: boolean; programmes?: boolean; learning?: boolean; reviews?: boolean };
  title?: string;
  activeTab?: string;
  /** Spec 128 — live nav counts forwarded to BottomTabs. */
  navCounts?: NavCounts;
  /** Spec 128 — unread notifications count; drives the inbox-tab dot. */
  unreadCount?: number;
  /** An administrator-set password must be replaced first; see BottomTabs. */
  navLocked?: boolean;
  children: ReactNode;
};

/** Out of sight, still read out: the standard clip pattern. */
const VISUALLY_HIDDEN: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
  border: 0,
};

/** Text on navy: the page tokens re-pointed for the bar, so the connection
 * status (NetworkStatus reads them) stays legible on it. */
const ON_NAVY = {
  "--ink-3": "#afc0db",
  "--ink-4": "#8c9ab3",
  "--lichen": "#7fd1a8",
  "--rust": "#ffb4ab",
} as CSSProperties;

/** A 44px square control on the navy bar. */
const HEADER_ICON: CSSProperties = {
  position: "relative",
  display: "inline-grid",
  placeItems: "center",
  flex: "none",
  width: 44,
  height: 44,
  padding: 0,
  border: 0,
  borderRadius: 10,
  background: "transparent",
  color: "#ffffff",
  cursor: "pointer",
  textDecoration: "none",
};

/** The avatar's two letters, as the desktop Topbar's account pill draws them. */
function initials(name?: string | null, email?: string | null): string {
  const src = name ?? email ?? "?";
  const parts = src.replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.|Mohd\.)\s+/i, "").trim().split(/\s+/);
  return (parts[0]?.[0] ?? "?").toUpperCase() + (parts[1]?.[0] ?? "").toUpperCase();
}

export async function MobileShell({
  user,
  title,
  activeTab,
  navCounts,
  unreadCount,
  navLocked = false,
  children,
}: MobileShellProps) {
  const tAction = await getTranslations("action");
  const tNav = await getTranslations("nav");
  const tBrand = await getTranslations("brand");
  const tFind = await getTranslations("home.client.quickFind");
  const t = await getTranslations("home.chrome");
  const bellBadge = formatBellBadge(unreadCount ?? 0);
  return (
    <div data-viewer-role={user.role} style={{ minHeight: "100dvh", background: "var(--paper)", paddingBottom: 80 }}>
      {/* Skips the header's account controls. A phone with a keyboard or a
          switch device tabs through them otherwise. */}
      <SkipLink />
      <header
        style={{
          ...ON_NAVY,
          position: "sticky",
          top: 0,
          zIndex: 10,
          display: "flex",
          alignItems: "center",
          gap: 2,
          minHeight: 56,
          padding: "4px 6px 4px 14px",
          background: "var(--navy)",
          color: "#ffffff",
        }}
      >
        <span className="gml-brand-mark gml-brand-mark-sm" aria-hidden="true">
          G
        </span>
        <div style={{ flex: 1, minWidth: 0, paddingLeft: 8 }}>
          {title ? (
            <h1 style={{ margin: 0, fontSize: 15, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</h1>
          ) : (
            <div style={{ fontFamily: "var(--serif)", fontSize: 16, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {tBrand("name")}
            </div>
          )}
          {/* The connection indicator, in the sticky header so it stays in
              view. It lived in the desktop sidebar only: on a phone on 2G --
              the case it exists for -- a teacher learnt the server was
              unreachable only when a save failed. */}
          <NetworkStatusServer variant="compact" />
        </div>
        {/* Search: opens QuickFind, mounted once in the layout. */}
        <QuickFindTrigger className="gml-header-icon">
          <Icon name="search" size={20} stroke={1.7} />
          <span style={VISUALLY_HIDDEN}>{tFind("ariaLabel")}</span>
        </QuickFindTrigger>
        {/* The bell, as on a desktop: the Inbox with the unread count. A
            super admin's tab bar has no Inbox tab, so this is their way in. */}
        <Link href="/inbox" aria-label={tAction("notifications")} data-testid="mobile-bell" style={HEADER_ICON}>
          <Icon name="bell" size={20} stroke={1.7} />
          {bellBadge ? (
            <span
              style={{
                position: "absolute",
                top: 6,
                right: 5,
                minWidth: 17,
                height: 17,
                padding: "0 4px",
                borderRadius: 999,
                background: "var(--amber)",
                color: "var(--navy)",
                fontSize: 10,
                fontWeight: 700,
                display: "inline-grid",
                placeItems: "center",
              }}
            >
              {bellBadge}
            </span>
          ) : null}
        </Link>
        {/* ACCOUNT CONTROLS. These did not exist on mobile at all.
            The avatar was an inert <span> and BottomTabs carries no settings
            tab, so a user on a phone could not sign out, could not change
            their interface language and could not reach /settings by any route
            other than typing the URL. Teachers in this programme are the most
            phone-heavy group in it, and shared classroom handsets make
            "cannot sign out" a real access-control problem rather than an
            inconvenience. The desktop Topbar has had all three since spec 169.

            The avatar is now the link to /settings, which is where the
            language picker and the password change live; sign-out sits beside
            it, using the same client island as the Topbar so the device-local
            QuickFind recents are wiped before the session ends. */}
        <Link
          href="/settings"
          aria-label={tNav("settings")}
          data-testid="mobile-settings-link"
          title={user.email ?? ""}
          style={HEADER_ICON}
        >
          <span
            style={{
              width: 32,
              height: 32,
              borderRadius: "50%",
              background: "#ffffff",
              color: "var(--navy)",
              display: "inline-grid",
              placeItems: "center",
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            {initials(user.name, user.email)}
          </span>
        </Link>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <SignOutButton title={user.email ? t("signOutTitle", { email: user.email }) : tAction("signOut")} style={HEADER_ICON}>
            <Icon name="logout" size={20} stroke={1.7} />
            <span style={VISUALLY_HIDDEN}>{tAction("signOut")}</span>
          </SignOutButton>
        </form>
      </header>
      <WorkspaceTabs role={user.role} />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} style={{ padding: "16px" }}>
        {children}
      </main>
      <ConfidentialityFooter user={{ name: user.name, email: user.email }} compact />
      <MobileHelpFAB label={tAction("help")} />
      <BottomTabs
        role={user.role}
        training={user.training}
        programmes={user.programmes}
        learning={user.learning}
        reviews={user.reviews}
        activeTab={activeTab}
        counts={navCounts}
        unreadCount={unreadCount}
        locked={navLocked}
      />
    </div>
  );
}
