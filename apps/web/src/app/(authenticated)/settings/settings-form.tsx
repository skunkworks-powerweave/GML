"use client";

// Settings form — 4 sections (Display / Privacy / Language / Account) backed by
// the locked `user_prefs` schema. Save-on-change with 400ms debounce (the
// language is saved on the tap; see pickLanguage); only the *delta* (changed
// fields since initial load) is PUT to `/api/user-prefs`, which keeps the audit
// log readable (the API records a `user_prefs.update` row with a `keys`
// metadata array per spec 024).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { SignOutButton } from "@/components/nav/SignOutButton";
import { signOutAction } from "./actions";
import { ChangePasswordForm } from "./ChangePasswordForm";

export type Density = "dense" | "regular" | "loose";
export type FontScale = "regular" | "large" | "xlarge";
export type UiLanguage = "en" | "hi" | "bo";

export type SettingsFormValues = {
  density: Density;
  fontScale: FontScale;
  highContrast: boolean;
  reducedMotion: boolean;
  showWatermark: boolean;
  uiLanguage: UiLanguage;
};

type SaveState = "idle" | "saving" | "saved" | "error";

type Props = {
  initial: SettingsFormValues;
  email: string;
  roleLabel: string;
  /** chip variant class — e.g. "chip-saffron", "chip-indigo". Empty string falls back to neutral .chip. */
  roleChipKind: string;
  /** The session's password must be replaced before anything else. */
  passwordRequired?: boolean;
};

// Compute the subset of `current` whose values differ from `baseline`. Keeps
// the audit log uncluttered: only edited fields get persisted on each PUT.
function computeDelta(baseline: SettingsFormValues, current: SettingsFormValues): Partial<SettingsFormValues> {
  const delta: Partial<SettingsFormValues> = {};
  (Object.keys(current) as (keyof SettingsFormValues)[]).forEach((k) => {
    if (current[k] !== baseline[k]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (delta as any)[k] = current[k];
    }
  });
  return delta;
}

/** Preferences the layouts render (lang, strings, body classes): a save must re-render them. */
const RENDERED_BY_LAYOUT: ReadonlyArray<keyof SettingsFormValues> = ["uiLanguage", "highContrast", "reducedMotion"];

export function SettingsForm({ initial, email, roleLabel, roleChipKind, passwordRequired = false }: Props) {
  const router = useRouter();
  const t = useTranslations("home.client.settingsForm");
  const tAction = useTranslations("action");
  const tLanguage = useTranslations("language");
  const [values, setValues] = useState<SettingsFormValues>(initial);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const baselineRef = useRef<SettingsFormValues>(initial);
  // The values most recently handed to flush(). The debounce compares against
  // these rather than the saved baseline, so a save already on its way (the
  // language, sent on the tap) is not sent a second time 400ms later.
  const sentRef = useRef<SettingsFormValues>(initial);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef<AbortController | null>(null);

  const flush = useCallback(async (next: SettingsFormValues) => {
    const delta = computeDelta(baselineRef.current, next);
    if (Object.keys(delta).length === 0) {
      setSaveState("idle");
      return;
    }
    // Cancel any in-flight request — the latest values supersede earlier ones.
    if (inFlightRef.current) inFlightRef.current.abort();
    const ctrl = new AbortController();
    inFlightRef.current = ctrl;
    sentRef.current = next;
    setSaveState("saving");
    setErrorMsg(null);
    try {
      const res = await fetch("/api/user-prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(delta),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({ error: "save_failed" }))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      baselineRef.current = next;
      setSaveState("saved");
      // The menus, tabs and skip link are rendered by the shared
      // (authenticated) layout, which the App Router never re-renders on a
      // soft navigation. Without this the chrome kept the old language on
      // every page until a hard reload, under a "Saved" badge. refresh()
      // re-renders the server tree in place, root layout (<html lang>)
      // included, and fetches no document. The same for the Display
      // switches, whose body classes that root layout renders.
      if (RENDERED_BY_LAYOUT.some((k) => k in delta)) router.refresh();
      // Auto-clear the "Saved" pill after 1.6s so the form looks idle again.
      setTimeout(() => {
        setSaveState((s) => (s === "saved" ? "idle" : s));
      }, 1600);
    } catch (err) {
      if ((err as Error).name === "AbortError") return; // superseded — silent
      sentRef.current = baselineRef.current;
      setSaveState("error");
      // What the API said (an error code), or nothing; the badge says, in the
      // user's language, that the save failed, and carries the code as its
      // tooltip for whoever is asked to look into it.
      setErrorMsg((err as Error).message || null);
    }
  }, [router]);

  // The language is saved on the tap, not after the debounce. On a phone this
  // is the only language control, and the next thing a user does is tap a tab
  // to see the result: that unmounted the form inside the 400ms window, the
  // effect cleanup cancelled the timer, and the choice was silently lost.
  const pickLanguage = (code: UiLanguage) => {
    const next = { ...values, uiLanguage: code };
    setValues(next);
    if (timerRef.current) clearTimeout(timerRef.current);
    void flush(next);
  };

  // Debounced save effect — runs 400ms after the last change.
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    // Skip the no-op on first mount (values === initial), and anything
    // already sent.
    const isDirty = Object.keys(computeDelta(sentRef.current, values)).length > 0;
    if (!isDirty) return;
    timerRef.current = setTimeout(() => {
      void flush(values);
    }, 400);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [values, flush]);

  // That cleanup also runs on unmount, so a change made just before tapping a
  // tab was cancelled with its timer and never saved. Send whatever is still
  // unsent on the way out; keepalive lets the request outlive the page.
  const latestRef = useRef(values);
  useEffect(() => {
    latestRef.current = values;
  }, [values]);
  useEffect(
    () => () => {
      const latest = latestRef.current;
      if (Object.keys(computeDelta(sentRef.current, latest)).length === 0) return;
      void fetch("/api/user-prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(computeDelta(baselineRef.current, latest)),
        keepalive: true,
      }).catch(() => undefined);
    },
    [],
  );

  const set = useCallback(<K extends keyof SettingsFormValues>(key: K, value: SettingsFormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  }, []);

  const saveBadge = useMemo(() => {
    if (saveState === "saving") {
      return (
        <span style={{ fontSize: 11, color: "var(--ink-3)" }} aria-live="polite">
          {tAction("saving")}
        </span>
      );
    }
    if (saveState === "saved") {
      return (
        <span className="chip chip-lichen" aria-live="polite" role="status">
          {tAction("saved")}
        </span>
      );
    }
    if (saveState === "error") {
      return (
        <span className="chip chip-rust" role="alert" title={errorMsg ?? undefined}>
          {t("couldNotSave")}
        </span>
      );
    }
    return null;
  }, [saveState, errorMsg, t, tAction]);

  return (
    <>
      <SectionCard title={t("display")} tour="settings-display" badge={saveBadge} sub={t("zoomHint")}>
        {/* ONLY WHAT TAKES EFFECT. Density and Text size were here and saved
            without changing anything: there are no density rules at all, and
            nearly every size in the app is an inline px value a body
            font-size cannot reach (CSS zoom can, but it also multiplies the
            vw/vh sizes the help panel, QuickFind and the upload modal use,
            pushing them off a phone's screen). The columns stay; the controls
            come back when the sizes are rem-based. Until then, say what does
            work (the card's sub line). */}
        <ToggleRow
          first
          label={t("highContrast")}
          hint={t("highContrastHelp")}
          value={values.highContrast}
          onChange={(v) => set("highContrast", v)}
        />
        <ToggleRow
          label={t("reducedMotion")}
          hint={t("reducedMotionHelp")}
          value={values.reducedMotion}
          onChange={(v) => set("reducedMotion", v)}
        />
      </SectionCard>

      <SectionCard title={t("privacy")}>
        {/* Was a "Watermark videos with my name" switch that the player never
            read -- it always draws the overlay. Stated rather than offered:
            honouring it would let a viewer remove the viewer-identifying
            overlay (SM-4) just before recording the screen. */}
        <div
          data-testid="watermark-always-on"
          style={{
            margin: "14px 0",
            padding: "14px 18px",
            background: "var(--teal-tint)",
            color: "var(--ink)",
            fontSize: 13.5,
            lineHeight: 1.5,
            borderRadius: "var(--r-2)",
          }}
        >
          <div style={{ fontWeight: 600 }}>{t("watermarkTitle")}</div>
          <div>{t("watermarkBody")}</div>
          <div>{t("footageNote")}</div>
        </div>
      </SectionCard>

      <SectionCard title={t("language")} tour="settings-language" sub={t("languageNote")}>
        {/* Each language by its own name, in its own script (language.*), so a
            user can find theirs whatever the page is in. */}
        <div style={{ display: "grid", gap: 0 }}>
          <LangPill first active={values.uiLanguage === "en"} onClick={() => pickLanguage("en")}>
            <span lang="en">{tLanguage("english")}</span>
          </LangPill>
          <LangPill active={values.uiLanguage === "hi"} onClick={() => pickLanguage("hi")}>
            <span style={{ fontFamily: "var(--deva)" }} lang="hi">{tLanguage("hindi")}</span>
          </LangPill>
          <LangPill active={values.uiLanguage === "bo"} onClick={() => pickLanguage("bo")}>
            <span className="tib" lang="bo">{tLanguage("bhoti")}</span>
          </LangPill>
        </div>
      </SectionCard>

      <SectionCard title={t("account")} tour="settings-account">
        <KvRow label={t("email")} first>
          <span className="mono" style={{ fontSize: 12 }}>{email}</span>
        </KvRow>
        <KvRow label={t("role")}>
          <span
            className={`chip${roleChipKind ? ` ${roleChipKind}` : ""}`}
            style={{ textTransform: "capitalize" }}
          >
            {roleLabel}
          </span>
        </KvRow>
        {/* id: the target of the "Change password now" button Settings shows
            at the top while an administrator-set password must be replaced. */}
        <KvRow label={t("password")} id="change-password">
          {/* Was an <a href="/account/security"> — a route that has never
              existed. With self-service reset off until IT configures SMTP,
              this is the ONLY way a user can change the password an
              administrator chose for them. */}
          <ChangePasswordForm required={passwordRequired} />
        </KvRow>
        <KvRow label={t("replayTour")}>
          <ReplayTourButton />
        </KvRow>
        <KvRow label={t("signOut")}>
          <form action={signOutAction}>
            {/* Same submit path as the Topbar, so the QuickFind-recents wipe
                in SignOutButton runs here too. Previously this surface used a
                bare <a href="/api/auth/signout">, which skipped that cleanup
                and left the previous user's recents on the device. */}
            <SignOutButton
              style={{
                height: 34,
                padding: "0 12px",
                border: "1px solid var(--error-tint)",
                borderRadius: 8,
                background: "var(--card-hi)",
                color: "var(--error)",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {t("endSession")}
            </SignOutButton>
          </form>
        </KvRow>
      </SectionCard>
    </>
  );
}

// Spec 123 — "Replay tour" PUTs {ftuxSeenAt: null} into /api/user-prefs and
// then reloads the page so the (authenticated)/layout.tsx server component
// reads the cleared timestamp and re-mounts <FTUXTour>. The reload is the
// simplest way to re-arm the overlay without bubbling client state up out of
// a deep tree; FTUX is a once-a-quarter affordance so the page hit is
// acceptable.
function ReplayTourButton() {
  const t = useTranslations("home.client.settingsForm.replay");
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  const replay = async () => {
    setState("saving");
    try {
      const res = await fetch("/api/user-prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ftuxSeenAt: null }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Full reload so the layout's server-side user_prefs read picks up the
      // cleared timestamp and re-mounts the FTUXTour overlay.
      window.location.reload();
    } catch {
      setState("error");
    }
  };
  return (
    <button
      type="button"
      onClick={replay}
      disabled={state === "saving"}
      style={{
        height: 34,
        padding: "0 12px",
        border: "1px solid var(--line-2)",
        borderRadius: 8,
        background: "var(--card-hi)",
        color: state === "error" ? "var(--rust)" : "var(--ink)",
        fontSize: 13,
        fontWeight: 600,
        cursor: state === "saving" ? "wait" : "pointer",
      }}
    >
      {state === "saving" ? t("rearming") : state === "error" ? t("failed") : t("idle")}
    </button>
  );
}

// ---------- internal building blocks ----------

function SectionCard({
  title,
  children,
  badge,
  sub,
  tour,
}: {
  title: string;
  children: React.ReactNode;
  badge?: React.ReactNode;
  /** One line under the title saying what the card is for. */
  sub?: string;
  tour?: string;
}) {
  return (
    <article className="card card-hi" data-tour={tour} style={{ overflow: "hidden" }}>
      <header style={{ padding: "14px 18px", borderBottom: "1px solid var(--line)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <h2 style={{ fontFamily: "var(--sans)", fontSize: 16, fontWeight: 600, color: "var(--ink)", margin: 0 }}>{title}</h2>
          {badge ? <span style={{ marginLeft: "auto" }}>{badge}</span> : null}
        </div>
        {sub ? <div style={{ fontSize: 13, color: "var(--slate)", marginTop: 2 }}>{sub}</div> : null}
      </header>
      <div style={{ padding: "0 18px" }}>{children}</div>
    </article>
  );
}

function ToggleRow({
  label,
  hint,
  value,
  onChange,
  first = false,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  /** The card's first row: the header's rule is its top line. */
  first?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        padding: "12px 0",
        borderTop: first ? 0 : "1px solid var(--line)",
        gap: 12,
      }}
    >
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{label}</div>
        {hint ? (
          <div style={{ fontSize: 12.5, color: "var(--slate)", marginTop: 2, lineHeight: 1.4 }}>{hint}</div>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-label={label}
        onClick={() => onChange(!value)}
        style={{
          width: 46,
          height: 26,
          borderRadius: 99,
          background: value ? "var(--teal)" : "var(--line-2)",
          position: "relative",
          border: "none",
          padding: 0,
          cursor: "pointer",
          flexShrink: 0,
          transition: "background 0.15s",
        }}
      >
        <span
          style={{
            position: "absolute",
            top: 3,
            left: value ? 23 : 3,
            width: 20,
            height: 20,
            borderRadius: "50%",
            background: "var(--card-hi)",
            boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)",
            transition: "left 0.15s",
          }}
        />
      </button>
    </div>
  );
}

function LangPill({
  active,
  onClick,
  children,
  first = false,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  /** The card's first row: the header's rule is its top line. */
  first?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        width: "100%",
        minHeight: 48,
        padding: "12px 10px",
        background: active ? "var(--teal-tint)" : "transparent",
        color: active ? "var(--teal-deep)" : "var(--ink)",
        border: 0,
        borderTop: first ? 0 : "1px solid var(--line)",
        borderRadius: 0,
        fontSize: 14,
        fontWeight: 600,
        textAlign: "left",
        cursor: "pointer",
        fontFamily: "var(--sans)",
      }}
    >
      {children}
    </button>
  );
}

function KvRow({
  label,
  id,
  children,
  first = false,
}: {
  label: string;
  id?: string;
  children: React.ReactNode;
  /** The card's first row: the header's rule is its top line. */
  first?: boolean;
}) {
  return (
    <div
      id={id}
      style={{
        // An in-page link to the row lands it below the sticky top bar.
        scrollMarginTop: 80,
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        padding: "12px 0",
        borderTop: first ? 0 : "1px solid var(--line)",
        gap: 12,
      }}
    >
      <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)", minWidth: 90 }}>{label}</div>
      <div style={{ marginLeft: "auto" }}>{children}</div>
    </div>
  );
}
