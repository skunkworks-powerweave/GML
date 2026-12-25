"use client";

// Desktop login shell — 1:1 lift of the original `login.jsx` two-pane design
// (brand panel left + form right) from spec 034. Held verbatim here so the
// desktop UX stays pixel-identical after spec 136 split the page.tsx into a
// server-side device branch.
//
// Every visible string translates via the next-intl client hook
// `useTranslations` (spec 125 did the tabs and buttons only; the brand panel,
// instructions, field label and footer stayed English until UAT 2026-09-27).
// The provider is supplied by ./layout.tsx (route-segment layout), which reads
// the optional pre-auth `gml-locale` cookie and resolves the bundle server-
// side. The Password tab toggle and email/password inputs stay as ordinary
// client-side state; the language picker writes the cookie and refreshes.

import { useActionState, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { loginAction, type LoginState } from "./actions";
import type { LoginShellProps } from "./shell-props";
import { EmailLinkForm } from "./email-link-form";
import { LoginLanguagePicker } from "./language-picker";
import { LoginError } from "./login-error";
import { useSent } from "./use-sent";

export function DesktopLogin({ from, emailEnabled, linkError }: LoginShellProps) {
  const [state, formAction, pending] = useActionState<LoginState | undefined, FormData>(
    loginAction,
    {},
  );
  const [sent, keep] = useSent();
  const kept = state?.error === "busy" ? sent : null; // nobody looked at it: pressing again is all there is to do
  const [mode, setMode] = useState<"password" | "magic">("password");
  const tAction = useTranslations("action");
  const tLanguage = useTranslations("language");
  const t = useTranslations("login");

  return (
    <div style={{ minHeight: "100dvh", display: "grid", gridTemplateColumns: "1.05fr 1fr" }}>
      {/* Left: brand panel */}
      <div
        className="login-brand"
        style={{
          position: "relative",
          background: "linear-gradient(180deg, oklch(0.32 0.08 268) 0%, oklch(0.22 0.07 268) 100%)",
          color: "var(--paper)",
          padding: 48,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", gap: 12 }}>
          <span
            style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              background: "var(--saffron)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontFamily: "var(--serif)",
              // 18px spilled "GML" out of the 36px tile on both sides.
              fontSize: 13,
              letterSpacing: "-0.02em",
              fontWeight: 700,
              color: "oklch(0.18 0.05 268)",
            }}
            aria-hidden
          >
            GML
          </span>
          <div style={{ fontFamily: "var(--serif)", fontSize: 20, fontWeight: 600 }}>
            Goldenmile RTT LMS
          </div>
        </div>

        <svg
          viewBox="0 0 600 600"
          preserveAspectRatio="xMidYMid slice"
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0.5, zIndex: 0 }}
          aria-hidden
        >
          <defs>
            <linearGradient id="login-sky" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="oklch(0.42 0.10 268)" />
              <stop offset="100%" stopColor="oklch(0.22 0.07 268)" />
            </linearGradient>
          </defs>
          <rect width="600" height="600" fill="url(#login-sky)" />
          <circle cx="460" cy="120" r="42" fill="oklch(0.92 0.04 60)" opacity="0.55" />
          <path
            d="M0 420 L80 320 L160 380 L260 240 L360 360 L460 280 L600 350 L600 600 L0 600 Z"
            fill="oklch(0.16 0.04 268)"
            opacity="0.85"
          />
          <path
            d="M0 480 L100 410 L220 460 L340 380 L460 460 L580 410 L600 440 L600 600 L0 600 Z"
            fill="oklch(0.10 0.03 268)"
          />
          {/* Prayer-flag accent atop the tallest peak (from prototype) */}
          <path
            d="M260 240 L240 290 L280 290 Z M260 240 L270 270 L295 280"
            stroke="oklch(0.85 0.02 268)"
            strokeWidth="2"
            fill="oklch(0.85 0.02 268)"
            opacity="0.7"
          />
        </svg>

        <div style={{ position: "relative", zIndex: 1, marginTop: "auto", maxWidth: 460 }}>
          <div
            style={{
              fontFamily: "var(--serif)",
              fontSize: 38,
              lineHeight: 1.15,
              letterSpacing: "-0.02em",
            }}
          >
            {t("hero")}
          </div>
          <p style={{ marginTop: 18, fontSize: 14, lineHeight: 1.55, color: "oklch(0.85 0.03 60)", maxWidth: 420 }}>
            {t("intro")}
          </p>
          <div
            style={{
              marginTop: 28,
              display: "flex",
              gap: 32,
              fontFamily: "var(--mono)",
              fontSize: 11,
              color: "oklch(0.82 0.02 60)",
            }}
          >
            <Stat n="500+" label={t("stats.teachers")} />
            <Stat n="11" label={t("stats.zones")} />
            <Stat n="3" label={t("stats.phases")} />
            <Stat n="2" label={t("stats.districts")} />
          </div>
        </div>

        <div
          style={{
            position: "relative",
            zIndex: 1,
            marginTop: 28,
            fontSize: 11,
            fontFamily: "var(--mono)",
            color: "oklch(0.75 0.02 60)",
          }}
        >
          {t("confidential")}
        </div>
      </div>

      {/* Right: form */}
      <div
        style={{
          background: "var(--paper)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 48,
          position: "relative",
        }}
      >
        <div style={{ width: "100%", maxWidth: 380 }}>
          <div className="label">{tAction("signIn")}</div>
          <h1 style={{ fontFamily: "var(--serif)", fontSize: 30, marginTop: 4 }}>{tAction("welcomeBack")}</h1>
          {/* The email half only where the magic-link tab below is shown: it
              said so unconditionally, also where email is off. */}
          <p style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 6, marginBottom: 24 }}>
            {emailEnabled ? t("instructionsWithEmail") : t("instructions")}
          </p>

          {/* The magic-link tab only exists when outbound email does. On a
              deployment with no SMTP relay configured in Supabase, offering it
              would send the user to a form whose success message is a lie. */}
          <div
            style={{
              display: emailEnabled ? "flex" : "none",
              gap: 12,
              borderBottom: "1px solid var(--line)",
              marginBottom: 16,
              fontSize: 12,
            }}
          >
            {(["password", "magic"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                style={{
                  background: "none",
                  border: "none",
                  padding: "8px 0",
                  borderBottom: mode === m ? "2px solid var(--ink)" : "2px solid transparent",
                  color: mode === m ? "var(--ink)" : "var(--ink-3)",
                  fontWeight: mode === m ? 600 : 500,
                }}
              >
                {m === "password" ? tAction("password") : tAction("magicLink")}
              </button>
            ))}
          </div>

          {mode === "password" || !emailEnabled ? (
            <form action={formAction} onSubmit={keep} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {/* proxy.ts captured the page the user actually wanted; carry it
                  through the POST so loginAction can send them back there. */}
              <input type="hidden" name="from" value={from} />
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 12, color: "var(--ink-2)", fontWeight: 500 }}>{t("identifier")}</span>
                <input
                  name="email"
                  defaultValue={kept?.email}
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  style={{
                    padding: "9px 11px",
                    border: "1px solid var(--line-2)",
                    borderRadius: "var(--r-2)",
                    background: "var(--card-hi)",
                    fontSize: 14,
                  }}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span style={{ color: "var(--ink-2)", fontWeight: 500 }}>{tAction("password")}</span>
                  {/* Spec 161 — wires the previously-stubbed `#` href to
                      the /login/forgot page (added by this spec). */}
                  <Link href="/login/forgot" style={{ fontSize: 11 }}>{tAction("forgotPassword")}</Link>
                </div>
                <input
                  name="password"
                  defaultValue={kept?.password}
                  type="password"
                  autoComplete="current-password"
                  required
                  style={{
                    padding: "9px 11px",
                    border: "1px solid var(--line-2)",
                    borderRadius: "var(--r-2)",
                    background: "var(--card-hi)",
                    fontSize: 14,
                  }}
                />
              </label>
              {/* A failed sign-in attempt replaces the email-link notice. */}
              <LoginError code={state?.error ?? linkError} />

              <button
                type="submit"
                disabled={pending}
                className="btn btn-primary"
                style={{
                  width: "100%",
                  justifyContent: "center",
                  padding: "10px 12px",
                  fontSize: 14,
                  opacity: pending ? 0.6 : 1,
                }}
              >
                {pending ? tAction("signingIn") : tAction("signIn")}
              </button>
            </form>
          ) : (
            <EmailLinkForm />
          )}

          {/* An ASCEND participant with a one-time code (spec 175). */}
          <p style={{ marginTop: 18, fontSize: 13, textAlign: "center" }}>
            <Link href="/login/start" data-testid="start-link">{t("start.link")}</Link>
          </p>

          {/* Someone without a login asks for one; a programme admin decides
              it on /approvals. */}
          <p style={{ marginTop: 18, fontSize: 13, textAlign: "center" }}>
            <Link href="/request-account" data-testid="request-account-link">
              {t("requestAccount.link")}
            </Link>
          </p>

          <div
            style={{
              marginTop: 28,
              paddingTop: 18,
              borderTop: "1px solid var(--line)",
              fontSize: 11,
              color: "var(--ink-3)",
              display: "flex",
              justifyContent: "space-between",
              fontFamily: "var(--mono)",
            }}
          >
            <span>{t("footer")}</span>
            <span>{t("version", { version: "1.0", build: "2026.05" })}</span>
          </div>
        </div>

        {/* Language switcher — absolute top-right per prototype. The picker
            sets a gml-locale cookie and refreshes; ./layout.tsx reads it. */}
        <LoginLanguagePicker
          labels={{
            english: tLanguage("english"),
            hindi: tLanguage("hindi"),
            bhoti: tLanguage("bhoti"),
          }}
        />

      </div>
    </div>
  );
}

function Stat({ n, label }: { n: string; label: string }) {
  return (
    <div>
      <div style={{ fontSize: 22, fontFamily: "var(--serif)", color: "var(--paper)" }}>{n}</div>
      {label}
    </div>
  );
}
