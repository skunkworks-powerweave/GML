// Mobile bottom tab bar. Ports `mobile-shell.jsx::MobBottomNav`; the
// Goldenmile design (2026-10) gives it a white bar with a teal pill behind the
// current tab's icon. Teacher and super_admin get the design's five tabs
// (PRIMARY_TABS: four destinations and More); every other role keeps
// TABS_BY_ROLE.
//
// Spec 125 — tab labels translate via next-intl: each tab names its `nav.*`
// key (MobileTab.labelKey, config/nav.ts). There is no English fallback.
//
// Spec 128 — mobile bottom tabs also surface live counts when relevant. The
// `inbox` tab gets a badge when unread > 0, the `observe` tab gets a chip when
// cycles are in flight. We render a single small badge per tab (mobile
// real-estate is tight) and tolerate `counts` being absent.

import { getLocale, getTranslations } from "next-intl/server";
import { PRIMARY_TABS, tabsFor } from "@/config/nav";
import type { NavCounts } from "@/lib/chrome-counts";
import type { RoleName } from "@gml/shared/auth/roles";
import { ActiveNavLink } from "./ActiveNavLink";
import { Icon } from "./Icon";

type BottomTabsProps = {
  role: RoleName;
  /** A live programme role: the tabs add Training (config/nav.ts tabsFor). */
  training?: boolean;
  /** A participant record: the tabs add My programmes. */
  programmes?: boolean;
  /** An ASCEND enrolment: the tabs add My learning. */
  learning?: boolean;
  /** A live ASCEND reviewing role: the tabs add Review. */
  reviews?: boolean;
  activeTab?: string;
  /** Spec 128 — live count badges keyed by nav id (see chrome-counts). */
  counts?: NavCounts;
  /** Spec 128 — unread notifications count; drives the inbox dot. */
  unreadCount?: number;
  /**
   * An administrator-set password must be replaced first (see Sidebar): the
   * tabs are dimmed. The Settings page they lead to says why, at the top.
   */
  locked?: boolean;
};

/**
 * Tab id → the id of the sidebar item that leads to the same page, so the tab
 * carries the same data-help-anchor (`nav-<id>`). The first-run tour targets
 * those anchors; a phone renders no sidebar, so without them every step but
 * the last had nothing to point at. The two shells never render together, so
 * no anchor appears twice on a page. `inbox` has no sidebar item. The
 * redesigned roles' tabs (PRIMARY_TABS) share their ids with the sidebar but
 * for Home, so only `home` is looked up for them; and a redesigned `repo` tab
 * is the sidebar's `repo` item too.
 */
const TAB_HELP_ANCHOR: Record<string, string> = {
  home: "dashboard",
  learn: "rtt",
  observe: "observation",
  pairings: "mentorship",
  repo: "repo",
  uploads: "uploads",
  data: "tbl-all",
  audit: "audit",
};

/** Out of sight, still read out: the standard clip pattern. */
const VISUALLY_HIDDEN: React.CSSProperties = {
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

// id → resolver matching the same convention as the sidebar (chrome-counts.ts).
// Mobile tab ids ("observe", "pairings", "inbox") differ from sidebar nav ids
// so we keep the mapping local.
const TAB_BADGE: Record<string, (c: NavCounts, unread: number) => number | undefined> = {
  observe: (c) => c.cycles,
  pairings: (c) => c.mentees,
  inbox: (_, unread) => (unread > 0 ? unread : undefined),
  approvals: (c) => c.approvals,
};

export async function BottomTabs({ role, training = false, programmes = false, learning = false, reviews = false, activeTab, counts, unreadCount = 0, locked = false }: BottomTabsProps) {
  const primary = Boolean(PRIMARY_TABS[role]);
  const tabs = tabsFor(role, { training, programmes, learning, reviews });
  const tNav = await getTranslations("nav");
  const t = await getTranslations("home");
  // Label size per script. Latin is 11px on the design's five tabs and stays
  // 10px where a role has six; Tibetan's stacked glyphs need both more size
  // and more line height; Devanagari's matras sit between the two.
  const locale = await getLocale();
  const label =
    locale === "bo"
      ? { fontSize: 12, lineHeight: 1.4 }
      : locale === "hi"
        ? { fontSize: 11, lineHeight: 1.3 }
        : { fontSize: tabs.length > 5 ? 10 : 11, lineHeight: 1.15 };
  return (
    <nav
      className="m-bottomnav"
      // Named, in the user's language: on a phone this bar is the ONLY
      // navigation, so it is the landmark a screen-reader user jumps to.
      aria-label={tNav("primary")}
      data-locked={locked ? "true" : undefined}
      style={{
        position: "fixed",
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 20,
        display: "grid",
        gridTemplateColumns: `repeat(${tabs.length}, 1fr)`,
        padding: "4px 4px 0",
        background: "var(--card-hi)",
        borderTop: "1px solid var(--line)",
        paddingBottom: "max(6px, env(safe-area-inset-bottom, 0px))",
      }}
    >
      {/* Why the tabs are dimmed, for a screen reader (each locked tab points
          here). Sighted users read it at the top of Settings. */}
      {locked ? (
        <span id="nav-locked-note-tabs" style={VISUALLY_HIDDEN}>
          {t("chrome.menuLocked")}
        </span>
      ) : null}
      {tabs.map((tab) => {
        const badgeFn = TAB_BADGE[tab.id];
        const badgeVal = badgeFn ? badgeFn(counts ?? {}, unreadCount) : undefined;
        const badgeLabel =
          typeof badgeVal === "number" && badgeVal > 0
            ? badgeVal > 99
              ? "99+"
              : String(badgeVal)
            : null;
        return (
          <ActiveNavLink
            key={tab.id}
            role={role}
            id={tab.id}
            kind="tab"
            serverActive={activeTab === tab.id}
            href={tab.href}
            data-help-anchor={primary ? `nav-${TAB_HELP_ANCHOR[tab.id] ?? tab.id}` : TAB_HELP_ANCHOR[tab.id] ? `nav-${TAB_HELP_ANCHOR[tab.id]}` : undefined}
            aria-disabled={locked || undefined}
            aria-describedby={locked ? "nav-locked-note-tabs" : undefined}
            // The pill and the weight change are visual only; the current tab
            // is stated by aria-current (ActiveNavLink).
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 3,
              minHeight: 54,
              padding: "4px 2px",
              color: "var(--slate)",
              ...label,
              fontWeight: 500,
              textAlign: "center",
              textDecoration: "none",
              position: "relative",
              // The tabs, not the bar: a translucent fixed bar would show the
              // page scrolling behind it.
              opacity: locked ? 0.5 : undefined,
            }}
            activeStyle={{ color: "var(--teal-deep)", fontWeight: 700 }}
          >
            {/* The pill behind the current tab's icon: globals.css draws it
                from the link's aria-current, which follows client navigation. */}
            <span
              className="m-tab-indicator"
              style={{ position: "relative", display: "grid", placeItems: "center", width: 48, height: 28, borderRadius: 999 }}
            >
              <Icon name={tab.icon} size={21} stroke={1.7} />
              {badgeLabel != null ? (
                <span
                  data-testid={`bottomtab-badge-${tab.id}`}
                  style={{
                    position: "absolute",
                    top: -4,
                    left: "calc(50% + 6px)",
                    minWidth: 17,
                    height: 17,
                    padding: "0 4px",
                    borderRadius: 999,
                    background: "var(--error)",
                    color: "#ffffff",
                    fontSize: 10,
                    fontWeight: 700,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    lineHeight: 1,
                  }}
                >
                  {badgeLabel}
                </span>
              ) : null}
            </span>
            <span style={{ maxWidth: 76 }}>{tNav(tab.labelKey)}</span>
          </ActiveNavLink>
        );
      })}
    </nav>
  );
}
