// /admin/programmes/onboarding — a list of participants from a CSV (spec 172,
// AP-I; spec 175): the file format with a sample, the cohort to enrol into
// (planned or running cohorts of active tracking programmes), the check that
// saves nothing, and for a super admin the applying of what was checked
// (lib/programmes/onboarding.ts). How a new login is handed over is said here
// too. Programme admins and super admins only.

import type { Metadata } from "next";
import Link from "next/link";
import Papa from "papaparse";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { cohorts, programmes } from "@gml/db/schema";
import { requireRole } from "@/lib/guards";
import { ONBOARDING_COLUMNS, ONBOARDING_MAX_ROWS, ONBOARDING_SAMPLE } from "@/lib/programmes/onboarding";
import { OnboardingForm } from "./onboarding-form";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("onboarding.metaTitle") };
}

/** The place columns: a name or code, whose example differs per deployment. */
const PLACES = new Set(["school", "zone", "district", "state"]);

export default async function OnboardingPage() {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("admin");

  const options = await db
    .select({ id: cohorts.id, cohort: cohorts.label, programme: programmes.name })
    .from(cohorts)
    .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
    .where(and(eq(programmes.workflow, "tracking"), eq(programmes.active, true), inArray(cohorts.status, ["planned", "running"])))
    .orderBy(asc(programmes.name), asc(cohorts.label));

  // Each column's example is the first the sample gives.
  const sample = Papa.parse<Record<string, string>>(ONBOARDING_SAMPLE, { header: true, skipEmptyLines: true }).data;
  const example = (column: string) =>
    PLACES.has(column) ? t("onboarding.formTable.placeExample") : (sample.map((r) => r[column]).find((v) => v) ?? "");
  const required = (column: string) =>
    column === "fullName" || column === "institutionKind" || column === "identityVerified"
      ? t("onboarding.formTable.yes")
      : column === "email" || column === "phone"
        ? t("onboarding.formTable.emailOrPhone")
        : t("onboarding.formTable.no");

  return (
    <div>
      <div className="page-header">
        <Link href="/admin/programmes" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("cohort.back")}</Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("onboarding.title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("onboarding.intro")}</p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        <p data-testid="onboarding-activation" style={{ margin: 0, fontSize: 13 }}>{t("onboarding.activation")}</p>
        {options.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13 }}>
            {t("cohort.none")} <Link href="/admin/data/cohorts">{t("cohort.makeLink")}</Link>
          </p>
        ) : null}
        <OnboardingForm
          cohorts={options.map((o) => ({ id: o.id, label: `${o.programme} · ${o.cohort}` }))}
          sample={ONBOARDING_SAMPLE}
          maxRows={ONBOARDING_MAX_ROWS}
          mayApply={session.user.role === "super_admin"}
        />

        <section className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
          <p style={{ margin: 0, fontSize: 13 }}>{t("onboarding.format")}</p>
          <p style={{ margin: 0, fontSize: 13 }}>{t("onboarding.required")}</p>
          <p data-testid="onboarding-verified" style={{ margin: 0, fontSize: 13 }}>{t("onboarding.verified")}</p>
          <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("onboarding.noOverwrite")}</p>
          <div style={{ overflowX: "auto" }} tabIndex={0}>
            <table className="t" data-testid="onboarding-format">
              <thead>
                <tr>
                  <th>{t("onboarding.formTable.column")}</th>
                  <th>{t("onboarding.formTable.required")}</th>
                  <th>{t("onboarding.formTable.example")}</th>
                </tr>
              </thead>
              <tbody>
                {ONBOARDING_COLUMNS.map((c) => (
                  <tr key={c}>
                    <td className="mono" style={{ fontSize: 12 }}>{c}</td>
                    <td>{required(c)}</td>
                    <td>{example(c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h2 className="label">{t("onboarding.sample")}</h2>
          <pre data-testid="onboarding-sample" tabIndex={0} role="region" aria-label={t("onboarding.sample")} className="mono" style={{ margin: 0, fontSize: 11, overflowX: "auto", whiteSpace: "pre", padding: 10, background: "var(--card-hi)", borderRadius: "var(--r-2, 8px)" }}>
            {ONBOARDING_SAMPLE}
          </pre>
        </section>
      </div>
    </div>
  );
}
