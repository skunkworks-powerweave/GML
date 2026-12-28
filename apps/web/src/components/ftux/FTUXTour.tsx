"use client";

// Spec 123 — FTUX (first-time user experience) coach-marks.
//
// 1:1 port of LMS GML Frontend/help.jsx::FTUXTour (lines 489-573) + the
// FTUX_TOURS role map (lines 463-485). The prototype keyed completion in
// localStorage; the live app keys it server-side via user_prefs.ftux_seen_at
// (already on packages/db/src/schema/prefs.ts, so no migration is needed
// for this spec) — that survives across devices and sign-outs and remains a
// single source of truth alongside the rest of the Tweaks-Panel prefs.
//
// Lifecycle:
//   1. (authenticated)/layout.tsx fetches user_prefs.ftuxSeenAt server-side
//      and passes it (possibly null) + the user's role into this component.
//   2. If ftuxSeenAt is null we mount; otherwise we render nothing.
//   3. The Settings page exposes a "Replay tour" link that PUTs {ftuxSeenAt:
//      null}, then full-reloads — that re-arms this component on next paint.
//   4. Skip / Got it both PUT {ftuxSeenAt: new Date().toISOString()} and
//      then hide the overlay locally so the user doesn't need a refresh.
//
// Selectors used by each step's `target` field come from the prototype's
// FTUX_TOURS map verbatim (e.g. `[data-help-anchor='nav-mentorship']`).
// Sidebar.tsx emits `data-help-anchor={`nav-${item.id}`}` for every nav row,
// and Topbar.tsx tags its help button with `data-help-anchor='topbar-help'`
// (the mobile ? FAB carries the same anchor), so every selector in this file
// resolves on the desktop shell. The anchor used to sit on the notifications
// bell, so "Help is always here" spotlit the inbox link. On a phone there is
// no sidebar: BottomTabs puts the same nav-* anchor on each tab that leads
// where a sidebar item does, so the steps for those spotlight the tab, and a
// step with no tab (a mentor's "Pending video reviews") shows its caption as
// a sheet with no ring. See captionPosition for why the caption used to be
// unusable on a phone.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";

type Role = "super_admin" | "programme_admin" | "mentor" | "observer" | "teacher" | "member";

type Step = {
  target: string;
  /**
   * The step's copy: home.client.tour.steps.<key>.title and .body, in the
   * user's language. Steps that say the same thing share a key.
   */
  key: string;
  /**
   * The step's body mentions WhatsApp, and .bodyWithoutWhatsApp says it
   * without, for a deployment where WhatsApp cannot take a video.
   */
  whatsAppVariant?: true;
  /** A part of one page only some people have: dropped when it is not there. */
  optional?: true;
};

// FTUX_TOURS map — after help.jsx::FTUX_TOURS. Five steps per persona
// (selecting the *right* persona is more important than padding to six — the
// prototype settled on a 4–5 length to keep the overlay finishable in under
// 90 seconds). The observer has a tour of its own: it was the mentor's, whose
// first step ("Your mentees live here") pointed at an item observers do not
// have. The super admin has one too since the Goldenmile navigation (2026-10):
// its sidebar shows a few destinations, not the programme admin's items, so
// the same steps point at the destinations that hold those pages.
// Exported for tests/behaviour/ui-help.test.ts, which checks that the copy
// promises only help affordances that exist.
export const FTUX_TOURS: Record<Role, Step[]> = {
  mentor: [
    { target: "[data-help-anchor='nav-mentorship']", key: "mentees" },
    { target: "[data-help-anchor='nav-observation']", key: "observationCycles" },
    { target: "[data-help-anchor='nav-teach-back']", key: "pendingReviews" },
    { target: "[data-help-anchor='nav-repo']", key: "repository" },
    // Its body was rewritten: it promised dotted-underline words and ⓘ icons,
    // and no page renders either. The ? button is what ships.
    { target: "[data-help-anchor='topbar-help']", key: "helpTap" },
  ],
  teacher: [
    { target: "[data-tour='home-continue']", key: "homeContinue", optional: true },
    { target: "[data-tour='home-tasks']", key: "homeTodo", optional: true },
    { target: "[data-help-anchor='nav-rtt']", key: "teacherPhase" },
    // A phone has no Observations tab: the page is under More there, and
    // querySelector takes the first match, so the desktop item wins when both
    // are on the page.
    { target: "[data-help-anchor='nav-observation'], [data-help-anchor='nav-more']", key: "teacherObservations" },
    // Uploads are a tab of My Teaching (config/nav.ts WORKSPACE_TABS).
    { target: "[data-help-anchor='nav-teaching']", key: "teacherVideo", whatsAppVariant: true },
    { target: "[data-help-anchor='topbar-help']", key: "teacherHelp" },
  ],
  programme_admin: [
    { target: "[data-help-anchor='nav-repo']", key: "adminRepository" },
    { target: "[data-help-anchor='nav-tbl-teachers']", key: "adminTables" },
    { target: "[data-help-anchor='nav-audit']", key: "adminAudit" },
    { target: "[data-help-anchor='topbar-help']", key: "adminHelp" },
  ],
  // The programme admin's steps, at the super admin's destinations: the
  // repository is Schools & Classes, the teachers and pairings tables are
  // People & Accounts, the audit log is under Management.
  super_admin: [
    { target: "[data-help-anchor='nav-repo']", key: "adminRepository" },
    { target: "[data-help-anchor='nav-users']", key: "adminTables" },
    { target: "[data-help-anchor='nav-tbl-all'], [data-help-anchor='nav-more']", key: "adminAudit" },
    { target: "[data-help-anchor='topbar-help']", key: "adminHelp" },
  ],
  // A member's menu is home and inbox. A programme participant (ASCEND) is a
  // member: her programme card is a step only where the page shows one.
  member: [
    { target: "[data-tour='home-tasks']", key: "homeTodo", optional: true },
    { target: "[data-help-anchor='nav-inbox']", key: "memberInbox" },
    { target: "[data-help-anchor='topbar-help']", key: "helpTap" },
  ],
  observer: [
    { target: "[data-help-anchor='nav-observation']", key: "observerCycles" },
    { target: "[data-help-anchor='nav-teach-back']", key: "observerTeachBack" },
    { target: "[data-help-anchor='nav-repo']", key: "repository" },
    { target: "[data-help-anchor='topbar-help']", key: "helpTap" },
  ],
};

type FTUXTourProps = {
  role: Role;
  /** ISO timestamp string when the user finished or skipped the tour. Null
   * means the FTUX has never been seen and the overlay should mount. */
  ftuxSeenAt: string | null;
  /** Whether WhatsApp can take a video on this deployment (lib/env.ts whatsappPhoneForUsers). */
  whatsapp: boolean;
};

type Rect = { left: number; top: number; width: number; height: number };

/** .ftux-caption's design width, and the gap kept from every screen edge. */
const CAPTION_WIDTH = 360;
const EDGE = 12;
/** A caption's usual height: the label, a title, three lines, the buttons. */
const CAPTION_HEIGHT = 220;
/** Kept clear under a target-less caption: the phone's bottom tab bar. */
const TAB_BAR = 76;

/**
 * Where the caption goes, for a target at `rect` (null: not on this page)
 * in a `vw` x `vh` viewport. Always wholly on screen.
 *
 * This was `rect ? { top: min(below, vh-220), left: min(max(12, left),
 * vw-380) } : { top: 100, left: 100 }` under a fixed 360px width, which
 * assumed a desktop. A phone renders no sidebar, so most steps had no target
 * and the caption spanned x=100..460 on a 375px screen, with Next entirely
 * off it inside an overlay that cannot scroll: a first sign-in on a phone
 * could only Skip. With a target (the ? FAB), vw-380 went negative below
 * 392px and clipped it on the left instead.
 */
export function captionPosition(
  rect: Rect | null,
  vw: number,
  vh: number,
): { top: number; left: number; width: number; maxHeight: number } {
  const width = Math.min(CAPTION_WIDTH, vw - 2 * EDGE);
  const clampLeft = (x: number) => Math.min(Math.max(EDGE, x), vw - width - EDGE);
  // Nothing to point at: a sheet centred low on the screen, clear of the tabs.
  const sheet = () => {
    const top = Math.max(EDGE, vh - CAPTION_HEIGHT - TAB_BAR);
    return { top, left: clampLeft((vw - width) / 2), width, maxHeight: vh - top - EDGE };
  };
  if (!rect) return sheet();
  const below = rect.top + rect.height + EDGE;
  // The page can be scrolled during a tour. A target that is off the screen then takes the caption nowhere: the sheet stays.
  if (below >= EDGE && below + CAPTION_HEIGHT <= vh - EDGE) {
    return { top: below, left: clampLeft(rect.left), width, maxHeight: vh - below - EDGE };
  }
  // No room below (the ? FAB, a bottom tab): above the target, not over it.
  const top = rect.top - CAPTION_HEIGHT - EDGE;
  if (top >= EDGE && top + CAPTION_HEIGHT <= vh - EDGE) return { top, left: clampLeft(rect.left), width, maxHeight: CAPTION_HEIGHT };
  return sheet();
}

export type OverlayStep = { target: string; title: string; body: string };

/** The first match that takes up space: a hidden sidebar item is not it. */
function findTarget(selector: string): Element | null {
  const all = document.querySelectorAll?.(selector);
  if (all) {
    for (const el of Array.from(all)) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
    return null;
  }
  return document.querySelector(selector);
}

/** Whether a step has something to point at on the page as it is now. */
export const hasTarget = (selector: string): boolean => findTarget(selector) !== null;

type OverlayProps = {
  steps: OverlayStep[];
  index: number;
  onIndex: (n: number) => void;
  onSkip: () => void;
  onDone: () => void;
  /** A card shown instead of a step, with its own buttons (the welcome). */
  intro?: { title: string; body: string; actions: ReactNode };
  /** False: nothing is drawn and nothing listens (the hooks still run). */
  active?: boolean;
};

/**
 * The overlay every tour uses: the dimmed page, the ring round one element and
 * the card beside it. It only reads the page. The one thing it changes is
 * opening a closed <details> around the element it points at, and scrolling.
 * A hook, so the first-run tour draws it in its own tree.
 */
function useTourOverlay({ steps, index, onIndex, onSkip, onDone, intro, active = true }: OverlayProps) {
  const t = useTranslations("home.client.tour");
  const [rect, setRect] = useState<Rect | null>(null);
  // Measured with the rect, never read from `window` while rendering: this
  // renders on the server too (the layout mounts it for every first sign-in),
  // where there is no window, and the first client render must match that.
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const step = !active || intro ? undefined : steps[index];
  const target = step?.target;
  const lastStep = index === steps.length - 1;

  // Recompute the spotlight rect whenever the step changes, and on scroll +
  // resize. Pure 1:1 port of help.jsx lines 494-510, but typed.
  useEffect(() => {
    if (!active) return;
    const place = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      const el = target ? findTarget(target) : null;
      if (!el) {
        setRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setRect({ left: r.left, top: r.top, width: r.width, height: r.height });
    };
    const el = target ? findTarget(target) : null;
    if (el) {
      for (let d: Element | null = el.closest?.("details:not([open])") ?? null; d; d = d.parentElement?.closest("details:not([open])") ?? null) {
        (d as HTMLDetailsElement).open = true;
      }
      const still = window.matchMedia?.("(prefers-reduced-motion:reduce)").matches;
      el.scrollIntoView?.({ block: "nearest", behavior: still ? "auto" : "smooth" });
    }
    place();
    window.addEventListener("resize", place);
    // capture-phase scroll so nested scrollers also retarget the ring
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [target, active]);

  // Focus goes into the card, and back to where it was when the tour closes.
  useEffect(() => {
    if (!active) return;
    const before = document.activeElement as HTMLElement | null | undefined;
    return () => before?.focus?.();
  }, [active]);
  useEffect(() => {
    card.current?.focus?.();
  }, [index, intro, viewport]);

  // Escape leaves, the arrows move, Tab stays in the card.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onSkip();
      } else if (!intro && e.key === "ArrowRight" && !lastStep) onIndex(index + 1);
      else if (!intro && e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      else if (e.key === "Tab" && card.current) {
        const items = Array.from(card.current.querySelectorAll<HTMLElement>("button"));
        const first = items[0];
        const last = items[items.length - 1];
        const at = document.activeElement;
        if (e.shiftKey && (at === first || at === card.current)) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && at === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, index, intro, lastStep, onIndex, onSkip]);

  if (!active || (!intro && !step)) return null;

  // Caption placement: see captionPosition. overflowY because a long Hindi or
  // Bhoti body can outgrow maxHeight; the buttons stay reachable by scrolling
  // the caption, where they were once unreachable altogether. Hidden until
  // the first measurement (the server render and hydration), rather than
  // drawn somewhere a phone cannot show.
  const captionPos = viewport
    ? { ...captionPosition(rect, viewport.width, viewport.height), overflowY: "auto" as const }
    : { visibility: "hidden" as const };
  const title = intro?.title ?? step!.title;

  return (
    <div className="ftux-root" role="dialog" aria-label={t("ariaLabel")} aria-modal="true">
      {/* Backdrop with rect cutout — keeps the spotlit element brightly lit
          while dimming the rest of the page. */}
      <svg className="ftux-backdrop" width="100%" height="100%" aria-hidden="true">
        <defs>
          <mask id="ftux-cut">
            <rect width="100%" height="100%" fill="white" />
            {rect && (
              <rect
                x={rect.left - 6}
                y={rect.top - 6}
                width={rect.width + 12}
                height={rect.height + 12}
                rx={8}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(28,24,22,0.62)" mask="url(#ftux-cut)" />
      </svg>

      {/* Pulsing ring around the target — fires the @keyframes ftux-pulse */}
      {rect && (
        <div
          className="ftux-ring"
          style={{
            left: rect.left - 6,
            top: rect.top - 6,
            width: rect.width + 12,
            height: rect.height + 12,
          }}
          aria-hidden="true"
        />
      )}

      {/* Caption card — up to 360px wide; Next / Back / Skip controls */}
      <div className="ftux-caption" style={captionPos} ref={card} tabIndex={-1}>
        {!intro && (
          <div className="label" style={{ paddingLeft: 0, paddingTop: 0 }}>
            {t("progress", { step: index + 1, total: steps.length })}
          </div>
        )}
        <h3
          style={{
            fontFamily: "var(--serif)",
            fontSize: 18,
            margin: "2px 0 6px",
            letterSpacing: "-0.01em",
          }}
        >
          {title}
        </h3>
        <p aria-live="polite" style={{ fontSize: 13.5, lineHeight: 1.55, color: "var(--ink-2)" }}>
          {intro?.body ?? step!.body}
        </p>
        {intro ? (
          <div style={{ display: "flex", gap: 8, marginTop: 12, justifyContent: "flex-end", flexWrap: "wrap" }}>
            {intro.actions}
          </div>
        ) : (
          <>
            <div className="ftux-dots" aria-hidden="true">
              {steps.map((_, n) => (
                <span key={n} className={`ftux-dot ${n === index ? "on" : ""}`} />
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button type="button" className="btn btn-sm" onClick={onSkip}>
                {t("skip")}
              </button>
              <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                {index > 0 && (
                  <button type="button" className="btn btn-sm" onClick={() => onIndex(index - 1)}>
                    {t("back")}
                  </button>
                )}
                {lastStep ? (
                  <button type="button" className="btn btn-primary btn-sm" onClick={onDone}>
                    {t("done")}
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => onIndex(index + 1)}>
                    {t("next")}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function TourOverlay(props: OverlayProps) {
  return useTourOverlay(props);
}

export function FTUXTour({ role, ftuxSeenAt, whatsapp }: FTUXTourProps) {
  const t = useTranslations("home.client.tour");
  // Memoised on `role`. The `?? []` fallback allocated a fresh array on every
  // render, so the effect below saw a new dependency each time and re-ran
  // continuously for any role without a configured tour.
  const all = useMemo(() => FTUX_TOURS[role] ?? [], [role]);
  const [dismissed, setDismissed] = useState<boolean>(Boolean(ftuxSeenAt));
  // Null until "Start my tour": the welcome is shown, and nothing is pointed at.
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [i, setI] = useState(0);
  // Guard the PUT — we only want a single fire-and-forget save per
  // skip/finish. Otherwise rapid double-clicks would emit two audit rows.
  const savedRef = useRef(false);

  // Persist completion to user_prefs.ftux_seen_at. Best-effort: if the PUT
  // fails (offline, 5xx) we still hide locally so the user is never stuck on
  // the overlay. The next login will re-arm — acceptable.
  const finish = async () => {
    if (savedRef.current) return;
    savedRef.current = true;
    setDismissed(true);
    try {
      await fetch("/api/user-prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ftuxSeenAt: new Date().toISOString() }),
      });
    } catch {
      // swallow — local dismissal is enough for this session
    }
  };

  const active = !dismissed && all.length > 0;
  const start = () => {
    setSteps(all.filter((s) => !s.optional || hasTarget(s.target)));
    setI(0);
  };
  const shown = (steps ?? []).map((s) => ({
    target: s.target,
    title: t(`steps.${s.key}.title`),
    body: t(`steps.${s.key}.${!whatsapp && s.whatsAppVariant ? "bodyWithoutWhatsApp" : "body"}`),
  }));
  const overlay = useTourOverlay({
    active,
    steps: shown,
    index: i,
    onIndex: setI,
    onSkip: finish,
    onDone: finish,
    intro:
      steps || !active
        ? undefined
        : {
            title: t("welcome.title"),
            body: t(`welcome.body.${role}`),
            actions: (
              <>
                <button type="button" className="btn btn-sm" onClick={finish}>
                  {t("welcome.later")}
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={start}>
                  {t("welcome.start")}
                </button>
              </>
            ),
          },
  });

  if (dismissed) return null;
  return overlay;
}
