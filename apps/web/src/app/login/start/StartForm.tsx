"use client";

import { useActionState, useState, type InputHTMLAttributes } from "react";
import { useTranslations } from "next-intl";
import { MIN_PASSWORD_LENGTH } from "@/lib/password-policy";
import { loginAction, type LoginState } from "../actions";
import { LoginError } from "../login-error";
import { startAction, type StartState } from "./actions";

const column: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 14, marginTop: 16 };
// 16px: a phone does not zoom in on the field. A name or a code is typed as it is, so no capitals and no corrections.
const asTyped = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false } as const;

function Field({ label, hint, ...input }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span style={{ fontSize: 14, color: "var(--ink-2)", fontWeight: 500 }}>{label}</span>
      <input
        required
        {...input}
        style={{ minHeight: 44, padding: "10px 12px", border: "1px solid var(--line-2)", borderRadius: "var(--r-2, 8px)", background: "var(--card-hi)", fontSize: 16, width: "100%", boxSizing: "border-box" }}
      />
      {hint ? <span style={{ fontSize: 13, color: "var(--ink-3)" }}>{hint}</span> : null}
    </label>
  );
}

const Submit = ({ pending, children }: { pending: boolean; children: React.ReactNode }) => (
  <button type="submit" disabled={pending} className="btn btn-primary" style={{ minHeight: 44, justifyContent: "center", fontSize: 15, opacity: pending ? 0.6 : 1 }}>
    {children}
  </button>
);

export function StartForm() {
  const [state, formAction, pending] = useActionState<StartState, FormData>(startAction, {});
  // React empties a form after its action. What was sent is kept here, so that one mistake does not mean typing it all again.
  const [sent, setSent] = useState<Record<string, string>>({});
  const t = useTranslations("login");
  if (state.signIn) return <SignIn username={sent.username} said={state.signIn} />;

  const kept = (name: string) => ({ name, defaultValue: sent[name] });
  const wrong = state.message ?? (state.error ? t(`start.error.${state.error}`) : null);
  return (
    <form action={formAction} onSubmit={(e) => setSent(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>)} style={column}>
      <Field label={t("start.username")} hint={t("start.usernameHint")} {...kept("username")} {...asTyped} autoComplete="username" />
      <Field label={t("start.code")} {...kept("code")} {...asTyped} autoComplete="one-time-code" />
      <Field label={t("reset.newPassword", { min: MIN_PASSWORD_LENGTH })} {...kept("password")} type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} />
      <Field label={t("reset.confirmPassword")} {...kept("confirm")} type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} />
      {wrong ? <p role="alert" style={{ fontSize: 14, color: "var(--rust)", margin: 0 }}>{wrong}</p> : null}
      <Submit pending={pending}>{pending ? t("reset.saving") : t("start.submit")}</Submit>
    </form>
  );
}

/** After a code that has ended, when she is not signed in: with what is known about the new password, and no more. */
function SignIn({ username, said }: { username?: string; said: "saved" | "uncertain" }) {
  const [state, formAction, pending] = useActionState<LoginState | undefined, FormData>(loginAction, {});
  const t = useTranslations("login");
  const tAction = useTranslations("action");
  return (
    <form action={formAction} style={column}>
      <p role="status" data-said={said} style={{ fontSize: 15, lineHeight: 1.5, margin: 0 }}>{t(`start.${said}`)}</p>
      <Field label={t("identifier")} name="email" defaultValue={username} {...asTyped} autoComplete="username" />
      <Field label={tAction("password")} name="password" type="password" autoComplete="current-password" />
      <LoginError code={state?.error} fontSize={14} />
      <Submit pending={pending}>{pending ? tAction("signingIn") : tAction("signIn")}</Submit>
    </form>
  );
}
