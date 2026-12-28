// /training/observe/[sessionId] — a training observer's feedback on the
// trainers and assistants of one session (spec 172, RT-20; TA-05/TA-06).
//
// For the observer staffed on the session only (requireCapability; anyone
// else: notFound). One form per trainer or assistant on the session: delivery,
// pedagogy, content, engagement, recommendations and an overall comment. A
// draft can be saved and reopened; once submitted it is shown read-only.
// Who else reads these is BQ-19's to decide: not the observed trainer, yet.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { rttSessions, sessionStaff, trainingObservations, users } from "@gml/db/schema";
import { SubmitButton } from "@/components/SubmitButton";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireCapability } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { loginLabel } from "@/lib/programmes/visibility";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { saveObservationAction } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("training"))("observe.metaTitle") };
}

const FIELDS = [
  "deliveryFeedback",
  "pedagogyFeedback",
  "contentFeedback",
  "engagementFeedback",
  "recommendations",
  "overallComment",
] as const;
const ERRORS = new Set(["invalid", "submitted", "empty"]);

export default async function ObserveTrainingPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string }>;
  searchParams: Promise<{ saved?: string; submitted?: string; error?: string }>;
}) {
  const id = uuidOrNotFound((await params).sessionId);
  const { session, duty } = await requireCapability("observation.write", id);
  const sp = await searchParams;
  const t = await getTranslations("training");
  const tRtt = await getTranslations("rtt");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });

  const [s] = await db
    .select({ title: rttSessions.title, scheduledAt: rttSessions.scheduledAt })
    .from(rttSessions)
    .where(eq(rttSessions.id, id))
    .limit(1);
  if (!s) notFound();
  const observed = await db
    .select({
      id: sessionStaff.id,
      duty: sessionStaff.responsibility,
      name: loginLabel(duty.duty),
    })
    .from(sessionStaff)
    .innerJoin(users, eq(users.id, sessionStaff.userId))
    .where(
      and(
        eq(sessionStaff.rttSessionId, id),
        isNull(sessionStaff.removedAt),
        inArray(sessionStaff.responsibility, ["trainer", "assistant_trainer"]),
        ne(sessionStaff.userId, session.user.id),
      ),
    )
    .orderBy(asc(users.name));
  const mine = await db
    .select()
    .from(trainingObservations)
    .where(eq(trainingObservations.observerSessionStaffId, duty.id));
  const byObserved = new Map(mine.map((o) => [o.observedSessionStaffId, o]));
  const error = sp.error && ERRORS.has(sp.error) ? sp.error : null;
  const notice = sp.submitted ? t("observe.submittedNotice") : sp.saved ? t("observe.saved") : null;

  return (
    <div>
      <div className="page-header">
        <Link href="/training" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>
          {t("observe.back")}
        </Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{s.title}</h1>
        <div className="mono" style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 4 }}>
          {s.scheduledAt ? when(s.scheduledAt) : t("unscheduled")}
        </div>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 6 }}>{t("observe.intro")}</p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        {notice ? (
          <p role="status" style={{ margin: 0, padding: "8px 12px", background: "var(--lichen-soft)", color: "var(--lichen)", borderRadius: "var(--r-2)", fontSize: 12 }}>
            {notice}
          </p>
        ) : null}
        {error ? (
          <p role="alert" style={{ margin: 0, padding: "8px 12px", background: "var(--rust-soft)", color: "var(--rust)", borderRadius: "var(--r-2)", fontSize: 12 }}>
            {t(`observe.error.${error}`)}
          </p>
        ) : null}
        {observed.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("observe.nobody")}</p> : null}
        {observed.map((o) => {
          const obs = byObserved.get(o.id);
          const done = obs?.status === "submitted";
          return (
            <section key={o.id} className="card card-hi" data-observed-id={o.id} style={{ padding: "12px 14px", display: "grid", gap: 10 }}>
              <h2 style={{ fontWeight: 600, fontSize: 14, margin: 0 }}>
                {o.name ?? tRtt("marking.someone")} <span className="chip">{t(`duty.${o.duty}`)}</span>
              </h2>
              {done ? (
                <>
                  <div style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("observe.submittedOn", { when: when(obs.submittedAt!) })}</div>
                  <dl style={{ margin: 0, display: "grid", gap: 8 }}>
                    {FIELDS.filter((f) => obs[f]).map((f) => (
                      <div key={f}>
                        <dt style={{ fontSize: 11, color: "var(--ink-3)" }}>{t(`observe.fields.${f}`)}</dt>
                        <dd style={{ margin: 0, fontSize: 13, whiteSpace: "pre-wrap" }}>{obs[f]}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              ) : (
                <form action={saveObservationAction} style={{ display: "grid", gap: 10 }}>
                  <input type="hidden" name="sessionId" value={id} />
                  <input type="hidden" name="observedId" value={o.id} />
                  {FIELDS.map((f) => (
                    <label key={f} style={{ display: "grid", gap: 4, fontSize: 12 }}>
                      {t(`observe.fields.${f}`)}
                      <textarea name={f} rows={3} maxLength={4000} defaultValue={obs?.[f] ?? ""} />
                    </label>
                  ))}
                  <div data-tour="observe-actions" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <SubmitButton name="intent" value="save" className="btn">
                      {t("observe.save")}
                    </SubmitButton>
                    <SubmitButton action="trainingObservation" name="intent" value="submit" className="btn btn-primary">
                      {t("observe.submit")}
                    </SubmitButton>
                    <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{t("observe.submitHint")}</span>
                  </div>
                </form>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
