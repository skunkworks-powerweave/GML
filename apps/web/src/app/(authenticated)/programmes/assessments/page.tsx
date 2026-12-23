// /programmes/assessments -- the quizzes of her programmes (spec 174, D9): what
// she can take and what she has results for. Whose: the signed-in login's own
// enrolments (lib/quizzes/programme.ts). A programme quiz counts for nothing
// (OD-16).

import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { getSessionOrRedirect } from "@/lib/guards";
import { myParticipant } from "@/lib/programmes/participant";
import { myAssessments } from "@/lib/quizzes/programme";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("programmes"))("assessments.metaTitle") };
}

export default async function AssessmentsPage() {
  const session = await getSessionOrRedirect("/programmes/assessments");
  const t = await getTranslations("programmes.assessments");
  const rows = await myAssessments(db, session.user.id);
  const enrolled = await myParticipant(db, session.user.id);
  const button = { minHeight: 44, textDecoration: "none" };

  return (
    <div>
      <div className="page-header">
        {enrolled ? (
          <p style={{ fontSize: 12 }}>
            <Link href="/programmes">{t("back")}</Link>
          </p>
        ) : null}
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("intro")}</p>
      </div>
      <div className="page-body" data-tour="assessments-list" style={{ display: "grid", gap: 12 }}>
        {rows.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("none")}</p> : null}
        {rows.map((q) => (
          <section key={q.slug} className="card" data-assessment={q.slug} style={{ padding: 14, display: "grid", gap: 6 }}>
            <h2 style={{ margin: 0, fontSize: 16, overflowWrap: "anywhere" }}>{q.title}</h2>
            <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>
              {q.programmeName} · {q.practice ? t("practice") : q.attempts === 0 ? t("notTaken") : t(q.passed ? "passed" : "notPassed", { count: q.attempts })}
            </p>
            {q.canTake && (q.timeLimitSeconds !== null || q.maxAttempts !== null) ? (
              <p style={{ margin: 0, fontSize: 13 }}>
                {[q.maxAttempts !== null && t("attemptsAllowed", { count: q.maxAttempts }), q.timeLimitSeconds !== null && t("timeLimit", { minutes: Math.floor(q.timeLimitSeconds / 60) })].filter(Boolean).join(" ")}
              </p>
            ) : null}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {q.canTake ? (
                <Link href={`/programmes/assessments/${q.slug}`} className="btn btn-primary" style={button}>
                  {t(q.practice ? "practise" : "take")}
                </Link>
              ) : null}
              {q.attempts > 0 ? (
                <Link href={`/programmes/assessments/${q.slug}/history`} className="btn" style={button}>
                  {t("results")}
                </Link>
              ) : null}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
