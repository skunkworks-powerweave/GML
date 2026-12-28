// /admin/curriculum -- the whole curriculum on one page: phase, term, subject,
// module, lesson, with for each lesson and reading how many teachers have
// marked it done, and a link from every row to the existing grid form that
// edits it. Read only: it changes nothing, and the grid's own guards still
// decide what an edit or a delete may do (a lesson with progress is never
// deleted: admin/entities/rtt-progress-guard.ts). Programme admins and super
// admins only. The module completion report is one click away.

import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { requireRole } from "@/lib/guards";
import { curriculumTree } from "@/lib/curriculum/tree";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("curriculum.title") };
}

const edit = (entity: string, id: string) => `/admin/data/${entity}?edit=${encodeURIComponent(id)}`;

export default async function CurriculumPage() {
  await requireRole(["programme_admin", "super_admin"]);
  const t = await getTranslations("admin");
  const tree = await curriculumTree(db);

  return (
    <div>
      <div className="page-header">
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 26 }}>{t("curriculum.title")}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>{t("curriculum.intro")}</p>
        <div data-tour="curriculum-links" style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <Link href="/admin/curriculum/completion" className="btn btn-sm">
            {t("curriculum.completionLink")}
          </Link>
          <Link href="/admin/data/rtt-subjects" className="btn btn-sm btn-ghost">
            {t("curriculum.addSubject")}
          </Link>
        </div>
      </div>
      <div data-tour="curriculum-tree" className="page-body" style={{ display: "grid", gap: 16 }} data-curriculum>
        {tree.length === 0 ? <p style={{ color: "var(--ink-3)" }}>{t("curriculum.empty")}</p> : null}
        {tree.map((phase) => (
          <section key={phase.id} className="card" data-phase={phase.id} style={{ padding: 16 }}>
            <h2 style={{ fontFamily: "var(--serif)", fontSize: 20, color: "var(--navy)" }}>{phase.label}</h2>
            {phase.terms.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("curriculum.noTerms")}</p> : null}
            {phase.terms.map((term) => (
              <div key={term.id} style={{ marginTop: 12 }} data-term={term.id}>
                <h3 style={{ fontSize: 15, fontWeight: 600 }}>{term.name}</h3>
                {term.subjects.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("curriculum.noSubjects")}</p> : null}
                {term.subjects.map((subject) => (
                  <details data-tour="curriculum-subject" key={subject.id} data-subject={subject.id} style={{ marginTop: 8, borderTop: "1px solid var(--paper-2)", paddingTop: 8 }}>
                    <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 500 }}>
                      {subject.name}
                      {!subject.active ? <span className="chip" style={{ marginLeft: 8 }}>{t("curriculum.inactive")}</span> : null}
                      <span style={{ marginLeft: 8, fontSize: 12, color: "var(--ink-3)" }}>
                        {t("curriculum.counts", {
                          modules: subject.modules.length,
                          lessons: subject.modules.reduce((n, m) => n + m.lessons.length, 0),
                          readings: subject.readings.length,
                          sessions: subject.sessions,
                        })}
                      </span>
                    </summary>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
                      <Link href={edit("rtt-subjects", subject.id)} className="btn btn-sm btn-ghost">{t("curriculum.editSubject")}</Link>
                      <Link href="/admin/data/rtt-modules" className="btn btn-sm btn-ghost">{t("curriculum.addModule")}</Link>
                      <Link href="/admin/data/rtt-lessons" className="btn btn-sm btn-ghost">{t("curriculum.addLesson")}</Link>
                      <Link href="/admin/data/rtt-readings" className="btn btn-sm btn-ghost">{t("curriculum.addReading")}</Link>
                      <Link href={`/rtt/subject/${subject.id}`} className="btn btn-sm btn-ghost">{t("curriculum.viewSubject")}</Link>
                    </div>
                    {subject.modules.length === 0 ? <p style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("curriculum.noModules")}</p> : null}
                    <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 8 }}>
                      {subject.modules.map((m) => (
                        <li key={m.id} data-module={m.id}>
                          <span style={{ fontWeight: 500 }}>{m.title}</span>{" "}
                          <Link href={edit("rtt-modules", m.id)} style={{ fontSize: 12, color: "var(--teal-deep)" }}>{t("curriculum.edit")}</Link>
                          {m.lessons.length === 0 ? (
                            <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("curriculum.noLessons")}</div>
                          ) : (
                            <ol style={{ margin: "4px 0 0", paddingLeft: 18, display: "grid", gap: 2 }}>
                              {m.lessons.map((l) => (
                                <li key={l.id} data-lesson={l.id} style={{ fontSize: 13 }}>
                                  {l.title}{" "}
                                  <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("curriculum.markedDone", { count: l.done })}</span>{" "}
                                  <Link href={edit("rtt-lessons", l.id)} style={{ fontSize: 12, color: "var(--teal-deep)" }}>{t("curriculum.edit")}</Link>{" "}
                                  <Link href={`/rtt/subject/${subject.id}/lesson/${l.id}`} style={{ fontSize: 12, color: "var(--teal-deep)" }}>{t("curriculum.preview")}</Link>
                                </li>
                              ))}
                            </ol>
                          )}
                        </li>
                      ))}
                    </ol>
                    {subject.readings.length > 0 ? (
                      <div style={{ marginTop: 8 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-2)" }}>{t("curriculum.readings")}</div>
                        <ul style={{ margin: "2px 0 0", paddingLeft: 18 }}>
                          {subject.readings.map((r) => (
                            <li key={r.id} data-reading={r.id} style={{ fontSize: 13 }}>
                              {r.title}{" "}
                              <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{t("curriculum.markedDone", { count: r.done })}</span>{" "}
                              <Link href={edit("rtt-readings", r.id)} style={{ fontSize: 12, color: "var(--teal-deep)" }}>{t("curriculum.edit")}</Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </details>
                ))}
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
