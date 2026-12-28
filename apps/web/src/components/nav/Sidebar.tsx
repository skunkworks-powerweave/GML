// Desktop sidebar: the Goldenmile design's navy rail (2026-10). Reads
// PRIMARY_NAV for the two redesigned roles (teacher, super_admin) and
// NAV_BY_ROLE, grouped under its headings, for everyone else.
//
// Spec 125 — section headings and item labels translate via next-intl. Each
// nav entry names its `nav.*` key (NavItem.labelKey) and each section its
// `navSection.*` key, in config/nav.ts. There is no English fallback: an item
// without a key used to render its English literal in every locale.
//
// Spec 128 — count badges (the `5` on "My mentees" etc) now come from the
// authenticated layout's `loadNavCounts()` call and arrive as the `counts`
// prop. The sidebar merges them into the static config via `applyNavCounts`
// so a nav row with an id in the merge map gets its live number, and any row
// without a live mapping keeps the prototype number (or none). When counts is
// missing the static prototype numbers still render — chrome stays readable
// in degraded mode.
//
// Width: 248px, or an 84px icon rail with short labels (globals.css
// .gml-sidebar): always on a tablet-width window, and on a desktop when the
// user collapses it (NavRailToggle, remembered on the device).

import type { CSSProperties } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PRIMARY_NAV, sidebarFor, type NavItem, type NavSection } from "@/config/nav";
import { applyNavCounts, type NavCounts } from "@/lib/chrome-counts";
import type { RoleName } from "@gml/shared/auth/roles";
import { NetworkStatusServer } from "./NetworkStatusServer";
import { ActiveNavLink, NavRailToggle } from "./ActiveNavLink";
import { Icon } from "./Icon";

type SidebarProps = {
  role: RoleName;
  /** A live programme role: the menu adds Training (config/nav.ts navFor). */
  training?: boolean;
  /** One of those roles is in RTT: the subtitle names RTT for a member only then. */
  rtt?: boolean;
  /** A participant record: the menu adds My programmes. */
  programmes?: boolean;
  /** An ASCEND enrolment: the menu adds My learning. */
  learning?: boolean;
  /** A live ASCEND reviewing role: the menu adds Review. */
  reviews?: boolean;
  /** Slug of the currently active route's nav id (best-effort highlight). */
  activeId?: string;
  /** Spec 128 — live count badges keyed by nav item id. Optional; falls back
   * to NAV_BY_ROLE's static prototype numbers when absent. */
  counts?: NavCounts;
  /** Unread notifications: the Inbox item's badge (redesigned roles). */
  unreadCount?: number;
  /**
   * An administrator-set password must be replaced before anything else, and
   * until it is the proxy sends every page to Settings. The menu stays (it is
   * the map of what is coming) but is dimmed, under a note that says why and
   * links to the form.
   */
  locked?: boolean;
};

/** Text and lines on navy. The page tokens are re-pointed for this subtree so
 * NetworkStatus (and anything else that reads them) stays legible. */
const ON_NAVY = {
  "--ink-3": "#afc0db",
  "--ink-4": "#8c9ab3",
  "--line": "rgba(255, 255, 255, 0.14)",
  "--lichen": "#7fd1a8",
  "--rust": "#ffb4ab",
} as CSSProperties;

export async function Sidebar({ role, training = false, rtt = false, programmes = false, learning = false, reviews = false, activeId, counts, unreadCount = 0, locked = false }: SidebarProps) {
  // Static config + live counts merge. When `counts` is absent (layout opted
  // out, or the chrome is rendered outside the authenticated route group),
  // applyNavCounts is a no-op and the prototype's seed numbers remain.
  // The role's destinations (PRIMARY_NAV when it has them), plus Training and
  // My programmes for a login holding those grants (spec 172, RT-19/AS-08).
  const primary = Boolean(PRIMARY_NAV[role]);
  const baseSections: NavSection[] = sidebarFor(role, { training, programmes, learning, reviews });
  const sections = counts ? applyNavCounts(baseSections, counts) : baseSections;
  const tNav = await getTranslations("nav");
  const tSection = await getTranslations("navSection");
  const tBrand = await getTranslations("brand");
  const tRole = await getTranslations("role");
  const tGate = await getTranslations("gate");
  const t = await getTranslations("home");

  const renderItem = (item: NavItem) => {
    // Its own key, not one looked up by id: NAV_BY_ROLE reuses ids with
    // different labels per role (`videos` is "Video library" for an admin,
    // "Pending review" for a mentor), and an id-keyed map once gave a mentor
    // the admin's wording.
    const itemLabel = tNav(item.labelKey);
    // Locked: dimmed, and stated as unavailable with the note as the reason --
    // a screen reader heard a plain link that went nowhere. Settings itself
    // stays as it is: it is where the note sends you.
    const itemLocked = locked && item.href !== "/settings";
    // The Inbox's badge is the unread count (the bell's number).
    const count = item.id === "inbox" ? unreadCount : item.count;
    return (
      <ActiveNavLink
        key={item.id}
        role={role}
        id={item.id}
        kind="sidebar"
        serverActive={activeId === item.id}
        href={item.href}
        data-help-anchor={`nav-${item.id}`}
        aria-disabled={itemLocked || undefined}
        aria-describedby={itemLocked ? "nav-locked-note" : undefined}
        title={itemLabel}
        // The current page is stated (aria-current), not only drawn with a
        // white pill.
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          minHeight: 42,
          padding: "0 12px",
          position: "relative",
          borderRadius: 10,
          color: "#d6dfee",
          background: "transparent",
          fontSize: 14,
          fontWeight: 500,
          lineHeight: 1.25,
          textDecoration: "none",
          opacity: itemLocked ? 0.5 : undefined,
        }}
        activeStyle={{ color: "var(--navy)", background: "#ffffff", fontWeight: 600 }}
      >
        <Icon name={item.icon} size={20} stroke={1.6} />
        <span style={{ flex: 1 }}>{itemLabel}</span>
        {item.gate ? (
          // The tooltip names the section as the gate page does
          // (gate.<slug>Title). It was English in every locale, and gave the
          // raw slug: "Section gate: mentorship".
          <span
            title={`${tGate("title")}: ${tGate(`${item.gate}Title`)}`}
            className="gml-nav-gate"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              height: 20,
              padding: "0 6px",
              borderRadius: 5,
              background: "rgba(217, 154, 71, 0.18)",
              color: "#f0c88f",
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
            }}
          >
            <Icon name="lock" size={10} stroke={2.4} />
            {t("chrome.gateBadge")}
          </span>
        ) : null}
        {/* `> 0`, not `!= null`. A count badge showing 0 is noise at best, and
            on "Forms & quizzes" it was actively wrong: that badge counts the
            viewer's own in-flight autosave DRAFTS (chrome-counts.ts
            pendingForms), so a super_admin with no half-finished form saw a
            "0" pill that reads as "there are no forms" -- next to a catalogue
            holding ten. BottomTabs already used `> 0`; the two shells
            disagreed. */}
        {typeof count === "number" && count > 0 ? (
          <span
            className="gml-nav-count"
            style={{
              minWidth: 20,
              height: 20,
              padding: "0 6px",
              borderRadius: 999,
              background: "var(--amber)",
              color: "var(--navy)",
              fontSize: 11.5,
              fontWeight: 700,
              display: "inline-grid",
              placeItems: "center",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {count > 99 ? "99+" : count}
          </span>
        ) : null}
      </ActiveNavLink>
    );
  };

  return (
    // The navy column runs the page's full height; the sidebar inside it stays
    // in view (sticky) while the page scrolls.
    <div className="gml-sidebar-col" style={{ background: "var(--navy)" }}>
    <aside className="sidebar gml-sidebar" data-viewer-role={role} style={{ ...ON_NAVY, background: "var(--navy)", color: "#ffffff" }}>
      {/* Brand. Not a link: every link in the sidebar is a nav item. */}
      <div className="gml-sidebar-brand">
        <span className="gml-brand-mark" aria-hidden="true">
          G
        </span>
        <span className="gml-sidebar-brand-text" style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontFamily: "var(--serif)", fontSize: 17, fontWeight: 500, lineHeight: 1.1, whiteSpace: "nowrap" }}>
            {tBrand("name")}
          </span>
          <span
            style={{ display: "block", marginTop: 2, fontSize: 10.5, letterSpacing: "0.12em", textTransform: "uppercase", color: "#afc0db", whiteSpace: "nowrap" }}
          >
            {/* The role by name, in the user's language -- this printed the
                raw slug ("teacher", "super admin") in every locale. A member
                whose programme is not RTT (a participant record, or a role
                only in another programme) is not an RTT person: her role
                stands alone. */}
            {role === "member" && !rtt && (programmes || training) ? null : <>{tBrand("subtitle")} · </>}
            {tRole(role)}
          </span>
        </span>
      </div>

      <div className="gml-sidebar-scroll">
        {locked ? (
          <Link
            href="/settings#change-password"
            id="nav-locked-note"
            data-testid="nav-locked"
            className="gml-sidebar-note"
            style={{
              display: "flex",
              gap: 8,
              alignItems: "flex-start",
              margin: "0 0 8px",
              padding: "10px 12px",
              background: "rgba(217, 154, 71, 0.16)",
              border: "1px solid rgba(217, 154, 71, 0.4)",
              borderRadius: 10,
              color: "#fbf0df",
              fontSize: 12.5,
              lineHeight: 1.4,
              textDecoration: "none",
            }}
          >
            <Icon name="lock" size={14} stroke={1.8} />
            <span>{t("chrome.menuLocked")}</span>
          </Link>
        ) : null}

        {primary
          ? sections.map((section) => (
              // One list, no headings: the design's few destinations. Named
              // as the main navigation, like the phone's tab bar.
              <nav key={section.section} aria-label={tNav("primary")} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {section.items.map(renderItem)}
              </nav>
            ))
          : sections.map((section) => {
              const sectionLabel = tSection(section.section);
              return (
                <div key={section.section} style={{ marginBottom: 14 }}>
                  <div className="gml-sidebar-heading">{sectionLabel}</div>
                  {/* Named by its (translated) section heading. Unnamed, a
                      super_admin heard four identical "navigation" landmarks. */}
                  <nav aria-label={sectionLabel} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    {section.items.map(renderItem)}
                  </nav>
                </div>
              );
            })}
      </div>

      {/* Ladakh: the design's mountain line at the foot of the rail. */}
      <svg className="gml-sidebar-mountains" viewBox="0 0 248 150" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 110 L38 74 L62 92 L104 40 L142 88 L176 62 L212 96 L248 70 L248 150 L0 150 Z" fill="rgba(255,255,255,0.045)" />
        <path d="M0 132 L50 100 L84 118 L126 84 L170 120 L210 98 L248 116 L248 150 L0 150 Z" fill="rgba(255,255,255,0.05)" />
        <path d="M104 40 L114 52 L108 50 L100 56 L96 48 Z" fill="rgba(255,255,255,0.12)" />
      </svg>

      <div className="gml-sidebar-foot">
        {/* Network status -- a real probe, not a green dot. See NetworkStatus.tsx. */}
        <NetworkStatusServer variant="sidebar" />
        <NavRailToggle collapseLabel={tNav("collapseMenu")} expandLabel={tNav("expandMenu")} />
      </div>
    </aside>
    </div>
  );
}
