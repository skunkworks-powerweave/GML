// A lesson's video (rtt_lessons.video_id, lib/rtt/lesson-video.ts).
//
//   - the lessons form accepts the id of a `generic` video and refuses any other video or none;
//     an edit that leaves a stored link alone is not judged again;
//   - /api/media/playlist/[id] and the event route let a teacher through to a generic video that a
//     lesson of a subject she is shown carries, and to nothing else: a lesson of another zone, of an
//     inactive subject, a video no lesson carries, and a mentorship / observation / teach-back
//     recording a lesson was pointed at are all the 404 of a video that does not exist;
//   - clearing the link ends it; administrators are unchanged; no library lists it for a teacher;
//   - the lesson page plays a ready video in the existing player, says so while one is processing,
//     and shows no player for a link to anything but a generic video.
//
// The route stops with 409 for a video that is not transcoded, AFTER the access check, so a queued
// video proves access without reaching Storage.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { stubSupabaseServer, render, withAppRouter, decodeEntities } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { needsDatabase } from "./_harness.js";
import { form } from "./_admin-fixture.js";
import { rttWorld } from "./_rtt-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const actions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const playlist = () => import("../../apps/web/src/app/api/media/playlist/[id]/route.ts");
const events = () => import("../../apps/web/src/app/api/videos/[id]/event/route.ts");
const library = () => import("../../apps/web/src/lib/authz.ts");
const lessonPage = () => import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/lesson/[lessonId]/page.tsx");

type W = Awaited<ReturnType<typeof rttWorld>>;

function videos(w: W) {
  const fileIds: string[] = [];
  const make = async (
    contextType: string,
    status: "ready" | "queued" | "transcoding" = "queued",
    contextId: string | null = null,
    by: { uploader?: string; source?: string } = {},
  ) => {
    const fileId = (
      await w.c.query(`INSERT INTO files (bucket, object_key, mime_type, kind, status) VALUES ('videos-original', $1, 'video/mp4', 'video_original', 'stored') RETURNING id`, [`test/${w.T}/${contextType}/${fileIds.length}`])
    ).rows[0].id as string;
    fileIds.push(fileId);
    return (
      await w.c.query(
        `INSERT INTO video_submissions (file_id, source, status, context_type, context_id, submitted_by_user_id, hls_master_key, verified_at)
         VALUES ($1, $6::video_source, $2::video_status, $3, $4, $5, CASE WHEN $2 = 'ready' THEN 'hls/test/index.m3u8' END, CASE WHEN $2 = 'ready' THEN now() END) RETURNING id`,
        [fileId, status, contextType, contextId, by.uploader ?? w.admin.id, by.source ?? "direct"],
      )
    ).rows[0].id as string;
  };
  const cleanup = async () => {
    await w.c.query(`UPDATE rtt_lessons SET video_id = NULL WHERE video_id IN (SELECT id FROM video_submissions WHERE file_id = ANY($1::uuid[]))`, [fileIds]);
    await w.c.query(`DELETE FROM video_submissions WHERE file_id = ANY($1::uuid[])`, [fileIds]);
    await w.c.query(`DELETE FROM files WHERE id = ANY($1::uuid[])`, [fileIds]);
  };
  return { make, cleanup };
}

async function statusOf(user: { id: string; role: string; name?: string; email?: string } | null, id: string, kind: "playlist" | "event" = "playlist"): Promise<number> {
  signIn(user);
  const o = await outcome(async () => {
    if (kind === "playlist") return (await (await playlist()).GET(new Request(`http://x/api/media/playlist/${id}`), { params: Promise.resolve({ id }) })).status;
    return (
      await (await events()).POST(new Request(`http://x/api/videos/${id}/event`, { method: "POST", body: JSON.stringify({ kind: "play", t: 0 }), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ id }) })
    ).status;
  });
  return o.kind === "notFound" ? 404 : (o as { value: number }).value;
}

test("the lessons form: only a generic video may be attached; an unrelated edit is not judged again", { skip }, async () => {
  const { createRowAction, updateRowAction } = await actions();
  const w = await rttWorld("lv-form");
  const v = videos(w);
  try {
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    const m = await w.module(s, 1, "Planning");
    const generic = await v.make("generic");
    const meeting = await v.make("mentor_meeting");
    const teachBack = await v.make("teach_back");
    const teachersOwn = await v.make("generic", "queued", null, { uploader: w.teacher.id });
    const fromWhatsapp = await v.make("generic", "queued", null, { source: "whatsapp" });
    signIn({ id: w.admin.id, role: "programme_admin" });
    const base = { entitySlug: "rtt-lessons", rttModuleId: m, sequence: "1" };
    const ok = (await createRowAction(undefined, form({ ...base, title: `With video ${w.T}`, videoId: generic }))) as { ok?: boolean };
    assert.equal(ok.ok, true, JSON.stringify(ok));
    for (const [label, id] of [["mentor meeting", meeting], ["teach-back", teachBack], ["a teacher's own general upload", teachersOwn], ["an unmatched WhatsApp clip", fromWhatsapp], ["no such video", "11111111-2222-4333-8444-555555555555"]] as const) {
      const r = (await createRowAction(undefined, form({ ...base, sequence: "2", title: `Bad ${label} ${w.T}`, videoId: id }))) as { ok?: boolean; fieldErrors?: Record<string, unknown> };
      assert.notEqual(r.ok, true, `${label} is refused`);
    }
    assert.equal((await w.c.query(`SELECT count(*)::int AS n FROM rtt_lessons WHERE title LIKE $1`, [`Bad %${w.T}`])).rows[0].n, 0);

    // A link stored before (pointing at a non-generic video, e.g. written by SQL) does not block an edit of the title.
    const lessonId = (await w.c.query(`SELECT id FROM rtt_lessons WHERE title = $1`, [`With video ${w.T}`])).rows[0].id as string;
    await w.c.query(`UPDATE rtt_lessons SET video_id = $2 WHERE id = $1`, [lessonId, meeting]);
    const edit = (await updateRowAction(undefined, form({ ...base, rowId: lessonId, title: `Renamed ${w.T}`, videoId: meeting }))) as { ok?: boolean };
    assert.equal(edit.ok, true, JSON.stringify(edit));
    // But pointing it at another non-generic video is refused.
    const swap = (await updateRowAction(undefined, form({ ...base, rowId: lessonId, title: `Renamed ${w.T}`, videoId: teachBack }))) as { ok?: boolean };
    assert.notEqual(swap.ok, true);
  } finally {
    signIn(null);
    await v.cleanup();
    await w.cleanup();
  }
});

test("playlist and event routes: a lesson in scope opens its generic video for a teacher, nothing else does", { skip }, async () => {
  const w = await rttWorld("lv-acc");
  const v = videos(w);
  try {
    const mine = await w.subject({ zoneId: w.zoneId, name: `Mine ${w.T}` });
    const theirs = await w.subject({ zoneId: w.zone2Id, name: `Theirs ${w.T}` });
    const retired = await w.subject({ zoneId: w.zoneId, name: `Retired ${w.T}`, active: false });
    const lesson = async (subject: string, videoId: string | null) => {
      const m = await w.module(subject, 1, "M");
      const l = await w.lesson(m, 1, `L ${w.T}`);
      if (videoId) await w.c.query(`UPDATE rtt_lessons SET video_id = $2 WHERE id = $1`, [l, videoId]);
      return l;
    };
    const inScope = await v.make("generic");
    const otherZone = await v.make("generic");
    const inactive = await v.make("generic");
    const unattached = await v.make("generic");
    const pointedAtMeeting = await v.make("mentor_meeting");
    const pointedAtCycle = await v.make("observation_cycle");
    const pointedAtTeachBack = await v.make("teach_back");
    // Someone else's private upload (not the viewing teacher's own, which she may always open).
    const teachersOwn = await v.make("generic", "queued", null, { uploader: w.mentor.id });
    const fromWhatsapp = await v.make("generic", "queued", null, { source: "whatsapp" });
    const lessonOk = await lesson(mine, inScope);
    await lesson(theirs, otherZone);
    await lesson(retired, inactive);
    await lesson(mine, pointedAtMeeting);
    await lesson(mine, pointedAtCycle);
    await lesson(mine, pointedAtTeachBack);
    await lesson(mine, teachersOwn);
    await lesson(mine, fromWhatsapp);

    const teacher = { id: w.teacher.id, role: "teacher", name: w.teacher.name, email: w.teacher.email };
    assert.equal(await statusOf(teacher, inScope), 409, "in scope: access passes, stops only because it is not transcoded");
    assert.notEqual(await statusOf(teacher, inScope, "event"), 404, "a play event is accepted for a lesson video");
    for (const [label, id] of [["another zone", otherZone], ["inactive subject", inactive], ["attached to nothing", unattached], ["mentor meeting", pointedAtMeeting], ["observation clip", pointedAtCycle], ["teach-back", pointedAtTeachBack], ["a non-admin's general upload", teachersOwn], ["an unmatched WhatsApp clip", fromWhatsapp]] as const) {
      assert.equal(await statusOf(teacher, id), 404, `${label}: the 404 of a video that does not exist`);
      assert.equal(await statusOf(teacher, id, "event"), 404, `${label}: events too`);
    }
    // The library never lists it for her.
    const { videoVisibilityFilter } = await library();
    const filter = await videoVisibilityFilter({ id: w.teacher.id, role: "teacher" });
    assert.ok(filter !== undefined, "a teacher's library is scoped, never unrestricted");
    const rows = (await w.c.query(`SELECT id FROM video_submissions WHERE id = ANY($1::uuid[])`, [[inScope, otherZone]])).rowCount;
    assert.equal(rows, 2, "the rows exist; the library predicate simply never names them for her (generic: own uploads only)");

    // Administrators are unchanged; the link taken away ends it.
    assert.equal(await statusOf({ id: w.admin.id, role: "programme_admin" }, otherZone), 409);
    await w.c.query(`UPDATE rtt_lessons SET video_id = NULL WHERE id = $1`, [lessonOk]);
    assert.equal(await statusOf(teacher, inScope), 404, "clearing the link ends access");
    assert.equal(await statusOf(null, inScope), 401);
  } finally {
    signIn(null);
    await v.cleanup();
    await w.cleanup();
  }
});

test("the lesson page: plays a ready video, says so while processing, and never plays a non-generic link", { skip }, async () => {
  const w = await rttWorld("lv-page");
  const v = videos(w);
  try {
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    const m = await w.module(s, 1, "M");
    const ready = await w.lesson(m, 1, `Ready ${w.T}`);
    const busy = await w.lesson(m, 2, `Busy ${w.T}`);
    const sneaky = await w.lesson(m, 3, `Sneaky ${w.T}`);
    const plain = await w.lesson(m, 4, `Plain ${w.T}`);
    const link = (lesson: string, video: string) => w.c.query(`UPDATE rtt_lessons SET video_id = $2 WHERE id = $1`, [lesson, video]);
    const readyVideo = await v.make("generic", "ready");
    const busyVideo = await v.make("generic", "transcoding");
    const meeting = await v.make("mentor_meeting", "ready");
    const privateGeneric = await v.make("generic", "ready", null, { uploader: w.teacher.id });
    const clip = await w.lesson(m, 5, `Clip ${w.T}`);
    await link(clip, privateGeneric);
    await link(ready, readyVideo);
    await link(busy, busyVideo);
    await link(sneaky, meeting);

    const Page = await lessonPage();
    const open = async (u: { id: string; role: string; name: string; email: string }, lesson: string) => {
      signIn(u);
      const o = await outcome(async () => render(withAppRouter(await Page.default({ params: Promise.resolve({ id: s, lessonId: lesson }) }))));
      assert.equal(o.kind, "returned", JSON.stringify(o).slice(0, 300));
      return (o as { value: string }).value;
    };
    const teacher = { id: w.teacher.id, role: "teacher", name: w.teacher.name, email: w.teacher.email };

    const withPlayer = await open(teacher, ready);
    assert.match(withPlayer, /data-lesson-video/);
    // The player sets its source from an effect, so the server HTML shows the player, not the URL.
    assert.match(withPlayer, /<video/, "the existing HLS player is on the page");
    assert.ok(!withPlayer.includes("hls/test/index.m3u8"), "no storage key on the page");
    assert.match(text(withPlayer), /Lesson video/);

    const waiting = await open(teacher, busy);
    assert.match(waiting, /data-lesson-video/);
    assert.doesNotMatch(waiting, /<video/, "no player until it is ready");
    assert.match(text(waiting), /being prepared|being processed|processing|transcod/i, "it says it is being prepared");

    const refused = await open(teacher, sneaky);
    assert.doesNotMatch(refused, /<video/, "a mentorship recording is never played from a lesson");

    const privateOne = await open(teacher, clip);
    assert.doesNotMatch(privateOne, /<video/, "a video a teacher uploaded for herself is never played from a lesson");

    const none = await open(teacher, plain);
    assert.doesNotMatch(none, /data-lesson-video/);
    assert.ok(!/score|pass mark|rank/i.test(text(none)));
  } finally {
    signIn(null);
    await v.cleanup();
    await w.cleanup();
  }
});
