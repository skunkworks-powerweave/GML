// Where she is in a lesson video, on the website (WP 7.3): the lesson page
// starts the player there, and the player's place is kept in the row the phone
// writes too. All text is invented.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { stubSupabaseServer } from "./_ui.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { needsDatabase } from "./_harness.js";
import { rttWorld } from "./_rtt-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const actions = () => import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/actions.ts");
const lessonPage = () => import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/lesson/[lessonId]/page.tsx");
const player = () => import("../../apps/web/src/components/video/LessonVideo.tsx");

type El = { type: unknown; props: Record<string, unknown> };
function find(node: unknown, type: unknown): El | null {
  if (Array.isArray(node)) return node.reduce<El | null>((found, n) => found ?? find(n, type), null);
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const el = node as El;
  return el.type === type ? el : find(el.props.children, type);
}

test("the lesson's player starts where she was, and keeps the furthest place of a lesson she is shown", { skip }, async () => {
  const w = await rttWorld("rttplace");
  const ids: { file: string[]; video: string[] } = { file: [], video: [] };
  try {
    const shown = await w.subject({ zoneId: w.zoneId });
    const hidden = await w.subject({ zoneId: w.zoneYId });
    const lesson = await w.lesson(await w.module(shown, 1), 1);
    const far = await w.lesson(await w.module(hidden, 1), 1);
    const file = (await w.c.query(`INSERT INTO files (bucket, object_key, mime_type, kind, status) VALUES ('videos-original', $1, 'video/mp4', 'video_original', 'stored') RETURNING id`, [`test/${w.T}/place`])).rows[0].id as string;
    ids.file.push(file);
    const video = (await w.c.query(
      `INSERT INTO video_submissions (file_id, source, status, context_type, submitted_by_user_id, hls_master_key, verified_at) VALUES ($1, 'direct', 'ready', 'generic', $2, 'hls/test/index.m3u8', now()) RETURNING id`,
      [file, w.admin.id],
    )).rows[0].id as string;
    ids.video.push(video);
    await w.c.query("UPDATE rtt_lessons SET video_id = $2 WHERE id = $1", [lesson, video]);

    const teacher = { id: w.teacher.id, role: "teacher", name: w.teacher.name, email: w.teacher.email };
    const { LessonVideo } = await player();
    const Page = await lessonPage();
    const opened = async () => find(await Page.default({ params: Promise.resolve({ id: shown, lessonId: lesson }) }), LessonVideo)!.props as { startAt?: number; save: (seconds: number) => Promise<void> };
    const kept = async (at = lesson) => (await w.c.query("SELECT seconds FROM learning_resume WHERE user_id = $1 AND rtt_lesson_id = $2", [w.teacher.id, at])).rows[0]?.seconds as number | undefined;

    signIn(teacher);
    const { saveLessonPlaceAction } = await actions();
    assert.equal((await opened()).startAt, undefined);
    await (await opened()).save(42.9);
    assert.equal(await kept(), 42);
    await saveLessonPlaceAction(lesson, 12);
    assert.equal(await kept(), 42, "the furthest wins");
    assert.equal((await opened()).startAt, 42);
    // The phone's row is this one.
    await w.c.query("UPDATE learning_resume SET seconds = 300 WHERE user_id = $1 AND rtt_lesson_id = $2", [w.teacher.id, lesson]);
    assert.equal((await opened()).startAt, 300);

    // Nothing is kept of a lesson she is not shown, of nonsense, or of nobody.
    for (const [at, seconds] of [[far, 5], [randomUUID(), 5], ["not-an-id", 5], [lesson, -1], [lesson, Number.NaN], [lesson, 1e9]] as const) await saveLessonPlaceAction(at, seconds);
    assert.deepEqual([await kept(far), await kept()], [undefined, 300]);
    signIn(null);
    await saveLessonPlaceAction(lesson, 999);
    assert.equal(await kept(), 300);
  } finally {
    signIn(null);
    await w.c.query("UPDATE rtt_lessons SET video_id = NULL WHERE video_id = ANY($1::uuid[])", [ids.video]);
    await w.c.query("DELETE FROM video_submissions WHERE id = ANY($1::uuid[])", [ids.video]);
    await w.c.query("DELETE FROM files WHERE id = ANY($1::uuid[])", [ids.file]);
    await w.cleanup();
  }
});
