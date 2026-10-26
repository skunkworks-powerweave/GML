// /training — the staff workspace (spec 172, RT-18).
//
// The sessions this login is staffed on, from its live duties
// (lib/training/access.ts, read on this request), each with what the duty lets
// it do: a trainer or an assistant views its attendance (GML administrators
// record it, AP-D), a training observer observes. Nothing
// else is listed -- no other session, no roster of other people. A login with
// no live duty sees an empty state.

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { asc, eq, inArray } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { cohorts, programmes, rttSessions } from "@gml/db/schema";
import { auth } from "@/auth";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { actorTrainingContext } from "@/lib/guards";
import { DUTY_CAPABILITIES } from "@/lib/training/access";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("training"))("metaTitle") };
}

export default async function TrainingPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const t = await getTranslations("training");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const { duties } = await actorTrainingContext(session.user.id);

  const sessions = duties.length
    ? await db
        .select({
          id: rttSessions.id,
          title: rttSessions.title,
          scheduledAt: rttSessions.scheduledAt,
          status: rttSessions.status,
          programme: programmes.name,
          cohort: cohorts.label,
        })
        .from(rttSessions)
        .innerJoin(programmes, eq(programmes.id, rttSessions.programmeId))
        .leftJoin(cohorts, eq(cohorts.id, rttSessions.cohortId))
        .where(inArray(rttSessions.id, duties.map((d) => d.sessionId)))
        .orderBy(asc(rttSessions.scheduledAt), asc(rttSessions.title))
    : [];
  const dutyOf = new Map(duties.map((d) => [d.sessionId, d.duty]));
  const now = new Date();
  const upcoming = sessions.filter((s) => !s.scheduledAt || s.scheduledAt >= now);
  const earlier = sessions.filter((s) => s.scheduledAt && s.scheduledAt < now).reverse();
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });

  const list = (rows: typeof sessions) => (
    <ul className="card" style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {rows.map((s, i) => {
        const duty = dutyOf.get(s.id)!;
        const can = DUTY_CAPABILITIES[duty];
        const live = s.status !== "cancelled";
        return (
          <li key={s.id} data-session-id={s.id} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "grid", gap: 4 }}>
            <div style={{ fontWeight: 500, fontSize: 13 }}>{s.title}</div>
            <div style={{ fontSize: 11, color: "var(--ink-3)", display: "flex", flexWrap: "wrap", gap: 6 }}>
              <span className="mono">{s.scheduledAt ? when(s.scheduledAt) : t("unscheduled")}</span>
              <span>· {s.cohort ? `${s.programme} · ${s.cohort}` : s.programme}</span>
              <span className="chip">{t(`duty.${duty}`)}</span>
              {live ? null : <span className="chip">{t("cancelled")}</span>}
            </div>
            {can.includes("attendance.view") ? (
              <div>
                <Link href={`/attendance/${s.id}`} className="btn btn-sm">{t("viewAttendance")}</Link>
              </div>
            ) : null}
            {can.includes("observation.write") ? (
              <div>
                <Link href={`/training/observe/${s.id}`} className="btn btn-sm">{t("observeLink")}</Link>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div>
      <div className="page-header">
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("intro")}</p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {sessions.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("empty")}</p> : null}
        {upcoming.length ? (
          <section style={{ display: "grid", gap: 6 }}>
            <h2 className="label">{t("upcoming")}</h2>
            {list(upcoming)}
          </section>
        ) : null}
        {earlier.length ? (
          <section style={{ display: "grid", gap: 6 }}>
            <h2 className="label">{t("earlier")}</h2>
            {list(earlier)}
          </section>
        ) : null}
      </div>
    </div>
  );
}
