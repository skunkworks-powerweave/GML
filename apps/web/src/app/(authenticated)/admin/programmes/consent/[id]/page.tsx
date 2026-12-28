// /admin/programmes/consent/[id] -- an administrator reads a participant's digital
// consent (MEL M2) before verifying or rejecting it on the queue. A digital
// consent has no file to open, so this is how it is read. Programme admins and
// super admins only (checked here and again in lib/mel/consent.ts); opening it is
// audited BEFORE anything is shown, and a view that cannot be recorded shows
// nothing. An erased consent has nothing personal left to show.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ConsentRecord } from "@/components/programmes/ConsentRecord";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { readDigitalConsent } from "@/lib/mel/consent";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("mel"))("consentView.metaTitle") };
}

export default async function DigitalConsentPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const { id } = await params;
  const read = await readDigitalConsent(db, { id: session.user.id, role: session.user.role }, id);
  if (read.status === "not_found") notFound();
  const t = await getTranslations("mel");
  const admin = await getTranslations("admin");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];

  return (
    <div>
      <div className="page-header">
        <Link href="/admin/programmes/consent" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>
          {t("consentView.back")}
        </Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>
          {read.status === "ok" ? t("consentView.title", { name: read.record.participant.name }) : t("consentView.metaTitle")}
        </h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("consentView.intro")}</p>
        {read.status === "ok" ? (
          <p style={{ marginTop: 6 }}>
            <span className="chip" data-status={read.record.status}>
              {t("consentView.status", { status: admin(`consent.status.${read.record.status}`) })}
            </span>
          </p>
        ) : null}
      </div>
      <div data-tour="consent-record" className="page-body">
        {read.status === "ok" ? <ConsentRecord record={read.record} intl={intl} /> : null}
        {read.status === "unavailable" ? (
          <p role="alert" style={{ fontSize: 13, color: "var(--rust)" }}>
            {t("consentView.unavailable")}
          </p>
        ) : null}
        {read.status === "gone" ? <p style={{ fontSize: 13 }}>{t("consentView.gone")}</p> : null}
      </div>
    </div>
  );
}
