// The workbook video (spec 174, WP 2.2; plan D5 part 2, D6, E4, E5): the player's
// new optional props, the workbook's frame around it, where she got to, the
// captions route and who may play or read them. All text here is invented.

import { React, render, renderSync, mount, hostElements, textOf, withAppRouter, openingTags, attr, elements, webRequire, resetRequest, decodeEntities, h, stubSupabaseServer } from "./_ui.js";
import { signIn, outcome, closeAppDb } from "./_server-actions.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Client } from "pg";
import { needsDatabase, withClient } from "./_harness.js";
import { workbookWorld, type Person } from "./_workbook-world.js";
import { ASCEND } from "./_mel-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
});

const hls = () => import("../../apps/web/src/components/video/HlsPlayer.tsx");
const frame = () => import("../../apps/web/src/components/workbook/WorkbookVideo.tsx");
const playerModule = () => import("../../apps/web/src/components/workbook/Player.tsx");
const saverModule = () => import("../../apps/web/src/components/workbook/saver.ts");
const PAGES = "../../apps/web/src/app/(authenticated)/programmes/learn";

const SRC = "/api/media/playlist/v1";
type El = ReturnType<typeof hostElements>[number];

/** A <video> as far as the player's handlers touch it. It must never be told to play. */
const fakeVideo = (more: Record<string, unknown> = {}) => ({
  currentTime: 0,
  duration: 100,
  textTracks: [] as { language: string; mode: string }[],
  play: () => assert.fail("nothing starts by itself"),
  canPlayType: () => "",
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  ...more,
});

const tracks = { label: "Captions", off: "Off", tracks: [{ lang: "en", label: "English", src: "/c?lang=en" }] };
const chapters = { label: "Chapters", list: [{ start: 0, title: "Invented opening" }, { start: 75, title: "Invented second" }] };

// ── the shared player ────────────────────────────────────────────────────────

test("player: without the new props its markup is what it was before them", async () => {
  const { HlsPlayer } = await hls();
  // Tags and attributes of the markup as it was (text and translated attribute values left out).
  const shape = (markup: string) => createHash("sha256").update(markup.replace(/ (title|aria-label)="[^"]*"/g, "").replace(/>[^<]+</g, "><")).digest("hex");
  assert.equal(shape(renderSync(h(HlsPlayer, { src: SRC, watermark: "Invented · now" }))), "fb6a2b18cbf8c38c51f1d1925bf7e796d701e744d529ba91d5cb0ebf26a0b6ff");
  assert.equal(shape(renderSync(h(HlsPlayer, { src: SRC, watermark: "Invented · now", videoId: "v1", poster: "/p.jpg" }))), "0995c1a224e33633f93d98ce86a571009110445a0e062f425b2bd2441c594eee");
});

test("player: captions on by default with a switch, chapters as buttons that seek and never start it", async () => {
  const { HlsPlayer } = await hls();
  const two = { ...tracks, tracks: [...tracks.tracks, { lang: "hi", label: "हिन्दी", src: "/c?lang=hi" }] };
  const markup = renderSync(h(HlsPlayer, { src: SRC, watermark: "w", captions: two, chapters }));
  const trackTags = openingTags(markup, "track");
  assert.deepEqual(trackTags.map((t) => [attr(t, "kind"), attr(t, "srcLang"), attr(t, "src"), / default=""/.test(t)]), [
    ["captions", "en", "/c?lang=en", true],
    ["captions", "hi", "/c?lang=hi", false],
  ]);
  assert.doesNotMatch(markup, /autoplay/i);
  const buttons = elements(markup, "button");
  const pressed = (name: string) => attr(buttons.find((b) => b.text === name)!.open, "aria-pressed");
  assert.deepEqual([pressed("Off"), pressed("English"), pressed("हिन्दी")], ["false", "true", "false"]);
  // Buttons of type button, big enough to press, reached by Tab like any button.
  for (const name of ["Off", "English", "0:00 Invented opening", "1:15 Invented second"]) {
    const b = buttons.find((x) => x.text === name);
    assert.ok(b, name);
    assert.equal(attr(b.open, "type"), "button", name);
    assert.match(attr(b.open, "style") ?? "", /min-height:44px/, name);
    assert.doesNotMatch(b.open, /tabindex="-1"| disabled/, name);
  }

  const m = mount(HlsPlayer, { src: SRC, watermark: "w", captions: two, chapters }, { intl: "en", effects: true });
  const all = () => hostElements(m.tree);
  const video = fakeVideo({ textTracks: [{ language: "en", mode: "disabled" }, { language: "hi", mode: "disabled" }] });
  (all().find((e) => e.type === "video")!.props as { ref: { current: unknown } }).ref.current = video;
  const press = (name: string) => {
    (all().find((e) => e.type === "button" && textOf(e) === name)!.props as { onClick(): void }).onClick();
    m.rerender();
  };
  press("हिन्दी");
  assert.deepEqual(video.textTracks.map((t) => t.mode), ["disabled", "showing"]);
  press("Off");
  assert.deepEqual(video.textTracks.map((t) => t.mode), ["disabled", "disabled"]);
  press("English");
  assert.deepEqual(video.textTracks.map((t) => t.mode), ["showing", "disabled"]);
  press("1:15 Invented second");
  assert.equal(video.currentTime, 75);
  m.unmount();
});

test("player: the real hls.js leaves captions of ours alone when it loads a playlist", async () => {
  const g = globalThis as Record<string, unknown>;
  const had = ["self", "HTMLVideoElement", "XMLHttpRequest"].map((k) => [k, Object.getOwnPropertyDescriptor(g, k)] as const);
  Object.assign(g, { self: g, HTMLVideoElement: class {}, XMLHttpRequest: class { open() {} send() {} abort() {} setRequestHeader() {} } });
  try {
    const { hlsConfig } = await hls();
    const real = webRequire("hls.js") as { new (config: object): { trigger(event: string, data: object): void; destroy(): void }; Events: Record<string, string> };
    const left = (ownCaptions: boolean) => {
      const cues = [{}, {}];
      const listens = { addEventListener: () => undefined, removeEventListener: () => undefined };
      const track = { mode: "showing", cues, removeCue: () => void cues.pop(), ...listens };
      const player = new real(hlsConfig(ownCaptions));
      player.trigger(real.Events.MEDIA_ATTACHING!, { media: { textTracks: Object.assign([track], listens), ...listens } });
      player.trigger(real.Events.MANIFEST_LOADING!, { url: "https://example.org/invented.m3u8" });
      player.destroy();
      return cues.length;
    };
    assert.equal(left(false), 0, "what the library does by itself; when this changes the option can go");
    assert.equal(left(true), 2);
  } finally {
    for (const [k, was] of had) if (was) Object.defineProperty(g, k, was); else delete g[k];
  }
});

test("player: it starts where she was, once, and says where she is at most every few seconds", async () => {
  const { HlsPlayer } = await hls();
  const said: number[] = [];
  const open = (startAt: number) => {
    const m = mount(HlsPlayer, { src: SRC, watermark: "w", startAt, onPosition: (s: number) => void said.push(s) }, { intl: "en" });
    const props = hostElements(m.tree).find((e) => e.type === "video")!.props as Record<string, (e: unknown) => void>;
    return (name: string, video: unknown) => props[name]!({ currentTarget: video });
  };
  const video = fakeVideo();
  const fire = open(40);
  fire("onLoadedMetadata", video);
  assert.equal(video.currentTime, 40);
  video.currentTime = 0;
  fire("onLoadedMetadata", video);
  assert.equal(video.currentTime, 0, "a later load, as after a re-sign, is left to the player's own resume");

  // At the very end there is nothing to go back to.
  const ended = fakeVideo();
  open(98)("onLoadedMetadata", ended);
  assert.equal(ended.currentTime, 0);

  said.length = 0;
  video.currentTime = 12.7;
  fire("onTimeUpdate", video);
  video.currentTime = 14;
  fire("onTimeUpdate", video);
  assert.deepEqual(said, [12], "throttled");
  video.currentTime = 15.2;
  fire("onPause", video);
  assert.deepEqual(said, [12, 15], "a pause is said at once");
});

// ── the workbook's frame ─────────────────────────────────────────────────────

const line = (more: Record<string, unknown> = {}) => ({
  available: true,
  attribution: "Invented source",
  licence: "Invented licence",
  videoSubmissionId: "11111111-1111-4111-8111-111111111111",
  captions: { en: [{ start: 0, end: 1, text: "Invented cue" }] },
  chapters: [{ start: 0, title: { en: "Invented chapter" } }],
  transcript: { en: "Invented transcript <b>not markup</b>" },
  ...more,
});
const MEDIA = "22222222-2222-4222-8222-222222222222";

async function framed(media: unknown, more: Record<string, unknown> = {}) {
  const { WorkbookVideo } = await frame();
  return renderSync(h(WorkbookVideo as never, { mediaId: MEDIA, title: "DEMO in a title only", media, locale: "en", unavailable: h("p", null, "Not available here"), watermark: "Invented · now", ...more }));
}

test("frame: player, captions, chapters, transcript, Read instead; the demo line comes from the rights record", async () => {
  const markup = await framed(line(), { onRead: () => undefined });
  assert.equal(openingTags(markup, "video").length, 1);
  assert.deepEqual(openingTags(markup, "track").map((t) => attr(t, "src")), [`/api/media/captions/${MEDIA}?lang=en`]);
  assert.deepEqual(elements(markup, "button").filter((b) => ["English", "हिन्दी", "བོད་ཡིག"].includes(b.text)).map((b) => b.text), ["English"], "only the languages on the record");
  assert.match(markup, /Invented chapter/);
  assert.match(markup, /<details[^>]*>[\s\S]*<summary[^>]*>[^<]*Transcript/);
  assert.match(markup, /Invented transcript &lt;b&gt;not markup/);
  assert.match(markup, /Invented source/);
  assert.ok(elements(markup, "button").some((b) => b.text === "Read instead"));
  assert.doesNotMatch(markup, /not approved content/, "the title is not the rights record");
  assert.doesNotMatch(markup, /autoplay/i);

  for (const demo of [{ licence: "DEMO, not approved content" }, { attribution: "DEMO material made locally" }]) {
    assert.match(await framed(line(demo)), /DEMO, not approved content/, JSON.stringify(demo));
  }
  assert.doesNotMatch(await framed(line({ licence: "Demonstration" })), /not approved content/);

  // Nothing but the video: still a player, no switch, no chapters, no transcript; Read instead stays when there is something to read.
  const bare = await framed(line({ captions: null, chapters: null, transcript: null }), { onRead: () => undefined });
  assert.equal(openingTags(bare, "video").length, 1);
  assert.equal(openingTags(bare, "track").length, 0);
  assert.doesNotMatch(bare, /<details/);
  assert.ok(elements(bare, "button").some((b) => b.text === "Read instead"));
  // With nothing else to read, the transcript is what "Read instead" opens.
  assert.ok(elements(await framed(line()), "button").some((b) => b.text === "Read instead"));
  assert.ok(!elements(await framed(line({ transcript: null })), "button").some((b) => b.text === "Read instead"));
});

test("frame: a withdrawn item shows the sentence and no address of any file", async () => {
  const markup = await framed({ available: false, attribution: "Invented source", withdrawnOn: "12 Jan" }, { onRead: () => undefined });
  assert.match(markup, /Not available here/);
  assert.doesNotMatch(markup, /\/api\/|<video|<track|<details/);
  assert.ok(elements(markup, "button").some((b) => b.text === "Read instead"), "the reading stays reachable");
});

// ── where she got to ─────────────────────────────────────────────────────────

test("position: the furthest point, only along with a save that is going anyway or when she saves and leaves", async () => {
  const { Saver } = await saverModule();
  const sent: Record<string, unknown>[] = [];
  const saver = new Saver(
    { userId: "u", activityId: "a", enrolmentId: "e", versionId: "v", attempt: 1, revision: 0, answers: {}, parts: ["start"], part: "start", video: { m1: 30 }, fields: ["why"], notes: [] },
    {
      answers: async (input) => {
        sent.push(structuredClone(input) as never);
        return { ok: true, attempt: 1, revision: sent.length, answers: (input.answers ?? {}) as never, parts: ["start"], resume: {} } as never;
      },
      note: async () => ({ ok: true, id: "n", revision: 1 }),
    },
    () => undefined,
  );
  assert.equal(saver.position("m1"), 30);
  saver.seen("m1", 20);
  assert.equal(saver.position("m1"), 30, "going back does not lose the place");
  saver.seen("m1", 61.9);
  assert.equal(await saver.flush(), true);
  assert.equal(sent.length, 0, "no request of its own");
  assert.equal(saver.state(), "saved");

  saver.change("why", "Invented");
  await saver.flush();
  assert.deepEqual(sent.at(-1)!.resume, { part: "start", video: { m1: 61 } });
  saver.change("why", "Invented again");
  await saver.flush();
  assert.deepEqual(sent.at(-1)!.resume, { part: "start" }, "nothing new about the video");
  assert.equal(sent.at(-1)!.parts instanceof Array && (sent.at(-1)!.parts as string[]).length, 0, "watching ticks nothing");

  saver.seen("m2", 5);
  assert.equal(await saver.savePlace(), true);
  assert.equal(sent.length, 3);
  assert.deepEqual([sent[2]!.answers, sent[2]!.parts, sent[2]!.resume], [{}, [], { part: "start", video: { m2: 5 } }]);
  await saver.savePlace();
  assert.equal(sent.length, 3, "and once");
});

// ── with the database ────────────────────────────────────────────────────────

type World = Awaited<ReturnType<typeof workbookWorld>>;
const inWorld = (label: string, body: (x: World, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    const setting = process.env.WORKBOOK_TRAINER_ACCESS;
    delete process.env.WORKBOOK_TRAINER_ACCESS;
    try {
      await body(x, c);
    } finally {
      if (setting === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
      else process.env.WORKBOOK_TRAINER_ACCESS = setting;
      signIn(null);
      await x.finish();
    }
  });

async function clip(x: World, values: Record<string, unknown> = {}) {
  const file = await x.f.row("files", { bucket: "videos-original", object_key: `test/${x.t}/${randomUUID()}.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
  const video = await x.f.row("video_submissions", { file_id: file, source: "direct", status: "queued", context_type: "generic", submitted_by_user_id: x.admin });
  const media = await x.media({
    kind: "video",
    video_submission_id: video,
    licence: "DEMO, not approved content",
    attribution: "Invented source",
    captions: JSON.stringify({ en: [{ start: 0, end: 2.5, text: "Invented a < b & c > d" }, { start: 3600.25, end: 3661, text: "<v X>Invented\n\n\nsecond line" }] }),
    chapters: JSON.stringify([{ start: 0, title: { en: "Invented chapter" } }]),
    transcript: JSON.stringify({ en: "Invented transcript" }),
    ...values,
  });
  return { video, media };
}

async function call(route: "captions" | "playlist", who: string | null, id: string, query = "", role = "member") {
  if (who) signIn({ id: who, role });
  else signIn(null);
  const { GET } = (await import(`../../apps/web/src/app/api/media/${route}/[id]/route.ts`)) as { GET: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response> };
  const r = await outcome(async () => GET(new Request(`http://app.test/api/media/${route}/${id}${query}`), { params: Promise.resolve({ id }) }));
  if (r.kind === "notFound") return { status: 404, body: "", headers: new Headers() };
  assert.equal(r.kind, "returned", JSON.stringify(r));
  const res = (r as { value: Response }).value;
  return { status: res.status, body: await res.text(), headers: res.headers };
}

const staff = async (x: World, label: string, values: Record<string, unknown> = {}) => {
  const user = await x.f.user("member", label);
  const role = await x.f.row("programme_staff", { user_id: user, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer", ...values });
  return { user, role };
};

test("captions: the same people as the video, sent as VTT with nothing to run and nothing to keep", { skip }, async () => {
  await inWorld("wbv-route", async (x, c) => {
    const { media, video } = await clip(x);
    const w = await x.workbook("submit", { media: [media] });
    const her = await x.person("her");
    const done = await x.person("done");
    await x.setStatus(done, "completed");
    const paused = await x.person("paused");
    await x.setStatus(paused, "paused");

    const good = await call("captions", her.user, media);
    assert.equal(good.status, 200);
    assert.equal(good.headers.get("content-type"), "text/vtt; charset=utf-8");
    assert.equal(good.headers.get("cache-control"), "private, no-store");
    assert.equal(good.headers.get("x-content-type-options"), "nosniff");
    assert.equal(
      good.body,
      "WEBVTT\n\n00:00:00.000 --> 00:00:02.500\nInvented a &lt; b &amp; c &gt; d\n\n01:00:00.250 --> 01:01:01.000\n&lt;v X&gt;Invented\nsecond line\n",
    );
    assert.equal((await call("captions", her.user, media, "?lang=en")).status, 200);
    for (const lang of ["hi", "xx", "__proto__", "constructor"]) assert.equal((await call("captions", her.user, media, `?lang=${lang}`)).status, 404, lang);
    for (const [label, who] of Object.entries({ completed: done.user, paused: paused.user, administrator: x.admin })) assert.equal((await call("captions", who, media, "", who === x.admin ? "programme_admin" : "member")).status, 200, label);

    const signedOut = await call("captions", null, media);
    assert.equal(signedOut.status, 401);
    assert.doesNotMatch(signedOut.body, /WEBVTT|Invented/);

    const away = await x.person("away", { cohortId: await x.newCohort("two") });
    const gone = await x.person("gone");
    await x.start(gone, w);
    await x.setStatus(gone, "withdrawn");
    const trainer = await staff(x, "trainer");
    const refused = { "other cohort": away.user, withdrawn: gone.user, mentor: await x.f.user("mentor", "m"), "RTT teacher": await x.f.user("teacher", "t"), "trainer, setting off": trainer.user };
    for (const [label, who] of Object.entries(refused)) {
      const r = await call("captions", who, media);
      assert.equal(r.status, 404, label);
      assert.equal(r.body, "", label);
    }
    for (const id of ["not-an-id", randomUUID(), video]) assert.equal((await call("captions", her.user, id)).status, 404, id);
    // A record that is not approved has no captions for anybody.
    const pending = await clip(x, { rights_status: "pending" });
    assert.equal((await call("captions", x.admin, pending.media, "", "programme_admin")).status, 404);

    // Withdrawn: refused at once, to everybody.
    await c.query(`UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented' WHERE id = $1`, [media]);
    for (const [who, role] of [[her.user, "member"], [x.admin, "programme_admin"]] as const) assert.equal((await call("captions", who, media, "", role)).status, 404, role);
    assert.equal((await call("playlist", her.user, video)).status, 404);
  });
});

test("trainers (approval C): the video and its captions of their cohort, only with the setting on and a live role", { skip }, async () => {
  await inWorld("wbv-trainer", async (x, c) => {
    const { media, video } = await clip(x);
    await x.workbook("submit", { media: [media] });
    const trainer = await staff(x, "trainer");
    const elsewhere = await staff(x, "elsewhere", { cohort_id: await x.newCohort("far") });
    const ended = await staff(x, "ended", { valid_from: "2020-01-01", valid_to: "2020-02-01" });
    const sees = async (who: string) => [(await call("captions", who, media)).status, (await call("playlist", who, video)).status];

    for (const value of [undefined, "off", "true"]) {
      if (value === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
      else process.env.WORKBOOK_TRAINER_ACCESS = value;
      assert.deepEqual(await sees(trainer.user), [404, 404], `setting ${value}`);
    }
    process.env.WORKBOOK_TRAINER_ACCESS = "on";
    // 409: past the permission check, this invented video is not converted.
    assert.deepEqual(await sees(trainer.user), [200, 409]);
    assert.deepEqual(await sees(elsewhere.user), [404, 404], "other cohort");
    assert.deepEqual(await sees(ended.user), [404, 404], "role ended");
    await c.query(`UPDATE programme_staff SET revoked_at = now(), revoke_reason = 'Invented' WHERE id = $1`, [trainer.role]);
    assert.deepEqual(await sees(trainer.user), [404, 404], "revoked");

    // A video that is not fit to be material stays shut.
    const other = await staff(x, "other");
    await c.query(`UPDATE video_submissions SET source = 'whatsapp' WHERE id = $1`, [video]);
    assert.deepEqual(await sees(other.user), [404, 404], "from WhatsApp");
  });
});

// ── in the page ──────────────────────────────────────────────────────────────

const definitionWith = (media: string) => ({
  schema: 1,
  title: { en: "Invented activity" },
  purpose: { en: "Invented purpose." },
  parts: [
    {
      id: "watch",
      title: { en: "Watch" },
      blocks: [
        { id: "film", type: "video", mediaId: media, title: { en: "Invented video" } },
        { id: "seen", type: "acknowledge", label: { en: "I have watched or read this" }, required: true },
      ],
    },
    { id: "read", title: { en: "Read" }, blocks: [{ id: "story", type: "reading", title: { en: "Invented reading" }, sections: [{ paragraphs: [{ en: "Invented words." }] }] }] },
  ],
});

async function released(x: World, c: Client, media: string) {
  const activity = await x.activity("submit");
  const definition = definitionWith(media);
  const version = await x.version(activity, { media: [media], definition });
  const release = await x.release(activity, version, "submit");
  const { rows } = await c.query(`SELECT m.code AS module, a.code AS activity FROM workbook_activities a JOIN workbook_modules m ON m.id = a.module_id WHERE a.id = $1`, [activity]);
  return { activity, version, definition, ...release, at: rows[0] as { module: string; activity: string } };
}

test("page: her video plays with a watermark; a withdrawn one leaves no address of the file", { skip }, async () => {
  await inWorld("wbv-page", async (x, c) => {
    const { media, video } = await clip(x);
    const w = await released(x, c, media);
    const her = await x.person("her");
    await x.start(her, w as never);
    signIn({ id: her.user, role: "member" });
    const page = async () => {
      const { default: Page } = await import(`${PAGES}/[module]/[activity]/page.tsx`);
      const r = await outcome(async () => render(withAppRouter(await Page({ params: Promise.resolve(w.at), searchParams: Promise.resolve({}) }))));
      assert.equal(r.kind, "returned", JSON.stringify(r));
      return (r as { value: string }).value;
    };
    const before = await page();
    assert.equal(openingTags(before, "video").length, 1);
    assert.deepEqual(openingTags(before, "track").map((t) => attr(t, "src")), [`/api/media/captions/${media}?lang=en`]);
    assert.match(before, /DEMO, not approved content/);
    assert.match(decodeEntities(before), /IST/, "the watermark");
    assert.ok(elements(before, "button").some((b) => b.text === "Read instead"));

    await c.query(`UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented' WHERE id = $1`, [media]);
    const gone = await page();
    assert.match(gone, /This item is no longer available/);
    assert.doesNotMatch(gone, new RegExp(`/api/media/|<video|${video}`));
  });
});

test("player: what she watched goes with the next save, and Read instead takes her to the reading", { skip }, async () => {
  await inWorld("wbv-player", async (x, c) => {
    const { media, video } = await clip(x);
    const w = await released(x, c, media);
    const her: Person = await x.person("her");
    await x.start(her, w as never);
    signIn({ id: her.user, role: "member" });
    const { Player } = await playerModule();
    const { WorkbookVideo } = await frame();
    const props = {
      userId: her.user,
      activityId: w.activity,
      enrolmentId: her.enrolment,
      versionId: w.version,
      definition: w.definition as never,
      locale: "en",
      editAnswers: true,
      editNotes: true,
      policy: "submit",
      consentMissing: false,
      initial: { answers: {}, parts: [], part: "watch", video: { [media]: 40 }, attempt: 0, revision: 0 },
      notes: [],
      media: { [media]: line({ videoSubmissionId: video }) },
      backHref: "/programmes/learn",
    };
    const find = (node: unknown, type: unknown): { props: Record<string, never> } | undefined => {
      if (Array.isArray(node)) return node.map((n) => find(n, type)).find(Boolean);
      if (!node || typeof node !== "object" || !("props" in node)) return undefined;
      const el = node as unknown as { type: unknown; props: Record<string, never> };
      return el.type === type ? el : find(el.props.children, type);
    };
    const settle = async (m: { rerender(): unknown }) => {
      for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 10));
      m.rerender();
    };

    const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
    AppRouterContext._currentValue = { push: () => undefined, refresh: () => undefined };
    const m = mount(Player, props as never, { intl: "en" });
    const film = find(m.tree, WorkbookVideo)!.props as unknown as { startAt: number; onPosition(s: number): void; onRead(): void };
    assert.equal(film.startAt, 40);
    film.onPosition(75);
    film.onRead();
    await settle(m);
    assert.ok(hostElements(m.tree).some((e) => e.type === "article" && (e.props as { id?: string; tabIndex?: number }).id === "wb-story" && (e.props as { tabIndex?: number }).tabIndex === -1), "the reading is on screen and can take focus");
    const { rows } = await c.query(`SELECT parts, resume FROM workbook_progress WHERE enrolment_id = $1`, [her.enrolment]);
    assert.deepEqual(rows[0].resume, { part: "read", video: { [media]: 75 } });
    assert.deepEqual(rows[0].parts, [], "watching ticks nothing");

    // Read only, as the preview is: it plays, and nothing is kept.
    const look = mount(Player, { ...props, editAnswers: false, editNotes: false, initial: { answers: {}, parts: [], attempt: 1, revision: 0 }, watermark: undefined } as never, { intl: "en" });
    const shown = find(look.tree, WorkbookVideo)!.props as unknown as { onPosition?: unknown; watermark?: string };
    assert.equal(shown.onPosition, undefined);
    assert.equal(openingTags(await render(withAppRouter(h(Player, { ...props, editAnswers: false, editNotes: false } as never))), "video").length, 1);
    m.unmount();
    look.unmount();
  });
});
