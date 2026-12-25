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
// A workbook attempt that was sent has answers instead of a text: each is
// shown beside the question of the version that was answered. What is not sent,
// and what is private, never arrives here (lib/programmes/submission.ts).
// Showing somebody's answers, text or files is recorded once per opening.
// Copy: admin submission.*, workbookAdmin answers.* and review.*.

import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { checkCards, visibleBlocks, type Activity, type Answers } from "@gml/shared/workbook";
import { contentText, TYPED } from "@/components/workbook/content";
import { recordAuditDedup } from "@/lib/audit";
import type { SubmissionForReview } from "@/lib/programmes/submission";

async function Withheld() {
  return <p style={{ margin: 0, fontSize: 13 }}>{(await getTranslations("workbookAdmin"))("answers.withheld")}</p>;
}

async function SubmittedAnswers({ version, answers }: { version: Activity; answers: Answers }) {
  const t = await getTranslations("workbookAdmin");
  const words = await getTranslations("workbook.client");
  const { say } = contentText(await getLocale(), version.reviewed);
  return (
    <>
      <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("answers.version")}</p>
      <dl data-answers style={{ margin: 0, display: "grid", gap: 10, fontSize: 13, overflowWrap: "anywhere" }}>
        {checkCards(visibleBlocks(version, answers), answers).map(({ key: card, block: b, title, lines }) => (
          <div key={card}>
            <dt style={{ fontWeight: 600 }}>{say(title)}</dt>
            {lines.map(({ key, name, number }) => {
              const v = Object.hasOwn(answers, key) ? answers[key] : undefined;
              if (Array.isArray(v) && v.length && b.type === "choice")
                return v.map((id) => (
                  <dd key={id} style={{ margin: 0 }}>
                    {say(b.options.find((o) => o.id === id)?.label ?? { en: id })}
                  </dd>
                ));
              const row = name ? say(name) : number !== undefined ? words("rowNumber", { number }) : null;
              const written = typeof v === "string" && v !== "";
              return (
                <dd key={key} style={written ? TYPED : { margin: 0, color: "var(--ink-3)" }}>
                  {row ? <span style={{ display: "block", color: "var(--ink-3)" }}>{row}</span> : null}
                  {written ? v : t("answers.none")}
                </dd>
              );
            })}
          </div>
        ))}
      </dl>
    </>
  );
}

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
  // Who read whose attempt, never a word of it.
  if (!s.withheld && (s.body || s.linkUrl || s.evidence.length || (s.answers && s.readable)))
    await recordAuditDedup({
      action: "assignment.answers_read",
      entityType: "assignment_submission",
      entityId: s.id,
      metadata: { enrolmentId: s.enrolmentId },
      dedupKey: `answers:${s.id}`,
      // shortcut: a second opening within a minute is not a second row (a page drawn twice is one opening).
      ttlSeconds: 60,
    });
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
        {s.withheld ? (
          <Withheld />
        ) : s.version && s.answers ? (
          s.readable ? <SubmittedAnswers version={s.version} answers={s.answers} /> : null
        ) : s.body ? (
          <p style={{ margin: 0, fontSize: 13, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{s.body}</p>
        ) : (
          <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("submission.noAnswer")}</p>
        )}
        {!s.readable || s.privateParts ? (
          <p data-private style={{ margin: 0, fontSize: 13 }}>{(await getTranslations("workbookAdmin"))(s.readable ? "review.privateParts" : "review.allPrivate")}</p>
        ) : null}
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
