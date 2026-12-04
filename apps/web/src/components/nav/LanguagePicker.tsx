"use client";

// LanguagePicker — Topbar client island for the EN / हिन्दी / བོད་ཡིག switcher.
// Spec 155 (Workflow Run 14 audit-closure, MEDIUM).
//
// The shipped Topbar in spec 027 rendered a <details> dropdown with three
// hardcoded list items and no onChange handler; the button label was a static
// "EN". The audit flagged that the picker is visible chrome that lies — clicks
// did nothing and the label never reflected the user's actual locale.
//
// This island POSTs (PUT) to /api/user-prefs (spec 024) with the chosen
// locale, then forces a full document reload so the authenticated layout
// re-reads user_prefs.uiLanguage and the next-intl provider (spec 125) picks
// up the new messages bundle on the next paint. This used to claim that
// router.refresh() could not do it because the provider and <html lang> sit
// above every routable subtree; a refresh re-renders the whole server tree,
// root layout included, and the Settings language pills rely on exactly that.
//
// Failure modes are surfaced through a small inline status row instead of a
// toast (we don't want a new dependency just to surface a 400/500); the row
// auto-clears on the next picker open so it never blocks a retry.

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "./Icon";

/** Locale enum mirrors `@/i18n/config::SUPPORTED_LOCALES`. */
export type LocaleCode = "en" | "hi" | "bo";

/**
 * Display labels: each language's own name, in its own script, whatever the
 * page's language -- so a user can find theirs. Not translated, on purpose.
 */
const LABELS: Record<LocaleCode, { native: string; chip: string }> = {
  // i18n-ignore: a language's self-name ("English") stays as it is in every locale
  en: { native: "English", chip: "EN" },
  hi: { native: "हिन्दी", chip: "हि" },
  bo: { native: "བོད་ཡིག", chip: "བོ" },
};

const ORDER: ReadonlyArray<LocaleCode> = ["en", "hi", "bo"];

type Props = {
  /**
   * The locale the page is rendered in (i18n/resolve.ts, via the layout) --
   * the same one every string came from, which is what makes the no-op for
   * picking it again below correct. It used to be the database value while
   * the strings followed the cookie, so the option shown as current could be
   * the one the user was trying to switch TO, and picking it did nothing.
   */
  current: LocaleCode;
  /** Optional translated label for the picker (rendered as sr-only text). */
  ariaLabel?: string;
};

export default function LanguagePicker({ current, ariaLabel }: Props) {
  const t = useTranslations("home.client.languagePicker");
  const tLanguage = useTranslations("language");
  const pickerLabel = ariaLabel ?? tLanguage("pickerLabel");
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<LocaleCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const detailsRef = useRef<HTMLDetailsElement | null>(null);

  // Close on outside click — <details> handles its own toggle but won't close
  // when the user clicks elsewhere; without this the dropdown lingers and
  // overlaps the bell icon.
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (!detailsRef.current) return;
      if (!detailsRef.current.contains(e.target as Node)) {
        detailsRef.current.removeAttribute("open");
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const onPick = useCallback(
    async (next: LocaleCode) => {
      // Clicking the already-selected locale is a no-op — saves a needless
      // round-trip and a full-page reload.
      if (next === current) {
        detailsRef.current?.removeAttribute("open");
        setOpen(false);
        return;
      }
      setPending(next);
      setError(null);
      try {
        const res = await fetch("/api/user-prefs", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ uiLanguage: next }),
        });
        if (!res.ok) {
          setError(t("saveFailed"));
          setPending(null);
          return;
        }
        // A full reload so the layouts re-resolve the locale and the
        // NextIntlClientProvider re-mounts with the new messages bundle.
        // (router.refresh() would also re-render the shared layout -- the
        // Settings pills use it -- this just predates that.)
        window.location.reload();
      } catch {
        setError(t("networkError"));
        setPending(null);
      }
    },
    [current, t],
  );

  const summaryChip = LABELS[current].chip;

  return (
    <details
      ref={detailsRef}
      data-testid="topbar-language-picker"
      data-current-locale={current}
      style={{ position: "relative" }}
      onToggle={(e) => {
        const el = e.currentTarget as HTMLDetailsElement;
        setOpen(el.open);
        if (el.open) setError(null);
      }}
    >
      <summary
        aria-label={pickerLabel}
        style={{
          listStyle: "none",
          cursor: pending ? "progress" : "pointer",
          display: "flex",
          alignItems: "center",
          gap: 6,
          height: 38,
          padding: "0 10px",
          border: "1px solid var(--line-2)",
          borderRadius: 9,
          fontSize: 13,
          fontWeight: 600,
          color: "var(--ink)",
          background: "var(--card-hi)",
          fontFamily: current === "hi" ? "var(--deva)" : current === "bo" ? "var(--tib)" : undefined,
        }}
      >
        <span aria-hidden="true" style={{ display: "inline-flex", color: "var(--slate-2)" }}>
          <Icon name="globe" size={17} stroke={1.6} />
        </span>
        {pending ? "…" : summaryChip}
        <span aria-hidden="true" style={{ display: "inline-flex", color: "var(--slate-2)" }}>
          <Icon name="chevDown" size={14} stroke={1.8} />
        </span>
      </summary>
      <ul
        style={{
          position: "absolute",
          right: 0,
          top: "calc(100% + 6px)",
          listStyle: "none",
          margin: 0,
          padding: 8,
          background: "var(--card-hi)",
          border: "1px solid var(--line)",
          borderRadius: 12,
          boxShadow: "var(--shadow-3)",
          minWidth: 200,
          zIndex: 20,
        }}
      >
        {ORDER.map((code) => {
          const isCurrent = code === current;
          const label = LABELS[code].native;
          return (
            <li key={code} style={{ margin: 0 }}>
              <button
                type="button"
                onClick={() => onPick(code)}
                disabled={pending !== null}
                data-locale-option={code}
                aria-pressed={isCurrent}
                style={{
                  width: "100%",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  minHeight: 44,
                  padding: "0 12px",
                  border: "none",
                  background: isCurrent ? "var(--teal-tint-2)" : "transparent",
                  color: "var(--ink)",
                  fontSize: 15,
                  fontWeight: 600,
                  // Each option in its own script's face; --tib is the bundled
                  // Tibetan webfont (globals.css), so བོད་ཡིག does not depend on
                  // the client machine having a Tibetan font installed.
                  fontFamily: code === "hi" ? "var(--deva)" : code === "bo" ? "var(--tib)" : undefined,
                  textAlign: "left",
                  cursor: pending !== null ? "progress" : "pointer",
                  borderRadius: 8,
                }}
              >
                <span lang={code}>{label}</span>
                {isCurrent ? (
                  <span aria-hidden style={{ display: "inline-flex", color: "var(--teal)" }}>
                    <Icon name="check" size={18} stroke={2} />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
        {error ? (
          <li
            role="alert"
            data-testid="topbar-language-picker-error"
            style={{
              padding: "6px 10px",
              fontSize: 11,
              color: "var(--rust)",
              borderTop: "1px solid var(--line)",
              marginTop: 4,
            }}
          >
            {error}
          </li>
        ) : null}
      </ul>
    </details>
  );
}
