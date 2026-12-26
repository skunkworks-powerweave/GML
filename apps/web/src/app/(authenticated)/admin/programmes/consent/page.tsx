// /admin/programmes/consent — the consent forms ASCEND participants handed in
// (spec 172, AS-05). Received forms wait for review at the top; the reviewed
// ones follow. Each form opens through /api/documents/[id], which audits the
// view. Verify, reject (with a reason) and record a withdrawal are for
// programme admins; erasing a form is a super admin's, after confirming. A
// form whose original was deleted after retention (./retention, AP-G) keeps
// its row and status, and says when instead of offering to open it -- or, if
// nobody had reviewed it, to verify or reject it.

import type { Metadata } from "next";
import Link from "next/link";
import { asc, desc, eq, notInArray, sql } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ascendParticipants, consentDocuments, programmes, users } from "@gml/db/schema";
import { SubmitButton } from "@/components/SubmitButton";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { consentAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("consent.metaTitle") };
}

const DONE = new Set(["verified", "rejected", "withdrawn", "erased"]);
const ERRORS = new Set(["invalid", "confirm", "not_found", "forbidden", "state", "note_required", "own_request"]);
/** shortcut: the reviewed list shows the latest 200; add paging when a cohort grows past that. */
const REVIEWED_LIMIT = 200;

export default async function ConsentQueuePage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireRole(["programme_admin", "super_admin"]);
  const isSuper = session.user.role === "super_admin";
  const sp = await searchParams;
  const t = await getTranslations("admin");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  const day = (d: Date) => d.toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });

  const base = () =>
    db
      .select({
        id: consentDocuments.id,
        fileId: consentDocuments.fileId,
        source: consentDocuments.source,
        status: consentDocuments.status,
        createdAt: consentDocuments.createdAt,
        reviewNote: consentDocuments.reviewNote,
        originalDeletedAt: consentDocuments.originalDeletedAt,
        participant: ascendParticipants.fullName,
        programme: programmes.name,
        uploadedBy: sql<string | null>`coalesce(${users.name}, ${users.email})`,
      })
      .from(consentDocuments)
      .innerJoin(ascendParticipants, eq(ascendParticipants.id, consentDocuments.participantId))
      .leftJoin(programmes, eq(programmes.id, consentDocuments.programmeId))
      .leftJoin(users, eq(users.id, consentDocuments.uploadedByUserId));
  const [waiting, reviewed] = await Promise.all([
    base().where(eq(consentDocuments.status, "received")).orderBy(asc(consentDocuments.createdAt)),
    base().where(notInArray(consentDocuments.status, ["received"])).orderBy(desc(consentDocuments.updatedAt)).limit(REVIEWED_LIMIT),
  ]);
  const done = sp.done && DONE.has(sp.done) ? sp.done : null;
  const error = sp.error && ERRORS.has(sp.error) ? sp.error : null;

  const row = (c: (typeof waiting)[number]) => (
    <li key={c.id} data-consent-id={c.id} style={{ padding: "10px 14px", borderTop: "1px solid var(--line)", display: "grid", gap: 6 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
        <span style={{ fontWeight: 500, fontSize: 13 }}>{c.participant}</span>
        <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{c.programme ?? t("consent.general")}</span>
        <span className="chip">{t(`consent.status.${c.status}`)}</span>
        {c.originalDeletedAt ? <span className="chip">{t("consent.originalDeleted", { date: day(c.originalDeletedAt) })}</span> : null}
      </div>
      <div style={{ fontSize: 11, color: "var(--ink-3)" }}>
        {t("consent.handedIn", { when: when(c.createdAt), by: c.uploadedBy ?? t("consent.someone") })}
        {c.reviewNote ? ` · ${c.reviewNote}` : null}
      </div>
      <div data-tour="consent-actions" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {/* A digital consent has no file (/api/documents/null): it is read on its own page. */}
        {c.source === "digital" && c.status !== "erased" ? (
          <a href={`/admin/programmes/consent/${c.id}`} className="btn btn-sm" data-digital>
            {t("consent.open")}
          </a>
        ) : c.fileId && c.status !== "erased" && !c.originalDeletedAt ? (
          <a href={`/api/documents/${c.fileId}`} target="_blank" rel="noopener" className="btn btn-sm">
            {t("consent.open")}
          </a>
        ) : null}
        {c.status === "received" && !c.originalDeletedAt ? (
          <>
            <form action={consentAction}>
              <input type="hidden" name="consentId" value={c.id} />
              <SubmitButton action="consentVerify" who={c.participant} name="change" value="verified" className="btn btn-sm btn-primary">{t("consent.verify")}</SubmitButton>
            </form>
            <form action={consentAction} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input type="hidden" name="consentId" value={c.id} />
              <input name="note" required maxLength={240} aria-label={t("consent.reason")} placeholder={t("consent.reason")} style={{ fontSize: 12, padding: "4px 8px" }} />
              <SubmitButton action="consentReject" who={c.participant} name="change" value="rejected" className="btn btn-sm">{t("consent.reject")}</SubmitButton>
            </form>
          </>
        ) : null}
        {c.status === "received" || c.status === "verified" ? (
          <form action={consentAction}>
            <input type="hidden" name="consentId" value={c.id} />
            <SubmitButton action="consentWithdraw" who={c.participant} name="change" value="withdrawn" className="btn btn-sm btn-ghost">{t("consent.withdraw")}</SubmitButton>
          </form>
        ) : null}
        {isSuper && c.status !== "erased" ? (
          <form data-tour="consent-erase" action={consentAction} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="hidden" name="consentId" value={c.id} />
            <label style={{ fontSize: 11, display: "inline-flex", gap: 4, alignItems: "center" }}>
              <input type="checkbox" name="confirm" value="yes" required />
              {t("consent.eraseConfirm")}
            </label>
            <SubmitButton action="consentErase" who={c.participant} name="change" value="erased" className="btn btn-sm btn-ghost">{t("consent.erase")}</SubmitButton>
          </form>
        ) : null}
      </div>
    </li>
  );

  return (
    <div>
      <div className="page-header">
        <Link href="/admin" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("consent.back")}</Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("consent.title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("consent.intro")}</p>
        <Link data-tour="consent-retention-link" href="/admin/programmes/consent/retention" className="btn btn-sm" style={{ marginTop: 8 }}>{t("consent.retention.link")}</Link>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {done ? <p role="status" style={{ margin: 0, fontSize: 12, color: "var(--lichen)" }}>{t(`consent.done.${done}`)}</p> : null}
        {error ? <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--rust)" }}>{t(`consent.error.${error}`)}</p> : null}
        <section data-tour="consent-waiting" className="card card-hi">
          <h2 style={{ fontWeight: 600, fontSize: 13, margin: 0, padding: "12px 14px" }}>{t("consent.waiting", { count: waiting.length })}</h2>
          {waiting.length ? <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{waiting.map(row)}</ul> : <p style={{ padding: "0 14px 12px", fontSize: 12, color: "var(--ink-3)" }}>{t("consent.none")}</p>}
        </section>
        {reviewed.length ? (
          <section className="card">
            <h2 style={{ fontWeight: 600, fontSize: 13, margin: 0, padding: "12px 14px" }}>{t("consent.reviewed")}</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{reviewed.map(row)}</ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
