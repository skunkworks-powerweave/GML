// Mobile shell: top app bar + content + bottom tabs. Used for viewport ≤ 768px.
// Floating ? button + sheet overlay land in spec 032.
//
// Spec 125 — the BottomTabs subcomponent is an async server component (it
// calls `getTranslations()`), and so is this shell now: its own header
// controls -- "Sign out", the settings link's accessible name, the ? button's
// -- were English literals in every locale, while the desktop topbar's
// equivalents were translated. It used to stay sync for spec 026's
// "export function MobileShell" source pin, which now accepts `async`; RSC
// awaits async components at the render boundary.

import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { RoleName } from "@gml/shared/auth/roles";
import { signOut } from "@/auth";
import { SignOutButton } from "@/components/nav/SignOutButton";
import { BottomTabs } from "@/components/nav/BottomTabs";
import { NetworkStatusServer } from "@/components/nav/NetworkStatusServer";
import { ConfidentialityFooter } from "@/components/ConfidentialityFooter";
import { MobileHelpFAB } from "@/components/MobileHelpFAB";
import type { NavCounts } from "@/lib/chrome-counts";
import { MAIN_CONTENT_ID, SkipLink } from "./SkipLink";

type MobileShellProps = {
  user: { id: string; name?: string | null; email?: string | null; role: RoleName; image?: string | null; training?: boolean; programmes?: boolean };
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
  const t = await getTranslations("home.chrome");
  return (
    <div style={{ minHeight: "100dvh", background: "var(--paper)", paddingBottom: 80 }}>
      {/* Skips the header's account controls. A phone with a keyboard or a
          switch device tabs through them otherwise. */}
      <SkipLink />
      <header
        style={{
          padding: "14px 16px 10px",
          borderBottom: "1px solid var(--line)",
          background: "var(--paper)",
          position: "sticky",
          top: 0,
          zIndex: 10,
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
        }}
      >
        <div>
          <div style={{ fontSize: 10, color: "var(--ink-3)", textTransform: "uppercase", letterSpacing: "0.08em" }}>{tBrand("name")}</div>
          {title ? <h1 style={{ fontFamily: "var(--serif)", fontSize: 18, fontWeight: 600, marginTop: 2 }}>{title}</h1> : null}
          {/* The connection indicator, in the sticky header so it stays in
              view. It lived in the desktop sidebar only: on a phone on 2G --
              the case it exists for -- a teacher learnt the server was
              unreachable only when a save failed. */}
          <NetworkStatusServer variant="compact" />
        </div>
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
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Link
            href="/settings"
            aria-label={tNav("settings")}
            data-testid="mobile-settings-link"
            title={user.email ?? ""}
            style={{
              width: 32,
              height: 32,
              borderRadius: "50%",
              background: "var(--ink)",
              color: "var(--paper)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 11,
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            {(user.name?.[0] ?? user.email?.[0] ?? "?").toUpperCase()}
          </Link>
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/login" });
            }}
          >
            <SignOutButton
              title={user.email ? t("signOutTitle", { email: user.email }) : tAction("signOut")}
              style={{
                padding: "5px 10px",
                border: "1px solid var(--line)",
                borderRadius: 999,
                background: "var(--card-hi)",
                fontSize: 11,
                cursor: "pointer",
              }}
            >
              {tAction("signOut")}
            </SignOutButton>
          </form>
        </div>
      </header>
      <main id={MAIN_CONTENT_ID} tabIndex={-1} style={{ padding: "16px" }}>
        {children}
      </main>
      <ConfidentialityFooter user={{ name: user.name, email: user.email }} compact />
      <MobileHelpFAB label={tAction("help")} />
      <BottomTabs
        role={user.role}
        training={user.training}
        programmes={user.programmes}
        activeTab={activeTab}
        counts={navCounts}
        unreadCount={unreadCount}
        locked={navLocked}
      />
    </div>
  );
}
