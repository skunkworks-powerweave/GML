// /admin/programmes/submissions/[id] — one assignment attempt, as its reviewer
// reads it (spec 172, AS-12): the task, who, the answer, the link, the files
// (served and audited by /api/documents), and the earlier attempts with their
// feedback. The decision itself is taken on /approvals/[id], linked from here
// while the attempt waits. Programme admins and super admins only.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, sql } from "drizzle-orm";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { approvals, ascendParticipants, assignmentSubmissionFiles, assignmentSubmissions, assignments, files, programmeEnrolments, teachers } from "@gml/db/schema";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { requireRole } from "@/lib/guards";
import { uuidOrNotFound } from "@/lib/ids";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("admin"))("submission.metaTitle") };
}

export default async function SubmissionPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole(["programme_admin", "super_admin"]);
  const id = uuidOrNotFound((await params).id);
  const t = await getTranslations("admin");
  const intl = INTL_LOCALE[(await getLocale()) as Locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });

  const [s] = await db
    .select({
      id: assignmentSubmissions.id,
      assignmentId: assignmentSubmissions.assignmentId,
      enrolmentId: assignmentSubmissions.enrolmentId,
      attempt: assignmentSubmissions.attempt,
      status: assignmentSubmissions.status,
      body: assignmentSubmissions.body,
      linkUrl: assignmentSubmissions.linkUrl,
      submittedAt: assignmentSubmissions.submittedAt,
      title: assignments.title,
      instructions: assignments.instructions,
      who: sql<string | null>`coalesce(${ascendParticipants.fullName}, ${teachers.fullName})`,
    })
    .from(assignmentSubmissions)
    .innerJoin(assignments, eq(assignments.id, assignmentSubmissions.assignmentId))
    .innerJoin(programmeEnrolments, eq(programmeEnrolments.id, assignmentSubmissions.enrolmentId))
    .leftJoin(ascendParticipants, eq(ascendParticipants.id, programmeEnrolments.ascendParticipantId))
    .leftJoin(teachers, eq(teachers.id, programmeEnrolments.teacherId))
    .where(eq(assignmentSubmissions.id, id))
    .limit(1);
  if (!s) notFound();
  const [evidence, earlier, [pending]] = await Promise.all([
    db
      .select({ id: files.id, name: files.originalFilename, type: files.mimeType })
      .from(assignmentSubmissionFiles)
      .innerJoin(files, eq(files.id, assignmentSubmissionFiles.fileId))
      .where(eq(assignmentSubmissionFiles.submissionId, id))
      .orderBy(asc(assignmentSubmissionFiles.createdAt)),
    db
      .select({ id: assignmentSubmissions.id, attempt: assignmentSubmissions.attempt, status: assignmentSubmissions.status, feedback: assignmentSubmissions.feedback })
      .from(assignmentSubmissions)
      .where(and(eq(assignmentSubmissions.assignmentId, s.assignmentId), eq(assignmentSubmissions.enrolmentId, s.enrolmentId), sql`${assignmentSubmissions.attempt} < ${s.attempt}`))
      .orderBy(asc(assignmentSubmissions.attempt)),
    db
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.itemType, "assignment_submission"), eq(approvals.itemId, id), eq(approvals.status, "pending")))
      .limit(1),
  ]);

  return (
    <div>
      <div className="page-header">
        <Link href="/approvals" className="btn btn-sm btn-ghost" style={{ marginBottom: 6 }}>{t("submission.back")}</Link>
        <div style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--ink-3)" }}>{s.who}</div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 24, marginTop: 4 }}>{s.title}</h1>
        <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 4, display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span>{t("submission.attempt", { n: s.attempt })}</span>
          <span className="chip">{t(`submission.status.${s.status}`)}</span>
          {s.submittedAt ? <span className="mono">{when(s.submittedAt)}</span> : null}
        </div>
      </div>
      <div className="page-body" style={{ display: "grid", gap: 14 }}>
        {pending ? (
          <p style={{ margin: 0 }}>
            <Link href={`/approvals/${pending.id}`} className="btn btn-primary btn-sm">{t("submission.decide")}</Link>
          </p>
        ) : null}
        {s.instructions ? (
          <section className="card" style={{ padding: "12px 14px" }}>
            <h2 className="label">{t("submission.instructions")}</h2>
            <p style={{ margin: 0, fontSize: 13, whiteSpace: "pre-wrap" }}>{s.instructions}</p>
          </section>
        ) : null}
        <section className="card card-hi" style={{ padding: "12px 14px", display: "grid", gap: 8 }}>
          <h2 className="label">{t("submission.answer")}</h2>
          {s.body ? <p style={{ margin: 0, fontSize: 13, whiteSpace: "pre-wrap" }}>{s.body}</p> : <p style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("submission.noAnswer")}</p>}
          {s.linkUrl ? (
            <p style={{ margin: 0, fontSize: 12, overflowWrap: "anywhere" }}>
              {t("submission.link")}{" "}
              <a href={s.linkUrl} target="_blank" rel="noopener noreferrer nofollow">{s.linkUrl}</a>
            </p>
          ) : null}
          {evidence.length ? (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
              {evidence.map((e) => (
                <li key={e.id}>
                  <a href={`/api/documents/${e.id}`} target="_blank" rel="noopener">{e.name ?? t("submission.file")}</a>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
        {earlier.length ? (
          <section className="card" style={{ padding: "12px 14px" }}>
            <h2 className="label">{t("submission.earlier")}</h2>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, display: "grid", gap: 4 }}>
              {earlier.map((e) => (
                <li key={e.id}>
                  <Link href={`/admin/programmes/submissions/${e.id}`}>{t("submission.attempt", { n: e.attempt })}</Link>{" "}
                  · {t(`submission.status.${e.status}`)}
                  {e.feedback ? ` · ${e.feedback}` : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
