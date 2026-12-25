// /login/start — choose a password with a one-time code (spec 175). The code comes from an administrator, on the phone or
// on paper, and is typed here: it is never part of an address.

import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { StartForm } from "./StartForm";

export default async function StartPage() {
  const t = await getTranslations("login");
  return (
    <div style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, background: "var(--paper)" }}>
      <div style={{ maxWidth: 420, width: "100%" }}>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 28, marginBottom: 8 }}>{t("start.title")}</h1>
        <p style={{ fontSize: 14, color: "var(--ink-2)", lineHeight: 1.5 }}>{t("start.intro")}</p>
        <StartForm />
        <Link href="/login" style={{ display: "inline-flex", alignItems: "center", minHeight: 44, marginTop: 12, fontSize: 14, color: "var(--ink-2)" }}>{t("forgot.back")}</Link>
      </div>
    </div>
  );
}
