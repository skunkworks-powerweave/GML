// What was recorded about one person's work on one activity, and the button that
// records it: the trainer's work page and the administrators' submission page.
// The second question is a <details>: it asks without script, and what she typed stays.

import { getLocale, getTranslations } from "next-intl/server";
import { reviewAction } from "@/app/(authenticated)/programmes/review/actions";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { REVIEW_COMMENT_MAX, REVIEW_ERRORS, type ReviewWork } from "@/lib/workbook/review";
import { TYPED } from "./content";

export type ReviewQuery = { saved?: string | string[]; error?: string | string[] };

/** How the last save ended: `error` is looked up in a fixed list, nothing else of the address is shown. */
export async function ReviewNotice({ query }: { query: ReviewQuery }) {
  const t = await getTranslations("workbookAdmin.review");
  const error = REVIEW_ERRORS.find((e) => e === query.error);
  return error ? (
    <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>{t(`errors.${error}`)}</p>
  ) : query.saved === "1" ? (
    <p role="status" style={{ margin: 0 }}>{t("saved")}</p>
  ) : null;
}

export async function ReviewBox({ work, from }: { work: ReviewWork; from: "trainer" | "admin" }) {
  const t = await getTranslations("workbookAdmin.review");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const day = (d: Date) => d.toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });
  const read = work.action === "review";
  return (
    <>
      {work.review ? (
        <section className="card card-hi" style={{ padding: "12px 14px", display: "grid", gap: 6 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{t(work.review.seen ? "acknowledgedOn" : "reviewedOn", { date: day(work.review.at) })}</p>
          {work.review.comment ? (
            <>
              <span className="label">{t("words")}</span>
              <p style={TYPED}>{work.review.comment}</p>
            </>
          ) : null}
        </section>
      ) : null}
      {work.action ? (
        <form action={reviewAction} data-tour="review-action" style={{ display: "grid", gap: 10, justifyItems: "start" }}>
          <input type="hidden" name="enrolment" value={work.enrolmentId} />
          <input type="hidden" name="activity" value={work.activityId} />
          <input type="hidden" name="submission" value={work.submissionId ?? ""} />
          <input type="hidden" name="from" value={from} />
          {read ? (
            <label style={{ display: "grid", gap: 4, justifySelf: "stretch", fontSize: 13 }}>
              {t("comment")}
              <textarea name="comment" rows={4} maxLength={REVIEW_COMMENT_MAX} className="text" />
            </label>
          ) : null}
          <details>
            <summary className="btn btn-primary" style={{ minHeight: 44 }}>{t(read ? "markReviewed" : "acknowledge")}</summary>
            <p style={{ margin: "10px 0" }}>{t("second")}</p>
            <button type="submit" className="btn btn-primary" style={{ minHeight: 44 }}>{t("save")}</button>
          </details>
        </form>
      ) : null}
    </>
  );
}
