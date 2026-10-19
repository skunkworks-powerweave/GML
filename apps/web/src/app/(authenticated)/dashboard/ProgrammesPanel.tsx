// The Programmes panel on an administrator's Home (spec 172, R7: AR-02's
// dashboard filter): one programme, or all, in seven figures, each linking to
// the page that holds the thing counted. The figures are lib/programmes/panel.ts's.

import Link from "next/link";
import type { getTranslations } from "next-intl/server";
import type { ProgrammePanel } from "@/lib/programmes/panel";

type Translate = Awaited<ReturnType<typeof getTranslations>>;

export function ProgrammesPanel({ t, panel }: { t: Translate; panel: ProgrammePanel }) {
  const reports = `/admin/programmes/reports${panel.selectedId ? `?programme=${panel.selectedId}` : ""}`;
  const notPerCohort = panel.sessionsHeld === null;
  const figures = [
    { key: "activeEnrolments", label: t("programmes.activeEnrolments"), value: String(panel.activeEnrolments), href: reports },
    { key: "cohortsRunning", label: t("programmes.cohortsRunning"), value: String(panel.cohortsRunning), href: "/admin/programmes" },
    {
      key: "sessionsHeld",
      label: t("programmes.sessionsHeld"),
      value: notPerCohort ? "—" : String(panel.sessionsHeld),
      hint: notPerCohort ? t("programmes.notPerCohort") : undefined,
      href: reports,
    },
    {
      key: "attendance",
      label: t("programmes.attendance"),
      value: notPerCohort ? "—" : t("programmes.attendanceValue", { attended: panel.attended ?? 0, possible: panel.possible ?? 0 }),
      hint: notPerCohort ? t("programmes.notPerCohort") : t("programmes.attendanceHint"),
      href: reports,
    },
    { key: "consentWaiting", label: t("programmes.consentWaiting"), value: String(panel.consentWaiting), href: "/admin/programmes/consent" },
    { key: "attemptsWaiting", label: t("programmes.attemptsWaiting"), value: String(panel.attemptsWaiting), href: "/approvals?type=assignment_submission" },
    { key: "completions", label: t("programmes.completions"), value: String(panel.completions), href: reports },
  ];
  return (
    <article className="card card-hi" data-testid="programmes-panel">
      <header style={{ padding: "18px 20px 6px", display: "flex", flexWrap: "wrap", gap: 12, alignItems: "end", justifyContent: "space-between" }}>
        <h2 style={{ fontFamily: "var(--serif)", fontSize: 21, fontWeight: 500, color: "var(--navy)" }}>{t("programmes.title")}</h2>
        {/* A plain GET form: ?programme=<id> in the address, and it works with no JavaScript. */}
        <form method="get" action="/dashboard" style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap" }}>
          <label style={{ display: "grid", gap: 3, fontSize: 11, color: "var(--ink-2)", minWidth: 0 }}>
            {t("programmes.filter")}
            <select name="programme" defaultValue={panel.selectedId ?? "all"} style={{ maxWidth: "100%" }}>
              <option value="all">{t("programmes.all")}</option>
              {panel.options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-sm">
            {t("programmes.show")}
          </button>
        </form>
      </header>
      <ul
        style={{
          listStyle: "none",
          margin: 0,
          padding: "10px 20px 18px",
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))",
          gap: "14px 24px",
        }}
      >
        {figures.map((f) => (
          <li key={f.key} data-figure={f.key} style={{ minWidth: 0 }}>
            <Link href={f.href} className="gml-row-link" style={{ display: "block", color: "inherit", textDecoration: "none" }}>
              <div style={{ fontSize: 12.5, color: "var(--slate-2)" }}>{f.label}</div>
              <div style={{ fontSize: 22, fontWeight: 600, lineHeight: 1.2, marginTop: 4, color: "var(--navy)", fontVariantNumeric: "tabular-nums" }}>
                {f.value}
              </div>
              {f.hint ? <div style={{ fontSize: 12, color: "var(--slate-3)", marginTop: 2 }}>{f.hint}</div> : null}
            </Link>
          </li>
        ))}
      </ul>
    </article>
  );
}
