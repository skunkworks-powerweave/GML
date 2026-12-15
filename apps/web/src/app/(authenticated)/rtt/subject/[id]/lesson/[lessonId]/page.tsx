// /rtt/subject/[id]/lesson/[lessonId] — one lesson, with Previous / Next and the
// subject's outline.
//
// WHO SEES IT. The subject is loaded through the same rttScope predicate as the
// subject page (lib/rtt/scope.ts), so a subject the viewer is not shown is a
// 404 here too; and the lesson must belong to THAT subject, so a lesson id
// pasted under another subject's URL is a 404, not a way round the scope. A
// teacher marks it done with the existing markProgressAction (which re-checks
// the scope itself); staff read the lesson and have no tick.
//
// THE LESSON'S VIDEO (rtt_lessons.video_id) is shown here, through the scope check above, in the
// existing HLS player: the player asks /api/media/playlist/[id], which checks again, for every
// request, that a lesson the viewer is shown carries this generic video (lib/rtt/lesson-video.ts).
// Nothing is signed or minted on this page except the poster frame, after the check.
//
// Test: tests/behaviour/rtt-lesson-page.test.ts, rtt-lesson-video.test.ts.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { rttSubjects, videoSubmissions } from "@gml/db/schema";
import { auth } from "@/auth";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { HlsPlayer } from "@/components/video/HlsPlayer";
import { RefreshWhileProcessing } from "@/components/video/RefreshWhileProcessing";
import { uuidOrNotFound } from "@/lib/ids";
import { lessonNeighbours, moduleCounts, subjectLessons } from "@/lib/learning/progress";
import { doneItems } from "@/lib/rtt/progress";
import { rttScope } from "@/lib/rtt/scope";
import { isVideoProcessing } from "@/lib/video/labels";
import { signPosterUrls } from "@/lib/video/storage";
import { markProgressAction } from "../../actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("rtt");
  return { title: t("subject.lessonMetaTitle") };
}

export default async function RttLessonPage({ params }: { params: Promise<{ id: string; lessonId: string }> }) {
  const p = await params;
  const subjectId = uuidOrNotFound(p.id);
  const lessonId = uuidOrNotFound(p.lessonId);
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const viewer = { id: session.user.id, role: session.user.role };
  const t = await getTranslations("rtt");

  const scope = await rttScope(db, viewer);
  const [subject] = await db
    .select({ id: rttSubjects.id, name: rttSubjects.name })
    .from(rttSubjects)
    .where(and(eq(rttSubjects.id, subjectId), scope.subjectWhere))
    .limit(1);
  if (!subject) notFound();

  const lessons = await subjectLessons(db, subjectId);
  const nav = lessonNeighbours(lessons, lessonId);
  if (!nav) notFound();
  const lesson = lessons[nav.index]!;
  const done = await doneItems(db, viewer.id, lessons.map((l) => l.id), []);
  const counts = moduleCounts(lessons, done.lessons);
  const here = counts.get(lesson.moduleId) ?? { done: 0, total: 0 };
  const isDone = done.lessons.has(lesson.id);
  const href = (id: string) => `/rtt/subject/${subjectId}/lesson/${id}`;

  // Its video, if one is attached: only a `generic` one (the same rule lessonVideoAccess applies to the
  // playlist), so a link to any other kind of recording shows as "not available", never plays.
  const [video] = lesson.videoId
    ? await db
        .select({ id: videoSubmissions.id, status: videoSubmissions.status, hlsMasterKey: videoSubmissions.hlsMasterKey, posterKey: videoSubmissions.posterKey })
        .from(videoSubmissions)
        .where(and(eq(videoSubmissions.id, lesson.videoId), eq(videoSubmissions.contextType, "generic")))
        .limit(1)
    : [];
  const playable = Boolean(video && video.status === "ready" && video.hlsMasterKey);
  const poster = playable && video!.posterKey ? (await signPosterUrls([video!.posterKey])).get(video!.posterKey) : undefined;
  const tv = await getTranslations("video");
  const viewerName = session.user.name ?? session.user.email ?? tv("detail.viewer");
  const watermark = `${viewerName} · ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`;

  const outline = [...new Set(lessons.map((l) => l.moduleId))].map((moduleId) => ({
    moduleId,
    first: lessons.find((l) => l.moduleId === moduleId)!,
    items: lessons.filter((l) => l.moduleId === moduleId),
  }));

  return (
    <div>
      <div className="page-header">
        <div className="label">
          <Link href={`/rtt/subject/${subjectId}`}>{subject.name}</Link>
        </div>
        <h1 style={{ fontFamily: "var(--serif)", fontSize: 28, marginTop: 4, overflowWrap: "anywhere" }}>{lesson.title}</h1>
        <p style={{ color: "var(--ink-3)", fontSize: 13, marginTop: 4 }}>
          {t("subject.modulePosition", { n: lesson.moduleSequence, title: lesson.moduleTitle })} ·{" "}
          {t("subject.lessonPosition", { n: nav.index + 1, total: nav.total })}
        </p>
        <div style={{ maxWidth: 360, marginTop: 10 }}>
          <ProgressBar
            done={here.done}
            total={here.total}
            label={t("subject.barLabel", { name: lesson.moduleTitle })}
            text={t("subject.lessonsDoneOf", { done: here.done, total: here.total })}
          />
        </div>
      </div>

      <div className="page-body" style={{ display: "grid", gap: 16, maxWidth: 820 }}>
        {lesson.videoId ? (
          <section className="card card-hi" style={{ padding: 14 }} aria-labelledby="lesson-video-h" data-lesson-video>
            <RefreshWhileProcessing active={Boolean(video && isVideoProcessing(video.status))} />
            <h2 id="lesson-video-h" style={{ fontSize: 14, fontWeight: 600, margin: "0 0 10px" }}>{t("subject.videoTitle")}</h2>
            {playable ? (
              <HlsPlayer src={`/api/media/playlist/${video!.id}`} watermark={watermark} videoId={video!.id} poster={poster} />
            ) : (
              <div style={{ aspectRatio: "16/9", background: "#000", color: "var(--paper)", borderRadius: "var(--r-3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, padding: 16, textAlign: "center" }}>
                {!video
                  ? tv("detail.state.none")
                  : video.status === "transcoding" || video.status === "queued"
                    ? tv("detail.state.transcoding")
                    : video.status === "received"
                      ? tv("detail.state.received")
                      : video.status === "failed"
                        ? tv("detail.state.failed")
                        : tv("detail.state.none")}
              </div>
            )}
          </section>
        ) : null}
        <article className="card card-hi" style={{ padding: 20 }}>
          {lesson.bodyMd ? (
            // Plain text with the author's line breaks kept. Never rendered as
            // markup: it is typed into an admin grid and shown to every teacher.
            <div style={{ fontSize: 15, lineHeight: 1.6, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{lesson.bodyMd}</div>
          ) : (
            <div style={{ fontSize: 13, color: "var(--ink-3)" }}>{t("subject.noBody")}</div>
          )}
        </article>

        {scope.isStaff ? (
          // The learner's layout with its action switched off: staff have no progress of their own, so
          // there is no form (nothing can be posted from here) and the button is inert. This is the learner preview.
          <div data-preview style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled aria-disabled="true">
              {t("subject.markDone")}
            </button>
            <p style={{ fontSize: 12.5, color: "var(--ink-3)", margin: 0 }}>{t("subject.staffNote")}</p>
          </div>
        ) : (
          <form action={markProgressAction} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input type="hidden" name="kind" value="lesson" />
            <input type="hidden" name="itemId" value={lesson.id} />
            <input type="hidden" name="done" value={isDone ? "false" : "true"} />
            <input type="hidden" name="from" value="lesson" />
            {isDone ? <span className="chip chip-lichen">{t("subject.done")}</span> : null}
            <button type="submit" className={isDone ? "btn btn-sm btn-ghost" : "btn btn-primary"}>
              {isDone ? t("subject.undo") : t("subject.markDone")}
            </button>
          </form>
        )}

        <details className="card" style={{ padding: 0 }}>
          <summary style={{ cursor: "pointer", padding: "12px 14px", fontWeight: 600, fontSize: 13 }}>{t("subject.outline")}</summary>
          <div style={{ padding: "0 14px 14px", display: "grid", gap: 12 }}>
            {outline.map((m) => (
              <section key={m.moduleId} aria-label={m.first.moduleTitle}>
                <div style={{ fontSize: 12, color: "var(--ink-3)", marginBottom: 4 }}>
                  {t("subject.modulePosition", { n: m.first.moduleSequence, title: m.first.moduleTitle })}
                </div>
                <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4, fontSize: 13 }}>
                  {m.items.map((l) => (
                    <li key={l.id}>
                      <Link href={href(l.id)} aria-current={l.id === lesson.id ? "page" : undefined} style={l.id === lesson.id ? { fontWeight: 600 } : undefined}>
                        {l.title}
                      </Link>
                      {done.lessons.has(l.id) ? (
                        <span className="chip chip-lichen" style={{ marginLeft: 8 }}>
                          {t("subject.done")}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        </details>

        {/* Sticky, so Previous / Next stay in reach however long the lesson. */}
        <nav
          aria-label={t("subject.outline")}
          style={{
            position: "sticky",
            bottom: 0,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            padding: "10px 0",
            background: "var(--paper)",
            borderTop: "1px solid var(--line)",
          }}
        >
          {nav.prev ? (
            <Link href={href(nav.prev.id)} className="btn btn-sm btn-ghost" rel="prev">
              {t("subject.prev")}
            </Link>
          ) : (
            <span />
          )}
          {nav.next ? (
            <Link href={href(nav.next.id)} className="btn btn-sm btn-primary" rel="next">
              {t("subject.next")}
            </Link>
          ) : (
            <span style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, color: "var(--ink-3)" }}>
              {t("subject.lastLesson")}
              <Link href={`/rtt/subject/${subjectId}`} className="btn btn-sm btn-primary">
                {t("subject.backToSubject")}
              </Link>
            </span>
          )}
        </nav>
      </div>
    </div>
  );
}
