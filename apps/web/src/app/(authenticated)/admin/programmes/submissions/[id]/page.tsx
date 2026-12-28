// /admin/programmes/submissions/[id] — one assignment attempt, as its reviewer
// reads it (spec 172, AS-12): the task, who, the answer, the link, the files
// (served and audited by /api/documents), and the earlier attempts with their
// feedback (components/programmes/SubmissionDetail.tsx, which a reviewing
// trainer's /approvals/[id] renders too). The decision itself is taken on
// /approvals/[id], linked from here while the attempt waits. A workbook attempt
// that needs no approval is marked as reviewed (or acknowledged) here, as a
// trainer does it (lib/workbook/review.ts), in either district. Programme admins
// and super admins only.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { approvals } from "@gml/db/schema";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { submissionForReview } from "@/lib/programmes/submission";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { SubmissionDetail } from "@/components/programmes/SubmissionDetail";
import { ReviewBox, ReviewNotice, type ReviewQuery } from "@/components/workbook/ReviewBox";
import { reviewWork } from "@/lib/workbook/review";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("submission.metaTitle") };
}

export default async function SubmissionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<ReviewQuery> }) {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const id = uuidOrNotFound((await params).id);
  const t = await getTranslations("admin");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });

  const [s, [pending]] = await Promise.all([
    submissionForReview(db as never, id),
    db
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.itemType, "assignment_submission"), eq(approvals.itemId, id), eq(approvals.status, "pending")))
      .limit(1),
  ]);
  if (!s) notFound();
  const work = s.activityId ? await reviewWork(db as never, { id: session!.user.id }, s.enrolmentId, s.activityId) : null;

  return (
    <div>
      <div className="page-header">
        <Link href="/approvals" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("submission.back")}</Link>
        <div style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--ink-3)" }}>{s.who}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 24, marginTop: 4 }}>{s.title}</h1>
        <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 4, display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span>{t("submission.attempt", { n: s.attempt })}</span>
          <span className="chip">{t(`submission.status.${s.status}`)}</span>
          {s.submittedAt ? <span className="mono">{when(s.submittedAt)}</span> : null}
        </div>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        {pending ? (
          <p data-tour="submission-decide" style={{ margin: 0 }}>
            <Link href={`/approvals/${pending.id}`} className="btn btn-primary btn-sm">{t("submission.decide")}</Link>
          </p>
        ) : null}
        <ReviewNotice query={(await searchParams) ?? {}} />
        <SubmissionDetail submission={s} earlierHref="/admin/programmes/submissions" />
        {work?.submissionId === s.id ? <ReviewBox work={work} from="admin" /> : null}
      </div>
    </div>
  );
}
