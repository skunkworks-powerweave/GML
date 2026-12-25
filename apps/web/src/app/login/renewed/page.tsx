// /login/renewed — the first thing somebody sees after a sign-in that an administrator has renewed (spec 175): when it was,
// and whom to call if they did not ask for it. loginAction and /login/start send here; `from` is where they go on to.

import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { HelpNumber } from "@/components/HelpNumber";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { lastRenewal } from "@/lib/ascend/sign-in-codes";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { safeInternalPath } from "@/lib/safe-redirect";

export default async function RenewedPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const to = safeInternalPath((await searchParams).from);
  const session = await auth();
  const at = session && (await lastRenewal(session.user.id));
  if (!at) redirect(to);
  const t = await getTranslations("login");
  const date = at.toLocaleDateString(INTL_LOCALE[(await getLocale()) as Locale], { dateStyle: "long", timeZone: PROGRAMME_TIME_ZONE });
  return (
    <div style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, background: "var(--paper)" }}>
      <div style={{ maxWidth: 420, width: "100%", fontSize: 16, lineHeight: 1.6 }}>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 28, marginBottom: 8 }}>{t("renewed.title")}</h1>
        <p>{t("renewed.body", { date })}</p>
        <p>{t("renewed.notYou")} <HelpNumber /></p>
        <Link href={to} className="btn btn-primary" style={{ minHeight: 44, marginTop: 12 }}>{t("renewed.continue")}</Link>
      </div>
    </div>
  );
}
