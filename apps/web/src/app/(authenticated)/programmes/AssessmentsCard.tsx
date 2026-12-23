// The way to her programme quizzes from My programmes (spec 174, D9). Nothing
// when there is none, and nothing rather than a broken page when they cannot be
// read.

import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { myAssessments } from "@/lib/quizzes/programme";

export async function AssessmentsCard({ userId }: { userId: string }) {
  const rows = await myAssessments(db, userId).catch(() => []);
  if (rows.length === 0) return null;
  const t = await getTranslations("programmes.assessments");
  return (
    <section className="card" data-assessments-card aria-labelledby="assessments-card" style={{ padding: 14, display: "grid", gap: 8 }}>
      <h2 id="assessments-card" className="label" style={{ margin: 0 }}>
        {t("title")}
      </h2>
      <Link href="/programmes/assessments" className="btn" style={{ minHeight: 44, justifySelf: "start" }}>
        {t("open")}
      </Link>
    </section>
  );
}
