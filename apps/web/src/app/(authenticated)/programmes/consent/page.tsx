// /programmes/consent -- the participant's own digital consent form (MEL M2).
//
// Her own ascend_participants row, found by the signed-in login; nothing in the
// URL names a participant. The page shows, by where her consent stands:
//   none / rejected   the form (rejected: and why it was not accepted)
//   received/verified her submitted record, read-only, when it was a digital one;
//                     a paper form on file says so and asks for nothing more
// A participant with no open ASCEND enrolment cannot submit: the form says so.
// The form's words are the approved English and Hindi text, always both
// (lib shared/mel); the page's heading and back link speak her language.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { ASCEND_PROGRAMME_ID, programmeEnrolments } from "@gml/db/schema";
import { CONSENT_FORM_CONTENT as C } from "@gml/shared/mel/consent-form-content";
import { CONSENT_CHROME as K } from "@gml/shared/mel/consent-form-chrome";
import { auth } from "@/auth";
import { ConsentRecord } from "@/components/programmes/ConsentRecord";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { readDigitalConsent } from "@/lib/mel/consent";
import { myParticipant } from "@/lib/programmes/participant";
import { consentFor } from "@/lib/programmes/progress";
import { ConsentForm } from "./consent-form";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("mel"))("consent.metaTitle") };
}

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export default async function ConsentPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const me = await myParticipant(db, session.user.id);
  if (!me) notFound();
  const t = await getTranslations("mel");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];

  const [consent, [open]] = await Promise.all([
    consentFor(db, me.id, ASCEND_PROGRAMME_ID),
    db
      .select({ id: programmeEnrolments.id })
      .from(programmeEnrolments)
      .where(
        and(
          eq(programmeEnrolments.ascendParticipantId, me.id),
          eq(programmeEnrolments.programmeId, ASCEND_PROGRAMME_ID),
          inArray(programmeEnrolments.status, ["active", "paused"]),
        ),
      )
      .limit(1),
  ]);

  const note = (p: { en: string; hi: string }, tone?: "bad") => (
    <p style={{ margin: 0, fontSize: 13, color: tone === "bad" ? "var(--rust)" : undefined }}>
      <span lang="en">{p.en}</span>
      <span lang="hi" style={{ display: "block", color: "var(--ink-3)", fontSize: "0.92em" }}>
        {p.hi}
      </span>
    </p>
  );

  let body: React.ReactNode;
  if (consent.state === "received" || consent.state === "verified") {
    if (consent.source === "digital" && consent.consentId) {
      const read = await readDigitalConsent(db, { id: session.user.id, role: session.user.role }, consent.consentId);
      body =
        read.status === "ok" ? (
          <div style={{ display: "grid", gap: 12 }}>
            <div data-consent-status={consent.state}>{note(K.record.status[consent.state])}</div>
            <ConsentRecord record={read.record} intl={intl} />
          </div>
        ) : read.status === "unavailable" ? (
          note(K.unavailable, "bad")
        ) : (
          note(K.gone)
        );
    } else {
      body = note(K.paperOnFile);
    }
  } else if (!open) {
    body = note(K.submitErrors.not_enrolled, "bad");
  } else {
    body = (
      <div style={{ display: "grid", gap: 12 }}>
        {consent.state === "rejected" ? (
          <div data-consent-status="rejected" style={{ display: "grid", gap: 4 }}>
            {note(K.rejected, "bad")}
            {consent.reviewNote ? <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{consent.reviewNote}</p> : null}
          </div>
        ) : null}
        <ConsentForm
          signedOn={todayIst()}
          prefill={{
            "partA.fullName": me.fullName,
            "partA.designation": [me.designation, me.designationDetail].filter(Boolean).join(" · "),
            "partA.zone": me.zone ?? "",
            "partA.institution": (me.institutionKind === "school" ? me.school : me.institutionName) ?? "",
            "partA.mobile": me.phone ?? "",
            "partA.email": session.user.email ?? "",
          }}
        />
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <p style={{ fontSize: 12 }}>
          <Link href="/programmes">{t("consent.back")}</Link>
        </p>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>
          <span lang="en">{C.title.en}</span>
          <span lang="hi" style={{ display: "block", fontSize: "0.7em", color: "var(--ink-3)" }}>
            {C.title.hi}
          </span>
        </h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>
          {C.programmeTitle} · {C.organisation}
        </p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {body}
      </div>
    </div>
  );
}
