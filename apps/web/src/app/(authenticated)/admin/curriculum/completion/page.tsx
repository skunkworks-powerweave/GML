// /admin/curriculum/completion -- the module completion report: for every
// module, how many lessons it has, how many active teachers have marked at
// least one done and how many have marked all of them (lib/curriculum/tree.ts
// moduleReport). Counts only, no names. The same rows as a CSV
// (/api/admin/curriculum/completion). Programme admins and super admins only.

import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { requireRole } from "@/lib/guards";
import { moduleReport } from "@/lib/curriculum/tree";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("curriculum.completionTitle") };
}

export default async function ModuleCompletionPage() {
  await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("admin");
  const rows = await moduleReport(db);
  const cell = { padding: "6px 10px", textAlign: "left", fontSize: 13, verticalAlign: "top" } as const;
  const num = { ...cell, textAlign: "right", whiteSpace: "nowrap" } as const;

  return (
    <div>
      <div className="page-header">
        <Link href="/admin/curriculum" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("curriculum.back")}</Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("curriculum.completionTitle")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("curriculum.completionIntro")}</p>
        <div style={{ marginTop: 12 }}>
          <a data-tour="completion-download" href="/api/admin/curriculum/completion" className="btn btn-sm" download>{t("curriculum.downloadCsv")}</a>
        </div>
      </div>
      <div className="page-body">
        {rows.length === 0 ? (
          <p style={{ color: "var(--ink-3)" }}>{t("curriculum.empty")}</p>
        ) : (
          <div className="card" style={{ overflowX: "auto" }} role="region" aria-label={t("curriculum.completionTitle")} tabIndex={0}>
            <table data-tour="completion-table" data-module-report style={{ width: "100%", borderCollapse: "collapse" }}>
              <caption style={{ ...cell, fontWeight: 600 }}>{t("curriculum.completionTitle")}</caption>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--paper-2)" }}>
                  <th scope="col" style={cell}>{t("curriculum.col.phase")}</th>
                  <th scope="col" style={cell}>{t("curriculum.col.subject")}</th>
                  <th scope="col" style={cell}>{t("curriculum.col.module")}</th>
                  <th scope="col" style={num}>{t("curriculum.col.lessons")}</th>
                  <th scope="col" style={num}>{t("curriculum.col.started")}</th>
                  <th scope="col" style={num}>{t("curriculum.col.completed")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} style={{ borderBottom: "1px solid var(--paper-2)" }}>
                    <td style={cell}>{r.phase} · {r.term}</td>
                    <td style={cell}>
                      {r.subject}
                      {!r.subjectActive ? <span className="chip" style={{ marginLeft: 6 }}>{t("curriculum.inactive")}</span> : null}
                    </td>
                    <td style={cell}>{r.module}</td>
                    <td style={num}>{r.lessons}</td>
                    <td style={num}>{r.started}</td>
                    <td style={num}>{r.lessons === 0 ? "—" : r.completed}</td>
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
