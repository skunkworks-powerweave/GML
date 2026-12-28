// /programmes/survey/[kind] -- the participant's own baseline or endline
// questionnaire (MEL M3). The same instrument is used for both kinds.
//
// Her own ascend_participants row, found by the signed-in login; nothing in the
// URL names a participant, an enrolment or a response (only the kind, checked).
// What it shows is lib/mel/survey.ts's surveyView -- the same availability the
// save and submit actions enforce -- so a link followed by hand shows no more
// than the dashboard does:
//   open       the form (her draft, if any, is filled in)
//   submitted  a confirmation and her own answers, read-only
//   blocked    why: not enrolled, not opened yet, closed, or consent first
// The endline never shows baseline answers (it reads only its own response).
// The approved questionnaire is English; the words around it are in her language.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { QUESTIONNAIRE_CONTENT as Q } from "@gml/shared/mel/questionnaire-content";
import { SCALE, SECTIONS, isSurveyKind } from "@gml/shared/mel/questionnaire";
import { auth } from "@/auth";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { surveyView } from "@/lib/mel/survey";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { SurveyForm } from "./survey-form";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ kind: string }> }): Promise<Metadata> {
  const { kind } = await params;
  const t = await getTranslations("mel");
  return { title: isSurveyKind(kind) ? t(`survey.title.${kind}`) : t("consent.metaTitle") };
}

export default async function SurveyPage({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isSurveyKind(kind)) notFound();
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const view = await surveyView(db, session.user.id, kind);
  if (view.state === "no_profile") notFound();
  const t = await getTranslations("mel");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });

  let body: React.ReactNode;
  if (view.state === "submitted") {
    const a = view.response.answers;
    body = (
      <div style={{ display: "grid", gap: 14 }}>
        <section className="card" data-survey-state="submitted" style={{ padding: 14, display: "grid", gap: 4 }}>
          <h2 style={{ fontWeight: 600, fontSize: 15 }}>{t("survey.submitted.title")}</h2>
          <p style={{ margin: 0, fontSize: 13 }}>{t("survey.submitted.body", { when: when(view.response.submittedAt ?? view.response.updatedAt) })}</p>
        </section>
        <section className="card" style={{ padding: 14, display: "grid", gap: 10 }}>
          <h2 style={{ fontWeight: 600, fontSize: 14 }}>{t("survey.submitted.yourAnswers")}</h2>
          {SECTIONS.map((s) => (
            <div key={s.id} style={{ display: "grid", gap: 2 }}>
              <h3 style={{ fontSize: 13, fontWeight: 600 }}>
                {s.id}. {s.title}
              </h3>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, fontSize: 13 }}>
                {s.questions.map((q) => (
                  <li key={q.id} data-answer={q.id} data-value={a[q.id] ?? ""}>
                    {q.number}. {q.title}: <strong>{a[q.id]}</strong> · {SCALE.find((x) => x.value === a[q.id])?.label}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      </div>
    );
  } else if (view.state === "blocked") {
    body = (
      <section className="card" data-survey-state={view.reason} style={{ padding: 14, display: "grid", gap: 8 }}>
        <p style={{ margin: 0, fontSize: 13 }}>
          {view.reason === "consent_needed"
            ? t(view.requires === "verified" && view.consent === "received" ? "survey.blocked.consent_verified" : "survey.blocked.consent_needed")
            : t(`survey.blocked.${view.reason}`)}
        </p>
        {view.reason === "not_yet_available" && view.window?.opensAt ? <p style={{ margin: 0, fontSize: 13 }}>{t("survey.blocked.opensOn", { when: when(view.window.opensAt) })}</p> : null}
        {view.reason === "consent_needed" && view.consent !== "received" ? (
          <p style={{ margin: 0 }}>
            <a href="/programmes/consent" className="btn btn-sm">
              {t("survey.blocked.consentLink")}
            </a>
          </p>
        ) : null}
      </section>
    );
  } else {
    body = (
      <div style={{ display: "grid", gap: 14 }}>
        <section className="card" style={{ padding: 14, display: "grid", gap: 6 }} data-tour="survey-instructions">
          <h2 style={{ fontWeight: 600, fontSize: 13 }}>{Q.instructionsHeading}</h2>
          {Q.instructions.map((p, i) => (
            <p key={i} style={{ margin: 0, fontSize: 13 }}>
              {p}
            </p>
          ))}
          {view.window.closesAt ? <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("survey.openUntil", { when: when(view.window.closesAt) })}</p> : null}
        </section>
        <SurveyForm kind={kind} initial={view.response?.answers ?? {}} />
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <p style={{ fontSize: 12 }}>
          <Link href="/programmes">{t("consent.back")}</Link>
        </p>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t(`survey.title.${kind}`)}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{Q.subtitle}</p>
      </div>
      <div className="page-body">{body}</div>
    </div>
  );
}
