"use client";

// Spec 122 — slide-out help panel + global ⌘? / ? keyboard shortcut.
//
// Ports the prototype's HelpPanel (LMS GML Frontend/help.jsx lines 370-458)
// to a TypeScript client component. The panel:
//   • opens on demand via a custom `gml:open-help` window event so every
//     entry point shares the same shell. The entry points that actually
//     ship are the top bar's HelpButton and the mobile ? FAB; HelpTip,
//     HelpDot and HelpHeadbtn dispatch it too but have no call sites yet;
//   • renders the current topic's title + short + long + related-chips, or
//     the full grouped browse list when no topic is set;
//   • includes a search input that filters the dictionary live;
//   • carries the "Talk to a person" card with three real, wired buttons:
//     WhatsApp deep-link, mailto, and a POST to /api/helpdesk/tickets that
//     drops a notification on programme_admin role users (spec 122 wiring,
//     replacing the prototype's three inert <button> stubs);
//   • listens for the `?` keyboard shortcut globally so any authenticated
//     route can call it without re-mounting state;
//   • mounts a portal-free fixed-position aside so it overlays both the
//     desktop shell (sidebar + topbar) and the mobile shell (bottom tabs).
//
// The panel itself is a 'use client' island; the layout that mounts it stays
// a server component (see app/(authenticated)/layout.tsx).
//
// Goldenmile design (2026-10): the panel is the "LMS Guide", in four tabs --
// This page (the topics whose see-also route is the page open behind it),
// Topics (search, the grouped dictionary and a topic's article), Walkthroughs
// (step lists for the viewer's role, each with a link to the page) and
// Helpdesk (the "Talk to a person" card). There is no Ask tab: no assistant,
// no generated answers -- only the dictionary and people.
//
// Every word is the reader's language: the articles are help.entries.<slug>,
// fetched when the panel first opens (useHelpEntries: they are most of the
// namespace and most visits never open the panel, so they are not sent with
// every page), the panel's own copy help.client.panel and
// help.client.human (lib/help.ts holds only the dictionary's structure). The
// text a user sends from here -- the WhatsApp and email prefill -- is theirs,
// so it is in their language too. The helpdesk ticket carries no sentence at
// all: its reader is an administrator, and /api/helpdesk/tickets writes it in
// each administrator's language.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { HELP, HELP_GROUPS, MEMBER_HELP_GROUPS, helpFor, searchHelp, type HelpText } from "@/lib/help";
import { Icon } from "@/components/nav/Icon";
import { useHelpEntries } from "./useHelpEntries";
import { HelpActions } from "@/components/tour/HelpActions";
import { PageTour } from "@/components/tour/PageTour";

/**
 * Custom DOM event the rest of the app can dispatch to open the panel on a
 * specific topic. Components like HelpTip and HelpHeadbtn fire it; HelpPanel
 * listens once at the window level so there's no ref-passing churn.
 */
export type HelpOpenEventDetail = { topic?: string | null };
export const HELP_OPEN_EVENT = "gml:open-help";

export function openHelp(topic?: string | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<HelpOpenEventDetail>(HELP_OPEN_EVENT, { detail: { topic: topic ?? null } }),
  );
}

type HelpdeskContact = {
  /** E.164-without-plus phone for wa.me. Pulled from GML_HELPDESK_PHONE. */
  whatsappPhone?: string | null;
  /** mailto target for the programme admin. Pulled from GML_HELPDESK_EMAIL. */
  email?: string | null;
};

type HelpPanelProps = {
  contact: HelpdeskContact;
  /** Optional starting topic, e.g. when a deep-link query string sets ?help=cycle. */
  initialTopic?: string | null;
};

// Spec 169 — assertEnv() in (authenticated)/layout.tsx passes a null
// whatsappPhone when the env value was missing OR set-but-invalid (e.g.
// the operator typo'd the country prefix). In both cases we HIDE the
// WhatsApp action row entirely rather than showing a "(number not
// configured)" disabled stub: a broken wa.me link launches WhatsApp into
// an error screen with no useful context. Email + in-app helpdesk-ticket
// paths remain visible. `isUsableWhatsappContact` is the single gate.
// The LMS Guide's walkthroughs (help.client.guide.walk.<group>.<id>):
// the Platform Guide's teacher tasks T1-T8 and administrator tasks A1-A16,
// written for the redesigned navigation. Each opens an existing page.
export const WALKTHROUGHS: Record<"teacher" | "admin", ReadonlyArray<{ id: string; href: string; steps: number }>> = {
  teacher: [
    { id: "classes", href: "/teaching/classes", steps: 3 },
    { id: "planSession", href: "/teaching/sessions", steps: 3 },
    { id: "attendance", href: "/teaching/sessions", steps: 3 },
    { id: "attendanceCsv", href: "/teaching/sessions", steps: 3 },
    { id: "studentsCsv", href: "/teaching/students", steps: 3 },
    { id: "video", href: "/teaching/sessions", steps: 3 },
    { id: "sendApproval", href: "/teaching/sessions", steps: 3 },
    { id: "progress", href: "/teaching/progress", steps: 3 },
  ],
  admin: [
    { id: "places", href: "/admin", steps: 3 },
    { id: "teachers", href: "/admin/data/teachers", steps: 3 },
    { id: "students", href: "/admin", steps: 3 },
    { id: "logins", href: "/admin/users", steps: 3 },
    { id: "attendance", href: "/admin/data/session-attendance", steps: 3 },
    { id: "training", href: "/admin/data/rtt-attendance", steps: 3 },
    { id: "approvals", href: "/approvals", steps: 3 },
    { id: "progress", href: "/progress/students", steps: 3 },
  ],
};

type GuideTab = "page" | "topics" | "walkthroughs" | "helpdesk";
const GUIDE_TABS: readonly GuideTab[] = ["page", "topics", "walkthroughs", "helpdesk"];

/**
 * The viewer's walkthrough set, or "member" for a participant. The shells carry the signed-in role as
 * data-viewer-role (the sidebar already shows it); a role without a set
 * (mentor, observer) gets none.
 */
type ViewerGroup = "teacher" | "admin" | "member" | null;
function viewerGroup(): ViewerGroup {
  // Optional calls: a minimal document (tests, an embedded webview) may have
  // no querySelector, and opening the Guide must not depend on it.
  if (typeof document === "undefined") return null;
  const role = document.querySelector?.("[data-viewer-role]")?.getAttribute("data-viewer-role");
  return role === "teacher" ? "teacher" : role === "super_admin" || role === "programme_admin" ? "admin" : role === "member" ? "member" : null;
}

function isUsableWhatsappContact(phone: string | null | undefined): boolean {
  if (!phone) return false;
  const trimmed = phone.trim();
  if (trimmed.length === 0) return false;
  return /^\+?\d{8,15}$/.test(trimmed);
}

export function HelpPanel({ contact, initialTopic = null }: HelpPanelProps) {
  const t = useTranslations("help.client");
  const tg = useTranslations("help.client.guide");
  const tAction = useTranslations("action");
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<GuideTab>(initialTopic ? "topics" : "page");
  const [group, setGroup] = useState<ViewerGroup>(null);
  const groups = group === "member" ? MEMBER_HELP_GROUPS : HELP_GROUPS;
  // Fetched the first time the panel opens; null until then.
  const entries = useHelpEntries(open);
  /** A participant is led to nothing outside her own topics, nobody else to the one about her code, and nobody to an article this deployment leaves out (entries.ts). */
  const offered = useCallback(
    (k: string) => (!entries || k in entries) && (group === "member" ? MEMBER_HELP_GROUPS.some((g) => g.keys.includes(k)) : k !== "password_code"),
    [group, entries],
  );
  const [topic, setTopic] = useState<string | null>(initialTopic);
  const [query, setQuery] = useState("");
  const [ticketState, setTicketState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);

  // Global open via custom event
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<HelpOpenEventDetail>).detail;
      setTopic(detail?.topic ?? null);
      // A topic opens on its article; otherwise the Guide opens on this page.
      setTab(detail?.topic ? "topics" : "page");
      setGroup(viewerGroup());
      setOpen(true);
    };
    window.addEventListener(HELP_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(HELP_OPEN_EVENT, onOpen);
  }, []);

  // ? / Shift+/ / ⌘? toggles. Skip while user is typing in inputs.
  //
  // Spec 156 (Run 14 audit-closure MEDIUM): pre-fix this only checked the
  // direct target's tagName + isContentEditable, which missed nested
  // contenteditable widgets (e.g. a rich-text comment box where the editing
  // happens in a deeper <p>/<span> inside a contenteditable container).
  // Using closest() walks the DOM tree so any ancestor input / textarea /
  // [contenteditable="true"] suppresses the shortcut. Mirrors the
  // browser's own behaviour for built-in shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;
      const isQuestion = e.key === "?" || (e.shiftKey && e.key === "/") || (e.metaKey && e.key === "?");
      if (!isQuestion) return;
      e.preventDefault();
      setGroup(viewerGroup());
      setOpen((prev) => !prev);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Focus management: restore focus to whatever triggered the open when we close.
  useEffect(() => {
    if (open) {
      lastFocusedRef.current = (document.activeElement as HTMLElement) ?? null;
      // Defer focus into the search input so the panel feels responsive.
      const t = setTimeout(() => (searchInputRef.current ?? (typeof document === "undefined" ? null : document.querySelector?.<HTMLElement>('[role="tab"][aria-selected="true"]')))?.focus(), 30);
      return () => clearTimeout(t);
    }
    lastFocusedRef.current?.focus?.();
    return undefined;
  }, [open]);

  // Escape to close.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  /** A topic's words in the reader's language. */
  const textOf = useCallback(
    (k: string): HelpText => {
      const e = entries?.[k];
      return { title: e?.title ?? "", short: e?.short ?? "", long: e?.long || undefined };
    },
    [entries],
  );
  const entry = topic ? helpFor(topic) : null;
  const words = topic && entry && entries ? textOf(topic) : null;
  const results = useMemo(
    () => (entries && query.trim().length > 0 ? searchHelp(query, textOf).filter((r) => offered(r.key)) : []),
    [entries, query, textOf, offered],
  );

  const handleJump = useCallback((k: string | null) => {
    setTopic(k);
    setQuery("");
    setTab("topics");
  }, []);

  const pageSlug = typeof window !== "undefined" ? window.location.pathname : "/";
  // This page: the topics whose see-also route is the page behind the panel;
  // where none is, the "Getting started" group.
  const pageTopics = useMemo(() => {
    const start = [...(groups.find((g) => g.id === "start")?.keys ?? [])];
    if (groups === MEMBER_HELP_GROUPS) return start;
    const matched = Object.entries(HELP)
      .filter(([, e]) => e.seeAlso?.some((r) => pageSlug === r || pageSlug.startsWith(`${r}/`)))
      .map(([k]) => k);
    return matched.length > 0 ? matched : start;
  }, [pageSlug, groups]);

  /** Left/Right/Home/End move between the tabs (the ARIA tabs pattern). */
  const onTabKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const i = GUIDE_TABS.indexOf(tab);
    const next =
      e.key === "ArrowRight" ? GUIDE_TABS[(i + 1) % GUIDE_TABS.length]
      : e.key === "ArrowLeft" ? GUIDE_TABS[(i - 1 + GUIDE_TABS.length) % GUIDE_TABS.length]
      : e.key === "Home" ? GUIDE_TABS[0]
      : e.key === "End" ? GUIDE_TABS[GUIDE_TABS.length - 1]
      : null;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    document.getElementById(`guide-tab-${next}`)?.focus();
  };

  const onSendTicket = useCallback(async () => {
    setTicketState("sending");
    try {
      const res = await fetch("/api/helpdesk/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // No `message`: the route writes the ticket in each administrator's
        // language from the topic and the page (it used to be an English
        // sentence built here, whatever language either side used).
        body: JSON.stringify({
          topic: topic ?? null,
          pageSlug,
        }),
      });
      setTicketState(res.ok ? "sent" : "error");
    } catch {
      setTicketState("error");
    }
  }, [pageSlug, topic]);

  // Outside the panel: a page tour starts after the panel has closed.
  if (!open) {
    return (
      <>
        <PageTour />
      </>
    );
  }

  const contextHint = words
    ? t("panel.contactTopic", { title: words.title, page: pageSlug })
    : t("panel.contactPage", { page: pageSlug });
  // Spec 169 — only build the wa.me href when assertEnv() certified
  // the phone format. Invalid / unset → null → HumanHelpCard hides the
  // row entirely (no "(number not configured)" stub).
  const waHref = isUsableWhatsappContact(contact.whatsappPhone)
    ? `https://wa.me/${encodeURIComponent((contact.whatsappPhone as string).replace(/[^0-9]/g, ""))}?text=${encodeURIComponent(
        contextHint,
      )}`
    : null;
  const mailHref = contact.email
    ? `mailto:${contact.email}?subject=${encodeURIComponent(t("panel.mailSubject", { page: pageSlug }))}&body=${encodeURIComponent(contextHint)}`
    : null;

  const human = (
    <HumanHelpCard waHref={waHref} mailHref={mailHref} onSendTicket={onSendTicket} ticketState={ticketState} />
  );
  const topicRow = (k: string, attrName: "data-help-row" | "data-help-page-row") =>
    HELP[k] && offered(k) ? (
      <button
        key={k}
        type="button"
        {...{ [attrName]: "" }}
        onClick={() => handleJump(k)}
        className="gml-guide-row"
        style={{
          display: "block",
          textAlign: "left",
          width: "100%",
          padding: "10px 12px",
          border: "none",
          borderBottom: "1px solid var(--line)",
          background: "var(--card-hi)",
          borderRadius: 0,
          cursor: "pointer",
          color: "var(--ink)",
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 600 }}>{textOf(k).title}</div>
        <div style={{ fontSize: 13, color: "var(--ink-3)", lineHeight: 1.45 }}>{textOf(k).short}</div>
      </button>
    ) : null;
  const eyebrow = { fontSize: 11.5, color: "var(--slate-2)", textTransform: "uppercase" as const, letterSpacing: "0.1em", fontWeight: 600 };
  const walks = group && group !== "member" ? WALKTHROUGHS[group] : [];

  return (
    <>
      <PageTour />
      <div
        data-help-backdrop
        onClick={() => setOpen(false)}
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(14, 22, 38, 0.38)",
          zIndex: 40,
        }}
      />
      <aside
        role="dialog"
        aria-label={tAction("help")}
        data-help-panel
        className="gml-guide"
        style={{
          position: "fixed",
          right: 0,
          top: 0,
          bottom: 0,
          width: "min(440px, 100vw)",
          background: "var(--card-hi)",
          borderLeft: "1px solid var(--line)",
          boxShadow: "var(--shadow-3)",
          zIndex: 41,
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
        }}
      >
        <header
          style={{
            padding: "16px 18px 12px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            borderBottom: "1px solid var(--line)",
          }}
        >
          <h2 style={{ fontFamily: "var(--sans)", fontSize: 16, fontWeight: 600, color: "var(--ink)", margin: 0, display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span style={{ display: "inline-flex", color: "var(--teal)" }}>
              <Icon name="help" size={20} />
            </span>
            {tg("title")}
          </h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t("panel.closeLabel")}
            className="btn btn-sm"
          >
            <Icon name="x" size={16} />
            {t("panel.close")}
          </button>
        </header>

        <HelpActions onClose={() => setOpen(false)} />

        <div role="tablist" aria-label={tg("tabsLabel")} className="gml-guide-tabs">
          {GUIDE_TABS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`guide-tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`guide-panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={onTabKey}
              className="gml-guide-tab"
            >
              {tg(`tabs.${id}`)}
            </button>
          ))}
        </div>

        <div
          role="tabpanel"
          id={`guide-panel-${tab}`}
          aria-labelledby={`guide-tab-${tab}`}
          style={{ flex: 1, overflowY: "auto", padding: "14px 18px 18px", minHeight: 0 }}
        >
          {tab === "helpdesk" ? (
            human
          ) : tab === "walkthroughs" ? (
            <div style={{ display: "grid", gap: 10 }}>
              <p style={{ fontSize: 14, color: "var(--ink-3)", margin: 0 }}>{walks.length > 0 ? tg("walkIntro") : tg("walkNone")}</p>
              {walks.map((w, index) => (
                <details key={w.id} className="card gml-guide-walk" open={index === 0} style={{ padding: "12px 14px" }} data-help-walk={w.id}>
                  <summary style={{ cursor: "pointer", fontSize: 14.5, fontWeight: 600, color: "var(--ink)" }}>
                    {tg(`walk.${group}.${w.id}.title`)}
                  </summary>
                  <ol style={{ margin: "10px 0 0", paddingLeft: 20, listStyle: "decimal", display: "grid", gap: 6, fontSize: 13.5, color: "var(--ink-2)", lineHeight: 1.5 }}>
                    {Array.from({ length: w.steps }, (_, i) => (
                      <li key={i}>{tg(`walk.${group}.${w.id}.step${i + 1}`)}</li>
                    ))}
                  </ol>
                  <div style={{ marginTop: 10 }}>
                    <Link href={w.href} onClick={() => setOpen(false)} className="btn btn-sm btn-primary">
                      {tg("takeMeThere")}
                      <Icon name="arrow" size={14} />
                    </Link>
                  </div>
                </details>
              ))}
              <p style={{ fontSize: 12.5, color: "var(--ink-3)", margin: "4px 0 0" }}>{tg("walkFootnote")}</p>
            </div>
          ) : !entries ? (
            <p role="status" style={{ fontSize: 14, color: "var(--ink-3)", marginTop: 4 }}>
              {t("panel.loading")}
            </p>
          ) : tab === "page" ? (
            <div style={{ display: "grid", gap: 4 }}>
              <p style={{ fontSize: 14, color: "var(--ink-3)", margin: "0 0 6px" }}>{tg("pageIntro")}</p>
              {pageTopics.map((k) => topicRow(k, "data-help-page-row"))}
            </div>
          ) : (
            <>
              <input
                ref={searchInputRef}
                type="search"
                placeholder={t("panel.search")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={t("panel.searchLabel")}
                data-help-search
                className="text"
                style={{ marginBottom: 12 }}
              />
              {query.trim().length > 0 ? (
                <div>
                  <div style={{ ...eyebrow, marginBottom: 6 }}>{t("panel.results", { count: results.length })}</div>
                  {results.map(({ key, text: e }) => (
                    <button
                      key={key}
                      type="button"
                      data-help-result
                      onClick={() => handleJump(key)}
                      className="gml-guide-row"
                      style={{
                        display: "block",
                        textAlign: "left",
                        width: "100%",
                        padding: "10px 12px",
                        border: "1px solid transparent",
                        background: "transparent",
                        borderRadius: 10,
                        cursor: "pointer",
                        color: "var(--ink)",
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{e.title}</div>
                      <div style={{ fontSize: 13, color: "var(--ink-3)", lineHeight: 1.45 }}>{e.short}</div>
                    </button>
                  ))}
                  {results.length === 0 && (
                    <div style={{ fontSize: 13, color: "var(--ink-3)", padding: 8 }}>
                      {t("panel.noResults")}
                    </div>
                  )}
                </div>
              ) : entry && words ? (
                <>
                  <h3 style={{ fontFamily: "var(--serif)", fontSize: 21, fontWeight: 500, color: "var(--navy)", margin: "0 0 8px" }}>{words.title}</h3>
                  <p style={{ fontSize: 14, color: "var(--ink-2)", margin: 0, lineHeight: 1.6 }}>{words.short}</p>
                  {words.long ? (
                    <p style={{ fontSize: 14, color: "var(--ink-2)", marginTop: 10, lineHeight: 1.65 }}>{words.long}</p>
                  ) : null}

                  {entry.related?.some(offered) ? (
                    <>
                      <div style={{ ...eyebrow, marginTop: 16, marginBottom: 6 }}>{t("panel.related")}</div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {entry.related.map((rk) =>
                          helpFor(rk) && offered(rk) ? (
                            <button
                              key={rk}
                              type="button"
                              data-help-related
                              onClick={() => handleJump(rk)}
                              className="chip chip-indigo"
                              style={{ cursor: "pointer", fontSize: 12.5 }}
                            >
                              {textOf(rk).title}
                            </button>
                          ) : null,
                        )}
                      </div>
                    </>
                  ) : null}

                  <hr style={{ border: "none", borderTop: "1px solid var(--line)", margin: "16px 0" }} />
                  <button type="button" onClick={() => handleJump(null)} className="btn btn-sm">
                    {t("panel.back")}
                  </button>

                  {human}
                </>
              ) : (
                <>
                  <p style={{ fontSize: 14, color: "var(--ink-3)", marginTop: 0 }}>
                    {/* This promised "dotted-underline words anywhere on the page";
                        no page renders one (HelpTip has no call sites). */}
                    {t("panel.intro")}
                  </p>
                  {groups.map((g) => (
                    <div key={g.id} style={{ marginTop: 16 }}>
                      <div style={{ ...eyebrow, marginBottom: 4 }}>{t(`groups.${g.id}`)}</div>
                      <div style={{ border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
                        <div style={{ display: "flex", flexDirection: "column" }}>{g.keys.map((k) => topicRow(k, "data-help-row"))}</div>
                      </div>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>

        <footer
          style={{
            padding: "10px 18px",
            borderTop: "1px solid var(--line)",
            fontSize: 12,
            color: "var(--ink-3)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span>
            {t.rich("panel.shortcut", {
              kbd: (chunks) => <kbd className="kbd">{chunks}</kbd>,
            })}
          </span>
        </footer>
      </aside>
    </>
  );
}

// ── "Talk to a person" card ──────────────────────────────────────────────────
// Three real, wired buttons. The prototype's stubs (help.jsx lines 641-655) are
// replaced with: a wa.me deep-link with a pre-filled context message; a mailto
// link with the page slug in the subject; and a POST to /api/helpdesk/tickets
// that drops a notification on programme_admin role users.

function HumanHelpCard({
  waHref,
  mailHref,
  onSendTicket,
  ticketState,
}: {
  waHref: string | null;
  mailHref: string | null;
  onSendTicket: () => void | Promise<void>;
  ticketState: "idle" | "sending" | "sent" | "error";
}) {
  const t = useTranslations("help.client.human");
  return (
    <div
      data-help-human
      style={{
        background: "var(--teal-tint-2)",
        border: "1px solid #cfe3e3",
        borderRadius: 12,
        padding: 16,
        marginTop: 18,
        display: "grid",
        gap: 8,
      }}
    >
      <div style={{ fontWeight: 600, fontSize: 15, color: "var(--ink)" }}>{t("title")}</div>
      <div style={{ fontSize: 13.5, color: "var(--ink-2)", lineHeight: 1.5 }}>
        {t("body")}
      </div>
      <div style={{ display: "grid", gap: 6, marginTop: 4 }}>
        {/* Spec 169 — when assertEnv() rejected GML_HELPDESK_PHONE the
            WhatsApp row is HIDDEN, not rendered as a disabled stub. A
            misconfigured deep-link is worse than no link: it would
            launch WhatsApp into a broken state with no recourse. The
            email and in-app helpdesk-ticket paths remain available. */}
        {waHref ? (
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            data-help-action="whatsapp"
            style={btnStyle}
          >
            {t("whatsapp")}
          </a>
        ) : null}
        {mailHref ? (
          <a href={mailHref} data-help-action="email" style={btnStyle}>
            {t("email")}
          </a>
        ) : (
          <button type="button" disabled style={{ ...btnStyle, opacity: 0.6 }} data-help-action="email-disabled">
            {t("emailMissing")}
          </button>
        )}
        <button
          type="button"
          onClick={() => void onSendTicket()}
          disabled={ticketState === "sending" || ticketState === "sent"}
          data-help-action="ticket"
          style={{ ...btnStyle, opacity: ticketState === "sending" ? 0.6 : 1 }}
        >
          {ticketState === "sent"
            ? t("ticketSent")
            : ticketState === "sending"
              ? t("ticketSending")
              : ticketState === "error"
                ? t("ticketRetry")
                : t("ticketOpen")}
        </button>
      </div>
    </div>
  );
}

const btnStyle = {
  display: "block",
  textAlign: "left" as const,
  minHeight: 40,
  padding: "10px 12px",
  border: "1px solid var(--line-2)",
  background: "var(--card-hi)",
  borderRadius: 8,
  fontSize: 14,
  fontWeight: 600,
  color: "var(--ink)",
  cursor: "pointer",
  textDecoration: "none" as const,
};
