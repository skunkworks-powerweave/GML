// /login/forgot — request a password-reset email.
//
// Spec 168 established the SMTP-aware UX this keeps: tell the user up front
// that email cannot be sent here, rather than accepting their address and
// showing a success message for a message that will never arrive.
//
// Renders one of two things:
//   (a) a banner explaining that resets go through an administrator, or
//   (b) the ForgotPasswordForm, which calls Supabase's recovery flow.
//
// THE FLAG MOVED. This used to read SMTP_HOST from the application's own
// environment. Under Supabase that is the wrong signal entirely -- SMTP is
// configured in the Supabase dashboard, so SMTP_HOST can be unset on a
// deployment where email works perfectly, and set on one where it does not.
// AUTH_EMAIL_ENABLED is the explicit statement of intent instead; see
// lib/auth-email.ts for what IT has to do to turn it on.
//
// The banner is a UX affordance, not a security signal. The underlying action
// returns the same neutral "if that address has an account..." response in both
// branches, so probing it still reveals nothing about who has an account. What
// the banner prevents is a user typing their address, being told to check their
// inbox, and waiting for a message that was never going to arrive.
//
// The value is NOT exposed to the client (no NEXT_PUBLIC_ prefix), so an
// attacker cannot enumerate which deployments have email by reading bundled JS.
//
// An ASCEND participant asks the programme team, who check who is asking and
// give a new one-time code (spec 175). That works without e-mail.

import { PublicHelp } from "@/components/tour/PublicHelp";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { HelpNumber } from "@/components/HelpNumber";
import { authEmailEnabled } from "@/lib/auth-email";
import { ForgotPasswordForm } from "./ForgotPasswordForm";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage() {
  const emailEnabled = authEmailEnabled();
  const t = await getTranslations("login");

  return (
    <div
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        background: "var(--paper)",
      }}
    >
      <div style={{ maxWidth: 420, width: "100%" }}>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 28, marginBottom: 8 }}>
          {t("forgot.title")}
        </h1>
        <section data-testid="forgot-code" style={{ marginTop: 16, padding: "12px 14px", border: "1px solid var(--line-2)", borderRadius: "var(--r-2)", fontSize: 14, lineHeight: 1.5 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600 }}>{t("forgot.codeTitle")}</h2>
          <p style={{ margin: "4px 0" }}>{t("forgot.codeBody")} <HelpNumber /></p>
          <Link href="/login/start" style={{ display: "inline-flex", alignItems: "center", minHeight: 44 }}>{t("forgot.codeUse")}</Link>
        </section>
        {emailEnabled ? (
          <ForgotPasswordForm />
        ) : (
          <>
            <div
              role="alert"
              data-testid="forgot-password-smtp-unavailable"
              style={{
                marginTop: 16,
                marginBottom: 20,
                padding: "12px 14px",
                border: "1px solid var(--saffron)",
                background: "var(--saffron-soft)",
                borderRadius: "var(--r-2)",
                fontSize: 13,
                color: "var(--ink-2)",
                lineHeight: 1.5,
              }}
            >
              <strong>{t("forgot.unavailable")}</strong>
              <br />
              {t("forgot.unavailableHelp")}
            </div>
            <Link
              href="/login"
              style={{
                display: "inline-block",
                marginTop: 12,
                fontSize: 13,
                color: "var(--ink-2)",
              }}
            >
              {t("forgot.back")}
            </Link>
          </>
        )}
        <PublicHelp page="forgot" />
      </div>
    </div>
  );
}
