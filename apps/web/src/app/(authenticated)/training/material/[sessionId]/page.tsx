// /training/material/[sessionId] — the learning material of an RTT session,
// for the trainer who teaches it (spec 172, RT-21; area 2 section 3.2).
//
// For a live trainer duty on THIS session only (requireCapability
// "material.read": an indigenous trainer's duty needs her certification live
// today; anyone else, another session, an unknown id: notFound). Admins use
// /rtt. Only an RTT session has material, and only while its subject is active
// (a retired subject is hidden from everyone but admins, as in rttScope).
//
// Read only, and the session's own subject alone: its modules (the session's
// module only, when it names one), their lessons and the subject's readings.
// No progress, quiz, SCORM, teach-back, upload, teachers' progress or
// attendance. /rtt and rttScope are unchanged: this is not teacher content in
// general. Readings are external links; PDFs stay behind /api/media/pdf.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { RTT_PROGRAMME_ID, rttLessons, rttModules, rttReadings, rttSessions, rttSubjects } from "@gml/db/schema";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireCapability } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("training"))("material.metaTitle") };
}

export default async function SessionMaterialPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const id = uuidOrNotFound((await params).sessionId);
  const { duty } = await requireCapability("material.read", id);
  if (duty.programmeId !== RTT_PROGRAMME_ID) notFound();
  const t = await getTranslations("training");
  // The module's objectives keep the label the RTT Modules table gives them.
  const tData = await getTranslations("adminData");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });

  const [s] = await db
    .select({
      title: rttSessions.title,
      scheduledAt: rttSessions.scheduledAt,
      moduleId: rttSessions.rttModuleId,
      subjectId: rttSubjects.id,
      subject: rttSubjects.name,
    })
    .from(rttSessions)
    .innerJoin(rttSubjects, and(eq(rttSubjects.id, rttSessions.rttSubjectId), eq(rttSubjects.active, true)))
    .where(eq(rttSessions.id, id))
    .limit(1);
  if (!s) notFound();

  const modules = await db
    .select({
      id: rttModules.id,
      title: rttModules.title,
      description: rttModules.description,
      learningObjectives: rttModules.learningObjectives,
    })
    .from(rttModules)
    .where(and(eq(rttModules.rttSubjectId, s.subjectId), s.moduleId ? eq(rttModules.id, s.moduleId) : undefined))
    .orderBy(asc(rttModules.sequence));
  const lessons = modules.length
    ? await db
        .select({ id: rttLessons.id, moduleId: rttLessons.rttModuleId, title: rttLessons.title, bodyMd: rttLessons.bodyMd })
        .from(rttLessons)
        .where(inArray(rttLessons.rttModuleId, modules.map((m) => m.id)))
        .orderBy(asc(rttLessons.sequence))
    : [];
  const readings = await db
    .select({ id: rttReadings.id, title: rttReadings.title, externalUrl: rttReadings.externalUrl })
    .from(rttReadings)
    .where(eq(rttReadings.rttSubjectId, s.subjectId))
    .orderBy(asc(rttReadings.sequence));

  return (
    <div>
      <div className="page-header">
        <Link href="/training" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>
          {t("material.back")}
        </Link>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26, marginTop: 4 }}>{s.title}</h1>
        <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 4, display: "flex", flexWrap: "wrap", gap: 6 }}>
          <span className="mono">{s.scheduledAt ? when(s.scheduledAt) : t("unscheduled")}</span>
          <span>· {s.subject}</span>
        </div>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 6 }}>{t("material.intro")}</p>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 16 }}>
        {modules.length === 0 && readings.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("material.empty")}</p>
        ) : null}
        {modules.length ? (
          <section data-tour="material-modules" style={{ display: "grid", gap: 6 }}>
            <h2 className="label">{t("material.modules")}</h2>
            <ol className="card" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {modules.map((m, i) => (
                <li key={m.id} data-module-id={m.id} style={{ padding: "12px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "grid", gap: 6, overflowWrap: "anywhere" }}>
                  <h3 style={{ fontWeight: 600, fontSize: 14, margin: 0 }}>{m.title}</h3>
                  {m.description ? <div style={{ fontSize: 12, color: "var(--ink-3)", whiteSpace: "pre-wrap" }}>{m.description}</div> : null}
                  {m.learningObjectives ? (
                    <div style={{ fontSize: 12 }}>
                      <div style={{ color: "var(--ink-3)" }}>{tData("entities.rtt-modules.fields.learningObjectives")}</div>
                      <div style={{ whiteSpace: "pre-wrap" }}>{m.learningObjectives}</div>
                    </div>
                  ) : null}
                  {lessons.some((l) => l.moduleId === m.id) ? (
                    <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 8 }}>
                      {lessons
                        .filter((l) => l.moduleId === m.id)
                        .map((l) => (
                          <li key={l.id} data-lesson-id={l.id} style={{ fontSize: 13 }}>
                            <div style={{ fontWeight: 500 }}>{l.title}</div>
                            {l.bodyMd ? (
                              // Plain text with the author's line breaks, as the subject page shows it: never markup.
                              <div style={{ fontSize: 12, color: "var(--ink-2)", marginTop: 4, whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{l.bodyMd}</div>
                            ) : null}
                          </li>
                        ))}
                    </ol>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>
        ) : null}
        {readings.length ? (
          <section data-tour="material-readings" style={{ display: "grid", gap: 6 }}>
            <h2 className="label">{t("material.readings")}</h2>
            <ul className="card" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {readings.map((r, i) => (
                <li key={r.id} data-reading-id={r.id} style={{ padding: "10px 14px", borderTop: i ? "1px solid var(--line)" : "none", display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, overflowWrap: "anywhere" }}>
                  <span style={{ fontSize: 13, fontWeight: 500, minWidth: 0 }}>{r.title}</span>
                  {r.externalUrl ? (
                    <a href={r.externalUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
                      {t("material.externalLink")}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
