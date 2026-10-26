// One assignment attempt as its reviewer reads it (spec 172, AS-12 and AP-E):
// the task, the answer, the link, the files (served and audited by
// /api/documents, which checks the viewer again) and the earlier attempts with
// their status and feedback. lib/programmes/submission.ts reads it.
//
// Trainer-safe: it shows nothing an administrator alone may see, so a
// reviewing trainer's request page (/approvals/[id]) renders it as the admin
// page does. Earlier attempts link to their own pages only when the caller
// passes `earlierHref` (the admin page); otherwise they are plain text. The
// cards' headings are h2 on the admin page and h3 under the request page's
// own "The attempt" heading. Every text wraps a long word: the request page is
// read on a phone.
// Copy: admin submission.*.

import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { SubmissionForReview } from "@/lib/programmes/submission";

export async function SubmissionDetail({
  submission: s,
  earlierHref,
  headingLevel = 2,
}: {
  submission: SubmissionForReview;
  /** Where an earlier attempt opens, before its id (e.g. "/admin/programmes/submissions"). */
  earlierHref?: string;
  /** The cards' heading level: 3 under a page's own heading for the attempt. */
  headingLevel?: 2 | 3;
}) {
  const t = await getTranslations("admin");
  const H = headingLevel === 3 ? "h3" : "h2";
  return (
    <>
      {s.instructions ? (
        <section className="card" style={{ padding: "12px 14px" }}>
          <H className="label">{t("submission.instructions")}</H>
          <p style={{ margin: 0, fontSize: 13, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{s.instructions}</p>
        </section>
      ) : null}
      <section className="card card-hi" style={{ padding: "12px 14px", display: "grid", gap: 8 }}>
        <H className="label">{t("submission.answer")}</H>
        {s.body ? <p style={{ margin: 0, fontSize: 13, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{s.body}</p> : <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("submission.noAnswer")}</p>}
        {s.linkUrl ? (
          <p style={{ margin: 0, fontSize: 12, overflowWrap: "anywhere" }}>
            {t("submission.link")}{" "}
            <a href={s.linkUrl} target="_blank" rel="noopener noreferrer nofollow">{s.linkUrl}</a>
          </p>
        ) : null}
        {s.evidence.length ? (
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, overflowWrap: "anywhere" }}>
            {s.evidence.map((e) => (
              <li key={e.id}>
                <a href={`/api/documents/${e.id}`} target="_blank" rel="noopener">{e.name ?? t("submission.file")}</a>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      {s.earlier.length ? (
        <section className="card" style={{ padding: "12px 14px" }}>
          <H className="label">{t("submission.earlier")}</H>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, display: "grid", gap: 4, overflowWrap: "anywhere" }}>
            {s.earlier.map((e) => (
              <li key={e.id}>
                {earlierHref ? <Link href={`${earlierHref}/${e.id}`}>{t("submission.attempt", { n: e.attempt })}</Link> : t("submission.attempt", { n: e.attempt })}{" "}
                · {t(`submission.status.${e.status}`)}
                {e.feedback ? ` · ${e.feedback}` : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
