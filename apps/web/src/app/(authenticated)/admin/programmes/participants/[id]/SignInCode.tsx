"use client";

// The buttons for a one-time code on a participant's page (spec 175). The code comes back in the answer of the action and
// from nowhere else, so it stays on the screen until the administrator leaves the page or presses again.

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { SubmitButton } from "@/components/SubmitButton";
import { signInCodeAction, type SignInCodeState } from "./actions";

export function SignInCode({ participantId, may, mayCancel }: { participantId: string; may: "first" | "renewal" | null; mayCancel: boolean }) {
  const t = useTranslations("programmes.client.signInCode");
  const [state, action] = useActionState<SignInCodeState, FormData>(signInCodeAction, {});
  const { given } = state;
  const button = (what: "first" | "renewal" | "cancel", label: string, look: string) => (
    <form action={action}>
      <input type="hidden" name="participantId" value={participantId} />
      <input type="hidden" name="what" value={what} />
      {/* Before a renewal it is said that the old password stops at once. */}
      <SubmitButton className={look} style={{ minHeight: 44 }} action={what === "renewal" ? "renewSignIn" : undefined}>{label}</SubmitButton>
    </form>
  );
  return (
    <>
      {given ? (
        <div role="status" data-testid="sign-in-code-given" style={{ padding: 12, border: "1px solid var(--line-2)", borderRadius: "var(--r-2)", background: "var(--card-hi)", display: "grid", gap: 6, fontSize: 14 }}>
          <strong>{t("given")}</strong>
          <span>{t("username")}: <strong className="mono" style={{ fontSize: 18 }}>{given.username}</strong></span>
          <span>{t("code")}: <strong className="mono" style={{ fontSize: 18, whiteSpace: "nowrap" }}>{given.code}</strong></span>
          <span>{t("until", { date: given.until })}</span>
        </div>
      ) : null}
      {state.cancelled ? <p role="status" style={{ margin: 0, fontSize: 13 }}>{t("cancelled")}</p> : null}
      {state.error ? <p role="alert" style={{ margin: 0, fontSize: 13, color: "var(--rust)" }}>{t(`why.${state.error}`)}</p> : null}
      {may ? <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t(`help.${may}`)}</p> : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {may ? button(may, t(`give.${may}`), "btn btn-primary") : null}
        {mayCancel ? button("cancel", t("cancel"), "btn") : null}
      </div>
    </>
  );
}
