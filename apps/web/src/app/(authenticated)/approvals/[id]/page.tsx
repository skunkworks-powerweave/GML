// /approvals/[id] — one approval request: what was sent, by whom and with what
// note; every request ever made for the same item (its history, oldest
// first, with each decision and comment); and, while it is pending, the
// decision form.
//
// Visible on the same terms as the queue (./../data.ts openApproval): only to
// someone who may decide it. Anyone else -- a mentor opening an account
// request, a trainer opening another cohort's attempt, a malformed id -- gets
// the 404 page; whoever decides nothing at all, /forbidden.
//
// An account request has no page of its own, so its details are shown here:
// the name, address, phone, school and role asked for, the message, and a
// warning when the address already has a login (approving would be refused).
// An assignment attempt is shown here too (components/programmes/SubmissionDetail),
// because the trainer who reviews it cannot open its /admin page (spec 172, AP-E).

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { decisionsFor } from "@/lib/approvals";
import { uuidOrNotFound } from "@/lib/ids";
import { getDeviceType } from "@/lib/device";
import { submissionForReview } from "@/lib/programmes/submission";
import { MobileDetailFrame } from "@/components/shells";
import { SubmissionDetail } from "@/components/programmes/SubmissionDetail";
import { INTL_LOCALE, normalizeLocale } from "@/i18n/config";
import { STATUS_CHIP, openApproval, recordLink, requireDecider } from "../data";
import { DecisionForm } from "../decision-form";
import { dateTimeIst } from "@/lib/ist";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("approvals"))("detail.metaTitle") };
}

export default async function ApprovalRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requireDecider();
  const id = uuidOrNotFound((await params).id);
  const opened = await openApproval(db as never, actor, id);
  if (!opened) notFound();
  const { approval, grant, summary, history, account } = opened;
  const attempt = approval.itemType === "assignment_submission" ? await submissionForReview(db as never, approval.itemId) : null;

  const t = await getTranslations("approvals");
  const tRole = await getTranslations("role");
  const intl = INTL_LOCALE[normalizeLocale(await getLocale())];
  const when = (d: Date) =>
    dateTimeIst(d, intl);
  const kind = t(`kinds.${approval.itemType}`);
  const openHref = `/approvals/${approval.id}`;
  const recordHref = recordLink(actor, summary, openHref);
  const device = await getDeviceType();
  const current = history.find((h) => h.id === approval.id);
  /** A sender or a decider by her label; without one, a login with no name on file (a reviewer through a scope reads names only) or none at all. */
  const who = (label: string | null | undefined, userId: string | null) => label ?? (userId ? t("queue.unnamed") : t("queue.someone"));
  // An account request comes from the public form, with no sender; anything
  // else without one was sent by an account removed since.
  const sender = !approval.submittedByUserId && account ? t("detail.publicForm") : who(current?.submittedBy, approval.submittedByUserId);

  /**
   * A label and its value. The wrapper is display:contents, so the <dl>'s
   * grid (.gml-kv) lays them out: one column on a phone, label beside value
   * from 769px.
   */
  const field = (label: string, value: React.ReactNode) => (
    <div style={{ display: "contents" }}>
      <dt style={{ fontSize: 13.5, color: "var(--ink-3)" }}>{label}</dt>
      <dd style={{ margin: 0, fontSize: 14, fontWeight: 500, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{value}</dd>
    </div>
  );
  const section: React.CSSProperties = { padding: 16, display: "grid", gap: 12 };

  const body = (
    <main>
      <div className="page-header">
        {device === "mobile" ? null : (
          <Link href="/approvals" style={{ fontSize: 13 }}>
            {t("detail.back")}
          </Link>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginTop: 8 }}>
          <span className="chip" style={{ background: "#e8ecf4", color: "var(--navy)" }}>
            {kind}
          </span>
          <span className={STATUS_CHIP[approval.status] ?? "chip"} data-testid="approval-status">
            {t(`status.${approval.status}`)}
          </span>
        </div>
        <h1 className="serif" style={{ fontSize: 24, marginTop: 6, overflowWrap: "anywhere" }}>
          {summary?.title || t("queue.missingItem")}
        </h1>
        {summary?.subtitle ? (
          <p style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 4, overflowWrap: "anywhere" }}>{summary.subtitle}</p>
        ) : null}
      </div>

      <div className="page-body gml-ar" style={{ display: "grid", gap: 16, maxWidth: 1240 }}>
        <section className="card gml-ar-req" style={section} aria-labelledby="approval-request">
          <h2 id="approval-request" style={{ fontSize: 16, fontWeight: 600 }}>
            {t("detail.request")}
          </h2>
          <dl className="gml-kv" style={{ display: "grid", gap: "8px 16px", margin: 0 }}>
            {field(t("detail.sentBy"), sender)}
            {field(t("detail.sentOn"), when(approval.submittedAt))}
            {approval.note && !account ? field(t("queue.note"), approval.note) : null}
            {account ? (
              <>
                {field(t("detail.fullName"), account.fullName)}
                {field(t("detail.email"), account.email)}
                {field(t("detail.phone"), account.phone ?? t("detail.none"))}
                {field(t("detail.school"), account.school ?? t("detail.none"))}
                {field(t("detail.role"), tRole(account.role))}
                {field(t("detail.message"), account.message ?? t("detail.none"))}
              </>
            ) : null}
          </dl>
          {account && account.emailHasLogin && approval.status === "pending" ? (
            <p role="note" data-testid="email-has-login" style={{ fontSize: 13, color: "var(--rust)" }}>
              {t("detail.emailHasLogin")}
            </p>
          ) : null}
          {recordHref ? (
            <p style={{ fontSize: 13 }}>
              <Link href={recordHref}>{t("queue.openRecord")}</Link>
            </p>
          ) : null}
        </section>

        {attempt ? (
          <section className="gml-ar-att" aria-labelledby="approval-attempt" style={{ display: "grid", gap: 8 }} data-testid="approval-attempt">
            <h2 id="approval-attempt" style={{ fontSize: 16, fontWeight: 600 }}>
              {t("detail.attempt")}
            </h2>
            <SubmissionDetail submission={attempt} headingLevel={3} />
          </section>
        ) : null}

        <section className="card gml-ar-dec" style={section} aria-labelledby="approval-decision">
          <h2 id="approval-decision" style={{ fontSize: 16, fontWeight: 600 }}>
            {t("detail.decision")}
          </h2>
          {approval.status === "pending" && approval.submittedByUserId === actor.id ? (
            <p role="note" data-testid="own-request" style={{ fontSize: 13, color: "var(--rust)" }}>
              {t("actions.own_request")}
            </p>
          ) : approval.status === "pending" && attempt?.withheld ? (
            <p role="note" style={{ fontSize: 13 }}>
              {t("detail.withheld")}
            </p>
          ) : approval.status === "pending" ? (
            <DecisionForm key={approval.id} approvalId={approval.id} decisions={decisionsFor(approval.itemType, grant)} />
          ) : (
            <>
              <dl className="gml-kv" style={{ display: "grid", gap: "8px 16px", margin: 0 }}>
                {field(t("detail.decidedBy"), who(current?.decidedBy, approval.decidedByUserId))}
                {approval.decidedAt ? field(t("detail.decidedOn"), when(approval.decidedAt)) : null}
                {approval.comment
                  ? field(account && approval.status === "rejected" ? t("detail.reason") : t("queue.comment"), approval.comment)
                  : null}
              </dl>
              {account?.createdUserId && approval.status === "approved" ? (
                <p style={{ fontSize: 13 }}>{t("detail.loginCreated")}</p>
              ) : null}
            </>
          )}
        </section>

        <section className="gml-ar-hist" aria-labelledby="approval-history" style={{ display: "grid", gap: 8 }}>
          <h2 id="approval-history" style={{ fontSize: 16, fontWeight: 600 }}>
            {t("detail.history")}
          </h2>
          <p style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("detail.historyIntro")}</p>
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }} data-testid="approval-history">
            {history.map((h) => (
              <li key={h.id} className="card" style={{ padding: 12, display: "grid", gap: 6 }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                  <span className={STATUS_CHIP[h.status] ?? "chip"}>{t(`status.${h.status}`)}</span>
                  {h.id === approval.id ? null : (
                    <Link href={`/approvals/${h.id}`} style={{ fontSize: 12 }}>
                      {t("queue.open")}
                    </Link>
                  )}
                </div>
                <p style={{ fontSize: 12, color: "var(--ink-3)" }}>
                  {account && !h.submittedBy
                    ? t("queue.sentPublic", { date: when(h.submittedAt) })
                    : t("queue.sentBy", { name: who(h.submittedBy, h.submittedByUserId), date: when(h.submittedAt) })}
                </p>
                {h.note ? <p style={{ fontSize: 13, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{h.note}</p> : null}
                {h.decidedAt ? (
                  <p style={{ fontSize: 12, color: "var(--ink-3)" }}>
                    {t("queue.decidedBy", { name: who(h.decidedBy, h.decidedByUserId), date: when(h.decidedAt) })}
                  </p>
                ) : null}
                {h.comment ? (
                  <div style={{ fontSize: 13 }}>
                    <div className="label">{t("queue.comment")}</div>
                    <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: 2 }}>{h.comment}</p>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </main>
  );

  return device === "mobile" ? (
    <MobileDetailFrame title={kind} backHref="/approvals">
      {body}
    </MobileDetailFrame>
  ) : (
    body
  );
}
