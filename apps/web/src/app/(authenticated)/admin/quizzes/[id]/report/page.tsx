// /admin/quizzes/[id]/report -- the question report of one approved version
// (spec 174, D9). Administrators only. No names, nothing about fewer than 5
// people, and no filter but the version (lib/quizzes/report.ts).

import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { quizzes } from "@gml/db/schema";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { questionReport } from "@/lib/quizzes/report";
import { tabName } from "@/lib/tab-name";

export const generateMetadata = tabName("report");

export const dynamic = "force-dynamic";

const CONTROL = { minHeight: 44, maxWidth: "100%" } as const;

export default async function QuizReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ version?: string | string[] }> }) {
  await requireRole(["programme_admin", "super_admin"]);
  const { id } = await params;
  const [quiz] = isUuid(id) ? await db.select().from(quizzes).where(eq(quizzes.id, id)).limit(1) : [];
  if (!quiz) notFound();
  const t = await getTranslations("adminData");
  const { version: asked } = await searchParams;
  // Anything that is not the number of a version shows the newest one.
  const wanted = typeof asked === "string" && /^\d{1,6}$/.test(asked) ? Number(asked) : undefined;
  let report = await questionReport(db, quiz.id, wanted);
  if (!report.version && report.versions.length) report = await questionReport(db, quiz.id);
  const { version, versions, people, rows } = report;

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href={`/admin/quizzes/${quiz.id}`} style={{ display: "inline-block", minHeight: 44, paddingTop: 12 }}>
            {t("quizzes.approve.back")}
          </Link>
        }
        title={t("quizzes.report.title", { quiz: quiz.title })}
        subtitle={t(quiz.programmeId ? "quizzes.report.introProgramme" : "quizzes.report.introTeachers")}
      />
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        {!version ? (
          <p>{t("quizzes.report.noVersion")}</p>
        ) : (
          <>
            {/* A plain GET form: works with no JavaScript on a slow link. */}
            <form method="get" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" }} data-tour="report-version">
              <label style={{ display: "grid", gap: 3, fontSize: 12 }}>
                {t("quizzes.report.version")}
                <select className="text" name="version" defaultValue={String(version.versionNo)} style={CONTROL}>
                  {versions.map((v) => (
                    <option key={v.versionNo} value={v.versionNo}>
                      {v.versionNo}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="btn" style={CONTROL}>
                {t("quizzes.report.show")}
              </button>
              <a href={`/api/admin/quizzes/${quiz.id}/report/export?version=${version.versionNo}`} className="btn" style={CONTROL} data-tour="report-csv">
                {t("quizzes.report.csv")}
              </a>
            </form>
            <p style={{ margin: 0 }} role="status">
              {people === "few" ? t("quizzes.report.tooFew") : t("quizzes.report.people", { count: people })}
            </p>
            {rows.length ? (
              <div className="card card-hi" style={{ overflowX: "auto" }} data-tour="report-table" tabIndex={0} role="region" aria-label={t("quizzes.report.title", { quiz: quiz.title })}>
                <table className="t">
                  <thead>
                    <tr>
                      <th scope="col">{t("quizzes.report.question")}</th>
                      <th scope="col">{t("quizzes.report.right")}</th>
                      <th scope="col">{t("quizzes.report.wrong")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.number}>
                        <td style={{ minWidth: 180 }}>
                          {r.number}. {r.prompt}
                        </td>
                        <td>{r.right.kind === "percent" ? t("quizzes.report.percent", { percent: r.right.percent }) : t(`quizzes.report.${r.right.kind}`)}</td>
                        <td>{r.wrong.kind === "option" ? r.options[r.wrong.index] : t(`quizzes.report.${r.wrong.kind}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
