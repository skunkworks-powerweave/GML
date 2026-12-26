// /admin/programmes/reports — the programmes in figures (spec 172, R7: AR-02):
// one row per programme, cohort and phase -- enrolments by status, sessions
// held, attendance, tasks that count for the certificate, and the phase's status counts --
// filtered by programme, cohort, district and zone, with the same rows as a CSV
// (/api/admin/programmes/reports). The figures are lib/programmes/progress.ts's
// added up (lib/programmes/reports.ts), so they agree with the cohort pages.
// Programme admins and super admins only.

import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { cohorts, ENROLMENT_STATUSES, programmes } from "@gml/db/schema";
import { requireRole } from "@/lib/guards";
import { PHASE_STATUSES, programmeReport, reportFilter, shown } from "@/lib/programmes/reports";
import { placeOptions } from "@/lib/rtt/scope";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("report.title") };
}

export default async function ProgrammeReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ programme?: string; cohort?: string; district?: string; zone?: string }>;
}) {
  await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("admin");
  const filter = reportFilter(await searchParams);
  const [programmeList, cohortList, places, rows] = await Promise.all([
    db.select({ id: programmes.id, name: programmes.name }).from(programmes).orderBy(asc(programmes.name)),
    db
      .select({ id: cohorts.id, label: cohorts.label, programme: programmes.name })
      .from(cohorts)
      .innerJoin(programmes, eq(programmes.id, cohorts.programmeId))
      .orderBy(asc(programmes.name), asc(cohorts.label)),
    placeOptions(db),
    programmeReport(db, filter),
  ]);

  // The CSV is cut by the filter this page applied, so the file is the table.
  const csv = new URLSearchParams();
  if (filter.programmeId) csv.set("programme", filter.programmeId);
  if (filter.cohortId) csv.set("cohort", filter.cohortId);
  if (filter.districtId) csv.set("district", filter.districtId);
  if (filter.zoneId) csv.set("zone", filter.zoneId);
  const query = csv.toString();
  const csvHref = `/api/admin/programmes/reports${query ? `?${query}` : ""}`;

  const field = { display: "grid", gap: 3, fontSize: 11, color: "var(--ink-2)", minWidth: 0 } as const;
  const select = { maxWidth: "100%" } as const;

  return (
    <div>
      <div className="page-header">
        <Link href="/admin/programmes" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("cohort.back")}</Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("report.title")}</h1>
        <p style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 4 }}>{t("report.note")}</p>
        <p style={{ fontSize: 13, marginTop: 4 }}>
          {t.rich("report.taskNote", { link: (words) => <Link href="/admin/programmes/workbook/progress" style={{ textDecoration: "underline" }}>{words}</Link> })}
        </p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 12 }}>
        {/* A plain GET form: works with no JavaScript on a slow link. */}
        <form data-tour="report-filters" method="get" style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
          <label style={field}>
            {t("report.filters.programme")}
            <select name="programme" defaultValue={filter.programmeId ?? ""} style={select}>
              <option value="">{t("report.filters.all")}</option>
              {programmeList.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label style={field}>
            {t("report.filters.cohort")}
            <select name="cohort" defaultValue={filter.cohortId ?? ""} style={select}>
              <option value="">{t("report.filters.all")}</option>
              {cohortList.map((c) => (
                <option key={c.id} value={c.id}>{`${c.programme} · ${c.label}`}</option>
              ))}
            </select>
          </label>
          <label style={field}>
            {t("report.filters.district")}
            <select name="district" defaultValue={filter.districtId ?? ""} style={select}>
              <option value="">{t("report.filters.all")}</option>
              {places.map((d) => (
                <option key={d.districtId} value={d.districtId}>{d.districtName}</option>
              ))}
            </select>
          </label>
          <label style={field}>
            {t("report.filters.zone")}
            <select name="zone" defaultValue={filter.zoneId ?? ""} style={select}>
              <option value="">{t("report.filters.all")}</option>
              {places.map((d) => (
                <optgroup key={d.districtId} label={d.districtName}>
                  {d.zones.map((z) => (
                    <option key={z.id} value={z.id}>{z.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-sm">{t("report.filters.show")}</button>
          {/* A plain link: a prefetch would download, and audit, the report. */}
          <a href={csvHref} className="btn btn-sm">{t("cohort.download")}</a>
        </form>
        {rows.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("report.empty")}</p>
        ) : (
          <div className="card card-hi gml-wide" tabIndex={0} role="region" aria-label={t("report.title")}>
            <table className="t gml-uploads-table gml-labelled" data-testid="programme-report">
              <thead>
                <tr>
                  <th rowSpan={2} data-stick="1">{t("report.col.programme")}</th>
                  <th rowSpan={2} data-stick="2">{t("report.col.cohort")}</th>
                  <th rowSpan={2} data-stick="3">{t("report.col.phase")}</th>
                  <th colSpan={ENROLMENT_STATUSES.length}>{t("report.col.enrolments")}</th>
                  <th rowSpan={2}>{t("report.col.sessions")}</th>
                  <th rowSpan={2}>{t("report.col.attendance")}</th>
                  <th rowSpan={2}>{t("report.col.tasks")}</th>
                  <th colSpan={PHASE_STATUSES.length}>{t("report.col.phaseStatus")}</th>
                </tr>
                <tr>
                  {ENROLMENT_STATUSES.map((s) => (
                    <th key={s}>{t(`cohort.status.${s}`)}</th>
                  ))}
                  {PHASE_STATUSES.map((s) => (
                    <th key={s}>{t(`cohort.phase.${s}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown(rows).map(({ row: r, cohort, sessions, phase }) => (
                  <tr key={`${r.cohortId}:${r.phaseId ?? ""}`} data-cohort-id={r.cohortId} data-phase-id={r.phaseId ?? undefined}>
                    <td data-stick="1" data-label={t("report.col.programme")}>{r.programme}</td>
                    <td data-stick="2" data-label={t("report.col.cohort")}><Link href={`/admin/programmes/cohorts/${r.cohortId}`}>{r.cohort}</Link></td>
                    <td data-stick="3" data-label={t("report.col.phase")}>{r.phase ?? t("report.noPhase")}</td>
                    {ENROLMENT_STATUSES.map((s) => (
                      <td key={s} className="mono" data-label={`${t("report.col.enrolments")}: ${t(`cohort.status.${s}`)}`} data-none={cohort ? undefined : ""}>{cohort ? r.enrolments[s] : "—"}</td>
                    ))}
                    <td className="mono" data-label={t("report.col.sessions")} data-none={sessions ? undefined : ""}>{sessions ? r.sessionsHeld : "—"}</td>
                    <td className="mono" data-label={t("report.col.attendance")} data-none={sessions ? undefined : ""}>{sessions ? t("report.attended", { attended: r.attended, possible: r.possible }) : "—"}</td>
                    <td className="mono" data-label={t("report.col.tasks")} data-none={cohort ? undefined : ""}>
                      {!cohort ? "—" : r.tasksRequired ? t("report.tasks", { done: r.tasksDone, required: r.tasksRequired }) : t("report.noTasks")}
                    </td>
                    {PHASE_STATUSES.map((s) => (
                      <td key={s} className="mono" data-label={`${t("report.col.phaseStatus")}: ${t(`cohort.phase.${s}`)}`} data-none={phase ? undefined : ""}>{phase ? r.phaseStatus[s] : "—"}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
