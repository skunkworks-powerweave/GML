"use client";

// A nav link that knows whether it is the current page. The shells are
// rendered by the authenticated layout, and Next does not re-render a layout
// on client navigation, so an active item computed there stayed on the page
// first loaded: after one click the highlight and aria-current="page" named
// the wrong page (FR-29). The pathname is read here, where it follows the
// navigation; `serverActive` is the layout's answer, used only when there is
// no pathname to read.

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { activeNavIdFor, activeTabIdFor } from "@/config/nav";
import type { RoleName } from "@gml/shared/auth/roles";
import { Icon } from "./Icon";

type Props = {
  role: RoleName;
  id: string;
  /** Sidebar items and bottom tabs have separate ids. */
  kind: "sidebar" | "tab";
  href: string;
  serverActive: boolean;
  style: CSSProperties;
  /** Merged over `style` while this is the current page. */
  activeStyle: CSSProperties;
  "data-help-anchor"?: string;
  /** Set while the menu is locked (Sidebar, BottomTabs). */
  "aria-disabled"?: boolean;
  "aria-describedby"?: string;
  /** The label as a tooltip: the collapsed rail shows icons and short labels. */
  title?: string;
  children: ReactNode;
};

export function ActiveNavLink({ role, id, kind, serverActive, style, activeStyle, children, ...link }: Props) {
  const pathname = usePathname();
  const active = pathname ? (kind === "tab" ? activeTabIdFor : activeNavIdFor)(role, pathname) === id : serverActive;
  return (
    <Link {...link} aria-current={active ? "page" : undefined} style={active ? { ...style, ...activeStyle } : style}>
      {children}
      <NavPendingHint />
    </Link>
  );
}

/**
 * A dot that fades in while this link's page is loading: feedback for a tap
 * on a slow link, which otherwise looked like it had done nothing. Always
 * rendered and fixed in place (globals.css .nav-pending-hint), so only its
 * opacity changes and nothing shifts.
 *
 * NOT a route-level loading.tsx. That gave the same feedback, but its Suspense
 * boundary around every signed-in page left a server action that returns to
 * the same page pending for good: a note or a commitment was saved while its
 * button said "Saving…" and the page never showed it (UAT, 2026-09-27).
 */
function NavPendingHint() {
  const { pending } = useLinkStatus();
  return <span aria-hidden className="nav-pending-hint" data-pending={pending ? "true" : "false"} />;
}

const RAIL_KEY = "gml-nav-rail";
const RAIL_EVENT = "gml:nav-rail";

/** The saved choice; storage blocked or never set means open. */
function readRail(): boolean {
  try {
    return window.localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribeRail(onChange: () => void): () => void {
  window.addEventListener(RAIL_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(RAIL_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Collapse the desktop sidebar to its 84px icon rail, and back. The choice is
 * a per-device convenience, kept in localStorage and applied as
 * <html data-nav-rail="1"> (globals.css draws the rail from it). A tablet-width
 * window always shows the rail, and this button is hidden there. The server
 * render is always the open sidebar.
 */
export function NavRailToggle({ collapseLabel, expandLabel }: { collapseLabel: string; expandLabel: string }) {
  const rail = useSyncExternalStore(subscribeRail, readRail, () => false);
  useEffect(() => {
    if (rail) document.documentElement.setAttribute("data-nav-rail", "1");
    else document.documentElement.removeAttribute("data-nav-rail");
  }, [rail]);
  const label = rail ? expandLabel : collapseLabel;
  return (
    <button
      type="button"
      className="gml-rail-toggle"
      aria-label={label}
      aria-expanded={!rail}
      title={label}
      onClick={() => {
        try {
          window.localStorage.setItem(RAIL_KEY, rail ? "0" : "1");
        } catch {
          // storage blocked: nothing to remember it in
        }
        window.dispatchEvent(new Event(RAIL_EVENT));
      }}
    >
      <Icon name="panel" size={18} stroke={1.6} />
      <span className="gml-rail-toggle-label">{label}</span>
    </button>
  );
}
