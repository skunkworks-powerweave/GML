// Mobile bottom tab bar. Ports `mobile-shell.jsx::MobBottomNav`.
//
// Spec 125 — tab labels translate via next-intl: each tab names its `nav.*`
// key (MobileTab.labelKey, config/nav.ts). There is no English fallback.
//
// Spec 128 — mobile bottom tabs also surface live counts when relevant. The
// `inbox` tab gets a tiny red dot when unread > 0, the `observe` tab gets a
// chip when cycles are in flight. We render a single small badge per tab
// (mobile real-estate is tight) and tolerate `counts` being absent.

import { getLocale, getTranslations } from "next-intl/server";
import { tabsFor } from "@/config/nav";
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
 * no anchor appears twice on a page. `inbox` has no sidebar item.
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
};

export async function BottomTabs({ role, training = false, programmes = false, activeTab, counts, unreadCount = 0, locked = false }: BottomTabsProps) {
  const tabs = tabsFor(role, { training, programmes });
  const tNav = await getTranslations("nav");
  const t = await getTranslations("home");
  // Label size per script. 10px was set for every locale, which is small but
  // legible in Latin and not in Tibetan, whose stacked glyphs need both more
  // size and more line height; Devanagari's matras sit between the two.
  const locale = await getLocale();
  const label =
    locale === "bo" ? { fontSize: 12, lineHeight: 1.4 } : locale === "hi" ? { fontSize: 11, lineHeight: 1.3 } : { fontSize: 10 };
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
        background: "var(--card-hi)",
        borderTop: "1px solid var(--line)",
        boxShadow: "var(--shadow-2)",
        paddingBottom: "env(safe-area-inset-bottom, 0)",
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
            data-help-anchor={TAB_HELP_ANCHOR[tab.id] ? `nav-${TAB_HELP_ANCHOR[tab.id]}` : undefined}
            aria-disabled={locked || undefined}
            aria-describedby={locked ? "nav-locked-note-tabs" : undefined}
            // The 3px bar and the weight change are visual only; the current
            // tab is stated by aria-current (ActiveNavLink).
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 3,
              padding: "8px 0 10px",
              color: "var(--ink-3)",
              ...label,
              fontWeight: 400,
              textDecoration: "none",
              position: "relative",
              // The tabs, not the bar: a translucent fixed bar would show the
              // page scrolling behind it.
              opacity: locked ? 0.5 : undefined,
            }}
            activeStyle={{ color: "var(--ink)", fontWeight: 500 }}
          >
            {/* The bar over the current tab: globals.css draws it from the
                link's aria-current, which follows client navigation. */}
            <span
              className="m-tab-indicator"
              style={{
                position: "absolute",
                top: 0,
                width: 32,
                height: 3,
                borderRadius: "0 0 3px 3px",
              }}
            />
            <span style={{ position: "relative", display: "inline-flex" }}>
              <Icon name={tab.icon} size={20} stroke={1.5} />
              {badgeLabel != null ? (
                <span
                  data-testid={`bottomtab-badge-${tab.id}`}
                  style={{
                    position: "absolute",
                    top: -4,
                    right: -10,
                    minWidth: 14,
                    height: 14,
                    padding: "0 4px",
                    borderRadius: 999,
                    background: tab.id === "inbox" ? "var(--saffron)" : "var(--ink)",
                    color: "var(--paper)",
                    fontSize: 9,
                    fontWeight: 600,
                    fontFamily: "var(--mono)",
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
            <span>{tNav(tab.labelKey)}</span>
          </ActiveNavLink>
        );
      })}
    </nav>
  );
}
