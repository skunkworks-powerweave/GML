// /admin/programmes — the programmes and their cohorts (spec 172, R7: AR-01),
// each cohort with how many are enrolled and still open, linking to its page
// (roster, progress, completion). The consent forms waiting for review are
// one click away, and so are the reports (AR-02) and the CSV onboarding of
// participants (AP-I). Programme admins and super admins only.

import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq, sql } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { cohorts, consentDocuments, programmeEnrolments, programmes } from "@gml/db/schema";
import { requireRole } from "@/lib/guards";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("cohort.indexTitle") };
}

export default async function ProgrammesIndexPage() {
  await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("admin");
  const tm = await getTranslations("mel");
  const rows = await db
    .select({
      programmeId: programmes.id,
      programme: programmes.name,
      cohortId: cohorts.id,
      cohort: cohorts.label,
      status: cohorts.status,
      enrolled: sql<number>`count(${programmeEnrolments.id})::int`,
      open: sql<number>`count(${programmeEnrolments.id}) FILTER (WHERE ${programmeEnrolments.status} IN ('active', 'paused'))::int`,
    })
    .from(programmes)
    .innerJoin(cohorts, eq(cohorts.programmeId, programmes.id))
    .leftJoin(programmeEnrolments, eq(programmeEnrolments.cohortId, cohorts.id))
    .groupBy(programmes.id, programmes.name, cohorts.id, cohorts.label, cohorts.status)
    .orderBy(asc(programmes.name), asc(cohorts.label));
  const [{ waiting }] = await db
    .select({ waiting: sql<number>`count(*)::int` })
    .from(consentDocuments)
    .where(eq(consentDocuments.status, "received"));

  const byProgramme = new Map<string, { name: string; cohorts: typeof rows }>();
  for (const r of rows) {
    const p = byProgramme.get(r.programmeId) ?? { name: r.programme, cohorts: [] };
    p.cohorts.push(r);
    byProgramme.set(r.programmeId, p);
  }

  return (
    <div>
      <div className="page-header">
        <Link href="/admin" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("consent.back")}</Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("cohort.indexTitle")}</h1>
        <p data-tour="programmes-links" style={{ fontSize: 13, marginTop: 4, display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Link href="/admin/programmes/consent">{t("cohort.consentWaiting", { count: waiting })}</Link>
          <Link href="/admin/programmes/reports">{t("report.title")}</Link>
          <Link href="/admin/data/cohorts">{t("cohort.makeLink")}</Link>
          <Link href="/admin/programmes/onboarding">{t("programmes.onboardLink")}</Link>
          <Link href="/admin/programmes/mel">{tm("dashboard.link")}</Link>
        </p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {rows.length === 0 ? <p style={{ margin: 0, fontSize: 13 }}>{t("cohort.none")}</p> : null}
        {[...byProgramme.values()].map((p) => (
          <section data-tour="programmes-list" key={p.name} className="card">
            <h2 style={{ fontWeight: 600, fontSize: 14, margin: 0, padding: "12px 14px" }}>{p.name}</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {p.cohorts.map((c) => (
                <li key={c.cohortId} style={{ padding: "10px 14px", borderTop: "1px solid var(--line)", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                  <Link href={`/admin/programmes/cohorts/${c.cohortId}`} style={{ fontWeight: 500, fontSize: 13 }}>{c.cohort}</Link>
                  <span className="chip">{t(`cohort.cohortStatus.${c.status}`)}</span>
                  <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("cohort.counts", { enrolled: c.enrolled, open: c.open })}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
