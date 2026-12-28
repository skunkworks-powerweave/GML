// /programmes/review/[enrolment]/[activity] -- one person's work on one task,
// as her trainer reads it (cycle 1). The two ids are only a question:
// lib/workbook/review.ts answers "not found" unless the signed-in login may
// open them now. What is private is never read for this page
// (lib/programmes/submission.ts).

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { SubmissionDetail } from "@/components/programmes/SubmissionDetail";
import { contentText, TAP } from "@/components/workbook/content";
import { ReviewBox, ReviewNotice, type ReviewQuery } from "@/components/workbook/ReviewBox";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { getSessionOrRedirect } from "@/lib/guards";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { reviewWork } from "@/lib/workbook/review";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbookAdmin"))("review.metaWork") };
}

type Props = { params: Promise<{ enrolment: string; activity: string }>; searchParams: Promise<ReviewQuery> };

export default async function ReviewWorkPage({ params, searchParams }: Props) {
  const session = await getSessionOrRedirect("/programmes/review");
  const { enrolment, activity } = await params;
  const work = await reviewWork(db as never, { id: session!.user.id }, enrolment, activity);
  if (!work) notFound();
  const t = await getTranslations("workbookAdmin.review");
  const locale = await getLocale();
  // Why there is nothing to read.
  const empty = !work.consent ? "noConsent" : work.privateParts ? "allPrivate" : work.word === "done" || work.word === "acknowledged" ? "nothingWritten" : "nothingSent";

  return (
    <div>
      <div className="page-header">
        <Link href={`/programmes/review?cohort=${work.cohortId}`} data-tour="review-back" style={TAP}>{t("back")}</Link>
        <div style={{ fontSize: 12, color: "var(--ink-3)", overflowWrap: "anywhere" }}>{work.who} · {work.cohortLabel}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 24, marginTop: 4 }}>{contentText(locale, work.reviewed).say(work.title)}</h1>
        <span className="chip">{t(`word.${work.word}`)}</span>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 14, maxWidth: 760 }}>
        <ReviewNotice query={await searchParams} />
        {work.paperOn ? (
          <p style={{ margin: 0 }}>{t("onPaper", { date: work.paperOn.toLocaleDateString(INTL_LOCALE[locale as Locale], { dateStyle: "long", timeZone: PROGRAMME_TIME_ZONE }) })}</p>
        ) : null}
        {work.submission ? <SubmissionDetail submission={work.submission} /> : work.paperOn && work.consent ? null : <p style={{ margin: 0 }}>{t(empty)}</p>}
        <ReviewBox work={work} from="trainer" />
      </div>
    </div>
  );
}
