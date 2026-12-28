// /admin/quizzes/[id]/results -- who of a programme quiz's participants has a
// result: attempts, best score, passed (spec 174, D9), as /rtt/progress shows
// teachers. Administrators only. Apart from the question report, and from
// workbook progress and MEL.

import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { cohorts, quizzes } from "@gml/db/schema";
import { PageHeader } from "@/components/ui/PageHeader";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { isUuid } from "@/lib/ids";
import { dateTimeIst } from "@/lib/ist";
import { cohortResult } from "@/lib/quizzes/report";
import { tabName } from "@/lib/tab-name";

export const generateMetadata = tabName("results");

export const dynamic = "force-dynamic";

const CONTROL = { minHeight: 44, maxWidth: "100%" } as const;

export default async function QuizResultsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ cohort?: string | string[] }> }) {
  await requireRole(["programme_admin", "super_admin"]);
  const { id } = await params;
  const [quiz] = isUuid(id) ? await db.select().from(quizzes).where(eq(quizzes.id, id)).limit(1) : [];
  if (!quiz?.programmeId) notFound();
  const t = await getTranslations("adminData");
  const locale = INTL_LOCALE[(await getLocale()) as Locale];
  const { cohort: asked } = await searchParams;
  const options = await db.select({ id: cohorts.id, label: cohorts.label }).from(cohorts).where(eq(cohorts.programmeId, quiz.programmeId)).orderBy(asc(cohorts.label));
  const cohortId = options.find((c) => c.id === asked)?.id ?? null;
  const rows = await cohortResult(db, { id: quiz.id, programmeId: quiz.programmeId }, cohortId);

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href={`/admin/quizzes/${quiz.id}`} style={{ display: "inline-block", minHeight: 44, paddingTop: 12 }}>
            {t("quizzes.approve.back")}
          </Link>
        }
        title={t("quizzes.results.title", { quiz: quiz.title })}
        subtitle={t("quizzes.results.intro")}
      />
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        <form method="get" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" }} data-tour="results-cohort">
          <label style={{ display: "grid", gap: 3, fontSize: 12, minWidth: 0 }}>
            {t("quizzes.results.cohort")}
            <select className="text" name="cohort" defaultValue={cohortId ?? ""} style={CONTROL}>
              <option value="">{t("quizzes.results.allCohorts")}</option>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn" style={CONTROL}>
            {t("quizzes.report.show")}
          </button>
          <a href={`/api/admin/quizzes/${quiz.id}/results/export${cohortId ? `?cohort=${cohortId}` : ""}`} className="btn" style={CONTROL} data-tour="results-csv">
            {t("quizzes.report.csv")}
          </a>
        </form>
        {rows.length === 0 ? (
          <p>{t("quizzes.results.none")}</p>
        ) : (
          <div className="card card-hi" style={{ overflowX: "auto" }} data-tour="results-table" tabIndex={0} role="region" aria-label={t("quizzes.results.title", { quiz: quiz.title })}>
            <table className="t">
              <thead>
                <tr>
                  {(["name", "cohort", "attempts", "best", "result", "last"] as const).map((k) => (
                    <th key={k} scope="col">
                      {t(`quizzes.results.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.name}</td>
                    <td>{r.cohort}</td>
                    <td className="mono">{r.attempts}</td>
                    <td className="mono">{t("quizzes.report.percent", { percent: r.bestScore })}</td>
                    <td>
                      <span className={r.passed ? "chip chip-lichen" : "chip"}>{t(r.passed ? "quizzes.results.passed" : "quizzes.results.notPassed")}</span>
                    </td>
                    <td style={{ fontSize: 12 }}>{dateTimeIst(r.lastAt, locale)}</td>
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
