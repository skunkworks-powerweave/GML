// /admin/programmes/mel/quizzes -- ASCEND quiz results (Cycle 1, plan 13.3), for
// programme admins and super admins: the quizzes inside the LMS for one cohort,
// and a preview of a Google Forms result file that stores nothing and gives
// nobody credit. Both reads are lib/workbook/quiz-report.ts.

import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, cohorts } from "@gml/db/schema";
import { requireRole } from "@/lib/guards";
import { CSV_MAX_BYTES } from "@/lib/teaching/csv";
import { quizResults, SAMPLE_CSV, type LmsResult } from "@/lib/workbook/quiz-report";
import { QuizFileForm } from "./quiz-file-form";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbookAdmin"))("quiz.title") };
}

export default async function AscendQuizPage({ searchParams }: { searchParams: Promise<{ cohort?: string | string[] }> }) {
  await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("workbookAdmin");
  const { cohort: asked } = await searchParams;
  const options = await db.select({ id: cohorts.id, label: cohorts.label }).from(cohorts).where(eq(cohorts.programmeId, ASCEND_PROGRAMME_ID)).orderBy(asc(cohorts.label));
  const cohortId = options.find((c) => c.id === asked)?.id ?? options[0]?.id;
  const lms = cohortId ? await quizResults(db, cohortId) : null;
  const cell = (r: LmsResult) => {
    const state = t(`quiz.state.${r.state}`);
    if (r.score === null) return state;
    const result = t("quiz.scored", { state, score: r.score });
    return r.attempts > 1 ? t("quiz.attempts", { result, n: r.attempts }) : result;
  };
  const card = { padding: 14, display: "grid", gap: 10 } as const;
  const h2 = { fontWeight: 600, fontSize: 15 } as const;
  const note = { margin: 0, fontSize: 12, color: "var(--ink-3)" } as const;

  return (
    <div>
      <div className="page-header">
        <Link href="/admin/programmes/mel" className="btn btn-sm btn-ghost" style={{ marginBottom: 6, minHeight: 44 }}>
          {t("quiz.back")}
        </Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("quiz.title")}</h1>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {!cohortId || !lms ? (
          <p>{t("quiz.noCohort")}</p>
        ) : (
          <>
            <form method="get" data-tour="quiz-cohort" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" }}>
              <label style={{ display: "grid", gap: 3, fontSize: 12, minWidth: 0 }}>
                {t("quiz.cohort")}
                <select name="cohort" defaultValue={cohortId} style={{ minHeight: 44, maxWidth: "100%" }}>
                  {options.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="btn" style={{ minHeight: 44 }}>
                {t("quiz.show")}
              </button>
            </form>

            <section className="card" data-tour="quiz-lms" style={card}>
              <h2 style={h2}>{t("quiz.lms")}</h2>
              <p style={note}>{t("quiz.lmsNote")}</p>
              {lms.quizzes.length === 0 ? (
                <p style={{ margin: 0, fontSize: 13 }}>{t("quiz.noQuiz")}</p>
              ) : lms.people.length === 0 ? (
                <p style={{ margin: 0, fontSize: 13 }}>{t("quiz.noPeople")}</p>
              ) : (
                <div style={{ overflowX: "auto" }} tabIndex={0} role="region" aria-label={t("quiz.lms")}>
                  <table className="t">
                    <thead>
                      <tr>
                        <th scope="col">{t("quiz.person")}</th>
                        {lms.quizzes.map((q) => (
                          <th key={q.id} scope="col">
                            {q.title}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {lms.people.map((p) => (
                        <tr key={p.enrolmentId}>
                          <th scope="row">{p.name}</th>
                          {lms.quizzes.map((q) => (
                            <td key={q.id} data-result={`${p.enrolmentId}:${q.id}`}>
                              {cell(p.results[q.id]!)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="card" data-tour="quiz-file" style={card}>
              <h2 style={h2}>{t("quiz.fileHeading")}</h2>
              <p style={{ margin: 0, fontSize: 13 }}>{t("quiz.fileIntro")}</p>
              <p style={note}>{t("quiz.fileColumns")}</p>
              <p style={note}>{t("quiz.missing")}</p>
              <p style={{ margin: 0 }}>
                <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`} download="quiz-sample.csv" className="btn btn-sm" style={{ minHeight: 44 }}>
                  {t("quiz.sample")}
                </a>
              </p>
              <QuizFileForm cohortId={cohortId} maxKb={CSV_MAX_BYTES / 1024} />
            </section>
          </>
        )}
      </div>
    </div>
  );
}
