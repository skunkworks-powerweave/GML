// The workbook's administrator pages, its export, the submitted answers on the two review pages and the trainer's
// reading page (spec 174, WP 2.3): the real pages, actions and route against Postgres. Marker words stand for a
// participant's private note, saved copy and unsent draft, which no page or file here may carry. All text is invented.

import { stubSupabaseServer, request, resetRequest, render, withAppRouter, decodeEntities, openingTags, attr, elements } from "./_ui.js";
import { signIn, outcome, closeAppDb, form, type TestUser } from "./_server-actions.js";
import { withRowFault } from "./_fake_gotrue.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { answersOf, ASCEND, daysFromNow, definition, workbookWorld, type Person, type Workbook } from "./_workbook-world.js";
import { hrefForEntity } from "../../apps/web/src/app/(authenticated)/inbox/links.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
  delete process.env.WORKBOOK_TRAINER_ACCESS;
});

const APP = "../../apps/web/src/app";
const BASE = `${APP}/(authenticated)/admin/programmes/workbook`;
const URL_BASE = "/admin/programmes/workbook";

type World = Awaited<ReturnType<typeof workbookWorld>>;
type Query = Record<string, string>;
const inWorld = (label: string, body: (x: World, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, c);
    } finally {
      await x.finish();
    }
  });

const admin = (x: World): TestUser => ({ id: x.admin, role: "programme_admin" });

async function view(who: TestUser | null, load: () => Promise<unknown>) {
  signIn(who);
  return outcome(async () => render(withAppRouter(await (load as () => Promise<React.ReactElement>)())));
}
const html = (r: Awaited<ReturnType<typeof view>>) => {
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
};
const text = (h: string) => decodeEntities(h.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const homePage = (who: TestUser | null, sp: Query = {}) => view(who, async () => (await import(`${BASE}/page.tsx`)).default({ searchParams: Promise.resolve(sp) }));
const activityPage = (who: TestUser | null, activityId: string, sp: Query = {}) =>
  view(who, async () => (await import(`${BASE}/[activityId]/page.tsx`)).default({ params: Promise.resolve({ activityId }), searchParams: Promise.resolve(sp) }));
const mediaPage = (who: TestUser | null, sp: Query = {}) => view(who, async () => (await import(`${BASE}/media/page.tsx`)).default({ searchParams: Promise.resolve(sp) }));
const progressPage = (who: TestUser | null, sp: Query = {}) => view(who, async () => (await import(`${BASE}/progress/page.tsx`)).default({ searchParams: Promise.resolve(sp) }));
const trainerPage = (who: TestUser | null, sp: Query = {}) =>
  view(who, async () => (await import(`${APP}/(authenticated)/programmes/cohort-workbook/page.tsx`)).default({ searchParams: Promise.resolve(sp) }));

const actions = () => import(`${BASE}/actions.ts`);
async function act(who: TestUser | null, name: string, fields: Record<string, string | Blob>) {
  signIn(who);
  const fd = form({});
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return outcome(async () => (await actions())[name](fd));
}
const to = (r: Awaited<ReturnType<typeof act>>) => {
  assert.equal(r.kind, "redirect", JSON.stringify(r));
  return (r as { location: string }).location;
};

async function csv(who: TestUser | null, query = "") {
  signIn(who);
  const { GET } = await import(`${APP}/api/admin/programmes/workbook/export/route.ts`);
  const res: Response = await GET(new Request(`http://test/api/admin/programmes/workbook/export${query}`));
  return { status: res.status, body: await res.text() };
}

/** A cohort's release that was made some days ago, so that what comes now is added to a course under way. */
const underWay = (c: Client, w: Workbook) => c.query(`UPDATE workbook_releases SET created_at = now() - interval '3 days', opens_at = now() - interval '3 days' WHERE id = $1`, [w.release]);
const notices = async (c: Client, ...people: Person[]) =>
  (await c.query(`SELECT user_id, kind, subject, body, entity_type, entity_id FROM notifications WHERE user_id = ANY($1) ORDER BY created_at, subject`, [people.map((p) => p.user)])).rows as {
    user_id: string;
    kind: string;
    subject: string;
    body: string;
    entity_type: string | null;
    entity_id: string | null;
  }[];
const forgetNotices = (c: Client, x: World, people: Person[]) => x.f.defer(`DELETE FROM notifications WHERE user_id = ANY($1)`, [people.map((p) => p.user)]);

/** One participant with something of each private kind on one activity, and one with a sent attempt. */
async function markers(x: World, w: Workbook) {
  const writer = await x.person("writer");
  await x.start(writer, w);
  await x.draft(writer, w, answersOf("marker-draft words"));
  await x.note(writer, w, "marker-note words");
  await x.savedCopy(writer, w, { why: "marker-copy words" });
  const sender = await x.person("sender");
  await x.start(sender, w);
  const sent = await x.draft(sender, w, answersOf("marker-sent words", "no"));
  await x.submit(sender, sent);
  return { writer, sender, sent };
}
const PRIVATE = /marker-(draft|note|copy)/;

// ── who may ─────────────────────────────────────────────────────────────────

test("every page, action and the export refuse every other role and a signed-out request", { skip }, () =>
  inWorld("wba-roles", async (x, c) => {
    const w = await x.workbook("submit");
    const media = await x.media({ rights_status: "pending" });
    const names = [
      "archiveModuleAction",
      "archiveActivityAction",
      "publishAction",
      "releaseAction",
      "updateReleaseAction",
      "useVersionAction",
      "stopAction",
      "reopenAction",
      "exemptAction",
      "removeExemptionAction",
      "confirmPaperAction",
      "removePaperAction",
      "addMediaAction",
      "approveMediaAction",
      "offlineAction",
      "captionsAction",
      "chaptersAction",
      "transcriptAction",
      "withdrawMediaAction",
    ];
    assert.deepEqual(Object.keys(await actions()).filter((k) => k.endsWith("Action")).sort(), [...names].sort(), "every exported action is listed here");
    const fields = { activityId: w.activity, moduleId: x.module, releaseId: w.release, mediaId: media, archived: "yes", kind: "text", title: "Invented", reason: "Invented" };
    const state = async () =>
      (
        await c.query(
          `SELECT (SELECT archived_at FROM workbook_modules WHERE id = $1) AS m, (SELECT archived_at FROM workbook_activities WHERE id = $2) AS a,
                  (SELECT stopped_at FROM workbook_releases WHERE id = $3) AS s, (SELECT rights_status FROM learning_media WHERE id = $4) AS r`,
          [x.module, w.activity, w.release, media],
        )
      ).rows[0];
    const before = await state();

    const pages = [
      () => homePage(null),
      () => activityPage(null, w.activity),
      () => mediaPage(null),
      () => progressPage(null),
    ];
    for (const page of pages) {
      const r = await page();
      assert.equal(r.kind, "redirect");
      assert.match((r as { location: string }).location, /^\/login/);
    }
    for (const name of names) assert.match(to(await act(null, name, fields)), /^\/login/, name);
    assert.equal((await csv(null)).status, 401);

    for (const role of ["teacher", "mentor", "observer", "member"]) {
      const who = { id: await x.f.user(role, `wba-${role}`), role };
      for (const page of [() => homePage(who), () => activityPage(who, w.activity), () => mediaPage(who), () => progressPage(who)]) {
        assert.deepEqual(await page(), { kind: "redirect", location: "/forbidden" }, role);
      }
      for (const name of names) assert.equal(to(await act(who, name, fields)), "/forbidden", `${role}: ${name}`);
      assert.equal((await csv(who)).status, 403, role);
    }
    assert.deepEqual(await state(), before, "nothing was written");

    for (const role of ["programme_admin", "super_admin"]) {
      const who = { id: await x.f.user(role, `wba-ok-${role}`), role };
      for (const page of [() => homePage(who), () => activityPage(who, w.activity), () => mediaPage(who), () => progressPage(who)]) assert.equal((await page()).kind, "returned", role);
    }
    assert.equal((await activityPage(admin(x), randomUUID())).kind, "notFound");
    assert.equal((await activityPage(admin(x), "not-an-id")).kind, "notFound");
  }));

// ── private things ──────────────────────────────────────────────────────────

test("a note, a saved copy and an unsent draft are on no administrator page and in no export", { skip }, () =>
  inWorld("wba-private", async (x, c) => {
    const w = await x.workbook("approve", { dueOn: daysFromNow(-1).slice(0, 10) });
    await markers(x, w);
    await x.version(w.activity, { definition: definition([], "Invented activity two") });
    const q = { cohort: x.cohort };
    const seen = [
      html(await homePage(admin(x))),
      html(await activityPage(admin(x), w.activity)),
      html(await activityPage(admin(x), w.activity, { width: "phone", compare: "2" })),
      html(await activityPage(admin(x), w.activity, { step: "use", release: w.release })),
      html(await mediaPage(admin(x))),
      html(await progressPage(admin(x))),
      html(await progressPage(admin(x), { ...q, styles: w.activity })),
      (await csv(admin(x))).body,
      (await csv(admin(x), `?cohort=${x.cohort}`)).body,
    ];
    for (const page of seen) {
      assert.doesNotMatch(page, PRIVATE);
      // Sent answers are read on the attempt's own page only.
      assert.doesNotMatch(page, /marker-sent/);
    }
    assert.match(seen[5]!, /sender Person/, "the named list is there to have leaked into");
    assert.match(seen[7]!, /writer Person/);
  }));

test("no file behind the administrator pages, reports, exports or figures names the private tables", () => {
  const src = fileURLToPath(new URL("../../apps/web/src/", import.meta.url));
  const under = (p: string): string[] => (statSync(p).isDirectory() ? readdirSync(p).flatMap((f) => under(join(p, f))) : [p]);
  const files = [
    "app/(authenticated)/admin/programmes",
    "app/(authenticated)/approvals",
    "app/(authenticated)/programmes/cohort-workbook",
    "app/api/admin/programmes",
    "components/programmes/SubmissionDetail.tsx",
    "lib/workbook/metrics.ts",
    "lib/workbook/admin-view.ts",
    "lib/programmes/submission.ts",
  ].flatMap((p) => under(join(src, p)));
  assert.ok(files.some((f) => f.endsWith("metrics.ts")) && files.length > 20);
  const banned = /workbook_notes|workbook_saved_copies|workbookNotes|workbookSavedCopies|lib\/workbook\/notes/;
  assert.deepEqual(files.filter((f) => banned.test(readFileSync(f, "utf8"))), []);
});

// ── the activity page ───────────────────────────────────────────────────────

test("home lists modules and activities; an activity shows its problems, publishes what was seen and compares wording", { skip }, () =>
  inWorld("wba-publish", async (x, c) => {
    const activity = await x.activity("submit");
    const broken = definition();
    (broken.parts[1]!.blocks[0] as { options: unknown[] }).options = [];
    const version = await x.version(activity, { definition: broken, publish: false });
    let page = html(await activityPage(admin(x), activity));
    assert.match(page, /data-problems="[1-9]/);
    assert.doesNotMatch(text(page), /Short note on this version/, "no publishing while there are problems");
    assert.match(text(html(await homePage(admin(x)))), /Draft of version 1/);

    await c.query(`UPDATE workbook_activity_versions SET definition = $2 WHERE id = $1`, [version, JSON.stringify(definition())]);
    page = html(await activityPage(admin(x), activity));
    assert.match(text(page), /No problems found/);
    assert.match(text(page), /Invented introduction/, "the player shows the content");
    assert.match(text(page), /Questions and choices .*Pick one .*Yes .*No/);
    assert.match(html(await activityPage(admin(x), activity, { width: "phone" })), /data-preview="phone"/);
    const seen = openingTags(page, "input").find((tag) => attr(tag, "name") === "seen");
    const hash = attr(seen!, "value")!;

    assert.match(to(await act(admin(x), "publishAction", { activityId: activity, seen: "0".repeat(64), note: "Invented note" })), /error=conflict/);
    assert.match(to(await act(admin(x), "publishAction", { activityId: activity, seen: hash, note: "Invented note" })), /notice=published/);
    assert.equal((await c.query(`SELECT published_at IS NOT NULL AS p FROM workbook_activity_versions WHERE id = $1`, [version])).rows[0].p, true);

    await x.version(activity, { definition: definition([], "Invented activity reworded") });
    page = html(await activityPage(admin(x), activity, { compare: "2" }));
    assert.match(text(page), /Wording changes from version 1 to version 2/);
    assert.match(text(page), /title \[en\] Invented activity Invented activity reworded/);
    assert.match(text(page), /Invented note/, "the history keeps the note");
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM workbook_progress WHERE activity_id = $1`, [activity])).rows[0].n, 0, "looking writes nothing");
  }));

test("a release is confirmed with its number of people; a change to a running cohort tells its active and paused people", { skip }, () =>
  inWorld("wba-release", async (x, c) => {
    const first = await x.workbook("submit");
    const activity = await x.activity("submit");
    const version = await x.version(activity);
    const [one, two, gone, left] = [await x.person("one"), await x.person("two"), await x.person("gone"), await x.person("left")];
    await x.setStatus(two, "paused");
    await x.setStatus(gone, "withdrawn");
    await x.setStatus(left, "completed");
    await c.query(`INSERT INTO user_prefs (user_id, ui_language) VALUES ($1, 'hi')`, [two.user]);
    x.f.defer(`DELETE FROM user_prefs WHERE user_id = $1`, [two.user]);
    forgetNotices(c, x, [one, two, gone, left]);
    const ask = { step: "release", cohortId: x.cohort, versionId: version, required: "yes", donePolicy: "approve", opensAt: "", dueOn: "" };
    const post = { activityId: activity, cohortId: x.cohort, versionId: version, required: "yes", donePolicy: "approve" };

    let page = html(await activityPage(admin(x), activity, ask));
    assert.match(page, /data-people="2"/);
    assert.match(text(page), /2 people will receive it/);
    assert.doesNotMatch(text(page), /Participants will read this reason/, "a cohort that has not started needs none");

    await underWay(c, first);
    page = html(await activityPage(admin(x), activity, ask));
    assert.match(text(page), /Participants will read this reason/);
    assert.match(to(await act(admin(x), "releaseAction", post)), /error=reason_required/);
    assert.deepEqual(await notices(c, one, two, gone, left), []);
    assert.match(to(await act(admin(x), "releaseAction", { ...post, reason: "Invented reason for the addition" })), /notice=released/);
    let told = await notices(c, one, two, gone, left);
    assert.deepEqual(told.map((n) => n.user_id).sort(), [one.user, two.user].sort());
    for (const n of told) {
      assert.equal(n.kind, "workbook");
      assert.equal(hrefForEntity(n.entity_type, n.entity_id), "/programmes/learn");
      assert.match(n.body, /Invented reason for the addition/);
    }
    assert.match(told.find((n) => n.user_id === one.user)!.subject, /^Added to your workbook: Invented activity/);
    assert.match(told.find((n) => n.user_id === two.user)!.subject, /कार्यपुस्तिका/);

    const release = (await c.query(`SELECT id FROM workbook_releases WHERE activity_id = $1`, [activity])).rows[0].id as string;
    const change = { activityId: activity, releaseId: release, required: "no", dueOn: "" };
    assert.match(to(await act(admin(x), "updateReleaseAction", change)), /error=reason_required/);
    assert.match(to(await act(admin(x), "updateReleaseAction", { ...change, reason: "Invented reason for optional" })), /notice=updated/);
    told = await notices(c, one);
    assert.equal(told.length, 2);
    assert.ok(told.some((n) => n.subject.startsWith("Now optional:") && n.body.includes("Invented reason for optional")));
    // A due date alone is not what D-17 asks to be told.
    assert.match(to(await act(admin(x), "updateReleaseAction", { activityId: activity, releaseId: release, required: "no", dueOn: daysFromNow(9).slice(0, 10) })), /notice=updated/);
    assert.equal((await notices(c, one)).length, 2);

    assert.match(to(await act(admin(x), "stopAction", { activityId: activity, releaseId: release })), /notice=stopped/);
    assert.match(text(html(await activityPage(admin(x), activity))), /Stopped .*Open again/);
    assert.match(to(await act(admin(x), "reopenAction", { activityId: activity, releaseId: release })), /notice=reopened/);
  }));

test("a change that the cohort cannot be told of is not made", { skip }, () =>
  inWorld("wba-untold", async (x, c) => {
    const first = await x.workbook("submit");
    await underWay(c, first);
    const activity = await x.activity("submit");
    const version = await x.version(activity, { definition: definition([], "Invented untellable title") });
    const one = await x.person("one");
    forgetNotices(c, x, [one]);
    await c.query(`ALTER TABLE notifications ADD CONSTRAINT wp23_refuse CHECK (subject NOT LIKE '%untellable%') NOT VALID`);
    try {
      const r = await act(admin(x), "releaseAction", { activityId: activity, cohortId: x.cohort, versionId: version, required: "yes", donePolicy: "submit", reason: "Invented" }).catch((err: unknown) => err);
      assert.ok(r instanceof Error, "the action fails rather than releasing in silence");
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM workbook_releases WHERE activity_id = $1`, [activity])).rows[0].n, 0);
    } finally {
      await c.query(`ALTER TABLE notifications DROP CONSTRAINT wp23_refuse`);
    }
  }));

test("use version n says the three counts, then moves only the release", { skip }, () =>
  inWorld("wba-use", async (x, c) => {
    const w = await x.workbook("submit");
    const [a, b, d] = [await x.person("a"), await x.person("b"), await x.person("d")];
    await x.start(b, w);
    await x.start(d, w);
    await x.submit(d, await x.draft(d, w));
    const newer = await x.version(w.activity, { definition: definition([], "Invented activity two") });
    assert.ok(a);
    assert.match(text(html(await activityPage(admin(x), w.activity))), /Use version 2 for this cohort/);
    const page = html(await activityPage(admin(x), w.activity, { step: "use", release: w.release }));
    assert.match(page, /data-counts="1,1,1"/);
    assert.match(text(page), /People who have not started will see the new version/);
    assert.equal((await c.query(`SELECT version_id FROM workbook_releases WHERE id = $1`, [w.release])).rows[0].version_id, w.version, "counting moves nothing");
    assert.match(to(await act(admin(x), "useVersionAction", { activityId: w.activity, releaseId: w.release, versionId: newer })), /notice=moved/);
    assert.equal((await c.query(`SELECT version_id FROM workbook_releases WHERE id = $1`, [w.release])).rows[0].version_id, newer);
  }));

// ── media ───────────────────────────────────────────────────────────────────

test("a rights record is added, approved, captioned, given chapters and a transcript, and withdrawn for good", { skip }, () =>
  inWorld("wba-media", async (x, c) => {
    const added = to(await act(admin(x), "addMediaAction", { kind: "text", title: `Invented reading ${x.t}`, videoSubmissionId: "", fileId: "" }));
    const id = new URL(added, "http://x").searchParams.get("id")!;
    x.f.defer(`DELETE FROM learning_media WHERE id = $1`, [id]);
    assert.match(added, /notice=saved/);
    assert.match(to(await act(admin(x), "offlineAction", { mediaId: id, allowed: "yes" })), /error=not_approved/);
    assert.match(to(await act(admin(x), "approveMediaAction", { mediaId: id, attribution: "Invented source", licence: "Invented licence", rightsNote: "" })), /notice=saved/);
    assert.match(to(await act(admin(x), "offlineAction", { mediaId: id, allowed: "yes" })), /notice=saved/);
    assert.match(to(await act(admin(x), "captionsAction", { mediaId: id, language: "en", vtt: "WEBVTT" })), /error=wrong_kind/);

    const file = await x.f.row("files", { bucket: "videos", object_key: `wba/${x.t}.mp4`, mime_type: "video/mp4", kind: "video_original", status: "stored" });
    const video = await x.f.row("video_submissions", { file_id: file, source: "direct", status: "ready", hls_master_key: "wba/master.m3u8", verified_at: new Date().toISOString(), context_type: "generic", submitted_by_user_id: x.admin, duration_sec: 120 });
    const record = await x.media({ kind: "video", video_submission_id: video, title: `Invented video ${x.t}` });
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nInvented caption\n";
    assert.match(to(await act(admin(x), "captionsAction", { mediaId: record, language: "en", vtt: "not captions" })), /error=bad_captions/);
    assert.match(to(await act(admin(x), "captionsAction", { mediaId: record, language: "en", vtt })), /notice=saved/);
    assert.match(to(await act(admin(x), "captionsAction", { mediaId: record, language: "hi", file: new File([vtt], "a.vtt", { type: "text/vtt" }) })), /notice=saved/);
    assert.match(to(await act(admin(x), "chaptersAction", { mediaId: record, chapters: "0:00 Invented opening\n1:05 Invented middle |  | བོད" })), /notice=saved/);
    assert.match(to(await act(admin(x), "chaptersAction", { mediaId: record, chapters: "no time here" })), /error=bad_times/);
    assert.match(to(await act(admin(x), "transcriptAction", { mediaId: record, language: "en", text: "Invented transcript" })), /notice=saved/);
    let page = html(await mediaPage(admin(x), { id: record }));
    assert.match(text(page), /English : 1 line saved .*: 1 line saved .*: 0 lines saved/);
    assert.match(page, /0:00 Invented opening\n1:05 Invented middle \|  \| བོད/);
    assert.match(page, /Invented transcript/);
    // An empty box changes nothing; the tick removes.
    assert.match(to(await act(admin(x), "captionsAction", { mediaId: record, language: "hi", vtt: "" })), /error=bad_captions/);
    assert.match(to(await act(admin(x), "captionsAction", { mediaId: record, language: "hi", vtt: "", remove: "yes" })), /notice=saved/);

    // The preview plays it with its captions, and drops every address of it once it is withdrawn.
    const activity = await x.activity("submit");
    const version = await x.version(activity, { media: [record], definition: definition([record]) });
    const addresses = new RegExp(`/api/media/(playlist/${video}|captions/${record})`);
    assert.match(html(await activityPage(admin(x), activity)), addresses);
    assert.match(to(await act(admin(x), "withdrawMediaAction", { mediaId: record, reason: "" })), /error=reason_required/);
    assert.match(to(await act(admin(x), "withdrawMediaAction", { mediaId: record, reason: "Invented withdrawal reason" })), /notice=saved/);
    page = html(await mediaPage(admin(x), { id: record }));
    assert.match(text(page), /Reason: Invented withdrawal reason/);
    assert.doesNotMatch(text(page), /Approve rights|Stop using this/);

    assert.doesNotMatch(html(await activityPage(admin(x), activity)), addresses);
    // A release that would newly give withdrawn media names it.
    const refused = to(await act(admin(x), "releaseAction", { activityId: activity, cohortId: x.cohort, versionId: version, required: "yes", donePolicy: "submit" }));
    assert.match(refused, /error=media_not_approved/);
    const sp = Object.fromEntries(new URL(refused, "http://x").searchParams);
    assert.match(text(html(await activityPage(admin(x), activity, sp))), new RegExp(`no approved rights: Invented video ${x.t}`));
  }));

// ── progress, export and styles ─────────────────────────────────────────────

const figure = (page: string, activity: string, col: string) => {
  const row = elements(page, "tr").find((r) => attr(r.open, "data-activity") === activity);
  assert.ok(row, `a row for ${activity}`);
  const cell = elements(row.inner, "td").find((d) => attr(d.open, "data-col") === col);
  return attr(cell!.open, "data-of") ?? cell!.text.trim();
};

test("progress shows each person once per activity, filters by district, exempts with a reason and exports what it counted", { skip }, () =>
  inWorld("wba-progress", async (x, c) => {
    const place = await x.place();
    const w = await x.workbook("submit", { dueOn: daysFromNow(-2).slice(0, 10), opensAt: daysFromNow(-9) });
    const risky = await x.person("risky", { profile: place.at(place.zone1) });
    const sent = await x.person("sent", { profile: place.at(place.zone2) });
    await c.query(`UPDATE ascend_participants SET full_name = '=1+1 Invented' WHERE id = $1`, [risky.participant]);
    await x.consent(sent);
    await x.start(sent, w);
    await x.submit(sent, await x.draft(sent, w));

    let page = html(await progressPage(admin(x), { cohort: x.cohort }));
    assert.equal(figure(page, w.activity, "assigned"), "2");
    assert.equal(figure(page, w.activity, "of-completed"), "1/2");
    assert.equal(figure(page, w.activity, "of-submitted"), "1/2");
    assert.equal(figure(page, w.activity, "of-overdue"), "1/2");
    assert.match(page, new RegExp(`/admin/programmes/submissions/`));
    assert.match(page, new RegExp(`/api/admin/programmes/workbook/export\\?cohort=${x.cohort}`));
    page = html(await progressPage(admin(x), { cohort: x.cohort, zone: place.zone2 }));
    assert.equal(figure(page, w.activity, "assigned"), "1");
    assert.equal(figure(page, w.activity, "of-completed"), "1/1");

    const back = to(await act(admin(x), "exemptAction", { cohort: x.cohort, enrolmentId: risky.enrolment, activityId: w.activity, reason: "Invented marker-reason" }));
    assert.match(back, new RegExp(`/progress\\?cohort=${x.cohort}&notice=exempted#people`));
    x.f.defer(`DELETE FROM audit_log WHERE user_id = $1`, [x.admin]);
    page = html(await progressPage(admin(x), { cohort: x.cohort }));
    assert.equal(figure(page, w.activity, "exempt"), "1");
    assert.equal(figure(page, w.activity, "of-completed"), "1/1");

    const file = await csv(admin(x), `?cohort=${x.cohort}`);
    assert.equal(file.status, 200);
    const lines = file.body.replace(/^﻿/, "").trim().split(/\r\n/);
    assert.equal(lines.length, 3);
    assert.equal(lines[0], "enrolment_ref,participant_name,cohort,district,zone,enrolment_status,module_code,activity_code,activity_title,version_no,required,state,submitted_on,due_on,overdue,paper_confirmed_on");
    assert.match(file.body, /"'=1\+1 Invented"|,'=1\+1 Invented,/, "a formula is defused");
    assert.doesNotMatch(file.body, /marker-reason|Invented answer/);
    assert.match(file.body, /,exempt,/);
    const audit = (await c.query(`SELECT metadata FROM audit_log WHERE action = 'workbook.progress_export' AND user_id = $1`, [x.admin])).rows;
    assert.equal(audit.length, 1);
    assert.deepEqual(audit[0].metadata, { rows: 2, filters: { cohort: x.cohort } });
    // No file with names without its audit row.
    const refused = await withRowFault(c, "audit_log", "INSERT", `NEW.action = 'workbook.progress_export' AND NEW.user_id = '${x.admin}'`, () => csv(admin(x), `?cohort=${x.cohort}`));
    assert.equal(refused.status, 503);
    assert.deepEqual(JSON.parse(refused.body), { error: "audit_unavailable" });
    assert.equal((await csv(admin(x), "?cohort=everyone")).status, 400);
    assert.equal((await csv(admin(x), "?Cohort=x")).status, 400);

    assert.match(to(await act(admin(x), "removeExemptionAction", { enrolmentId: risky.enrolment, activityId: w.activity })), /notice=unexempted/);
  }));

test("the style summary is the whole cohort's, whatever else is filtered, with small groups hidden", { skip }, () =>
  inWorld("wba-styles", async (x, c) => {
    const place = await x.place();
    const w = await x.workbook("submit", { dueOn: daysFromNow(-2).slice(0, 10), opensAt: daysFromNow(-9) });
    for (let i = 0; i < 8; i++) {
      const p = await x.person(`s${i}`, { profile: place.at(i ? place.zone1 : place.zone2) });
      await x.consent(p);
      // Sent before the due date: the date is set in the same statement that sends.
      const attempt = await x.draft(p, w, answersOf("Invented", i < 6 ? "yes" : "no"));
      await c.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = now() - interval '3 days', submitted_by_user_id = $2, submit_key = $3 WHERE id = $1`, [attempt, p.user, randomUUID()]);
    }
    const q = { cohort: x.cohort, styles: w.activity };
    const summary = async (sp: Query) => {
      const page = html(await progressPage(admin(x), sp));
      const block = page.slice(page.indexOf("data-styles="));
      return text(`<div ${block.slice(0, block.indexOf("</section>"))}`);
    };
    const whole = await summary(q);
    // 6 and 2: the small group is hidden, and the other with it, or it would be subtracted.
    assert.match(whole, /Pick one .*Yes Not shown No Not shown/);
    assert.doesNotMatch(whole, /\b[268]\b/);
    assert.equal(await summary({ ...q, zone: place.zone2 }), whole);
  }));

// ── the two review pages ────────────────────────────────────────────────────

test("a sent attempt shows each answer beside its question on both detail pages; an unsent one shows none", { skip }, () =>
  inWorld("wba-answers", async (x, c) => {
    const w = await x.workbook("approve");
    const her = await x.person("her");
    await x.consent(her);
    await x.start(her, w);
    const attempt = await x.draft(her, w, answersOf("Invented marker-sent sentence", "no"));
    const adminAttempt = () =>
      view(admin(x), async () => (await import(`${APP}/(authenticated)/admin/programmes/submissions/[id]/page.tsx`)).default({ params: Promise.resolve({ id: attempt }), searchParams: Promise.resolve({}) }));
    const unsent = await adminAttempt();
    if (unsent.kind === "returned") assert.doesNotMatch(String(unsent.value), /marker-sent/);

    // As the application sends it, which also puts it in the approvals queue.
    const conn = await connect();
    try {
      const { submitWorkbookAttempt } = await import("../../apps/web/src/lib/workbook/submit.ts");
      const sent = await submitWorkbookAttempt(drizzle(conn) as never, { id: her.user, role: "member" }, { activityId: w.activity, submitKey: randomUUID(), versionId: w.version, attempt: 1, baseRevision: 0 });
      assert.deepEqual(sent, { ok: true, submissionId: attempt });
    } finally {
      await conn.end();
    }
    forgetNotices(c, x, [her]);
    const approval = (await c.query(`SELECT id FROM approvals WHERE item_type = 'assignment_submission' AND item_id = $1`, [attempt])).rows[0].id as string;
    const queuePage = () => view(admin(x), async () => (await import(`${APP}/(authenticated)/approvals/[id]/page.tsx`)).default({ params: Promise.resolve({ id: approval }) }));
    // A newer version does not change the questions beside her answers.
    const reworded = definition();
    (reworded.parts[1]!.blocks[1] as { label: { en: string } }).label.en = "Say why, reworded later";
    await x.version(w.activity, { definition: reworded });

    for (const load of [adminAttempt, queuePage]) {
      const page = text(html(await load()));
      assert.match(page, /Pick one No Say why Invented marker-sent sentence/);
      assert.doesNotMatch(page, /reworded later|No written answer/);
    }

    const list = async () => html(await progressPage(admin(x), { cohort: x.cohort }));
    assert.ok((await list()).includes(`/admin/programmes/submissions/${attempt}`));
    await x.consent(her, "withdrawn");
    for (const load of [adminAttempt, queuePage]) {
      const page = html(await load());
      assert.match(text(page), /consent no longer stands, so the answers are not shown/);
      assert.doesNotMatch(page, /marker-sent|data-answers/);
    }
    const after = await list();
    assert.ok(!after.includes(attempt), "the list says why instead of linking to it");
    assert.match(text(after), /Pending review.*No valid consent/);
  }));

// ── the trainer's page ──────────────────────────────────────────────────────

test("a trainer reads what her cohort has opened, only with the switch on, and nothing of anybody's work", { skip }, () =>
  inWorld("wba-trainer", async (x, c) => {
    const w = await x.workbook("submit");
    const later = await x.workbook("submit", { opensAt: daysFromNow(5) });
    const elsewhere = await x.workbook("submit", { cohort: await x.newCohort("elsewhere") });
    await markers(x, w);
    const trainer = { id: await x.f.user("member", "wba-trainer"), role: "member" };
    await x.f.row("programme_staff", { user_id: trainer.id, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer" });
    const q = { activity: w.activity, cohort: x.cohort };

    for (const value of [undefined, "off", "true"]) {
      if (value === undefined) delete process.env.WORKBOOK_TRAINER_ACCESS;
      else process.env.WORKBOOK_TRAINER_ACCESS = value;
      assert.equal((await trainerPage(trainer)).kind, "notFound", String(value));
      assert.equal((await trainerPage(trainer, q)).kind, "notFound", String(value));
    }
    process.env.WORKBOOK_TRAINER_ACCESS = "on";
    const signedOut = await trainerPage(null);
    assert.match((signedOut as { location: string }).location, /^\/login/);
    const stranger = { id: await x.f.user("teacher", "wba-stranger"), role: "teacher" };
    assert.equal((await trainerPage(stranger)).kind, "notFound");
    assert.equal((await trainerPage(stranger, q)).kind, "notFound");

    const list = html(await trainerPage(trainer));
    assert.match(list, new RegExp(`activity=${w.activity}`));
    assert.doesNotMatch(list, new RegExp(`activity=(${later.activity}|${elsewhere.activity})`));
    const page = html(await trainerPage(trainer, q));
    assert.match(text(page), /Invented introduction/);
    for (const seen of [list, page]) assert.doesNotMatch(seen, /marker-|writer Person|sender Person|Assigned|Submitted/);
    assert.equal((await trainerPage(trainer, { activity: later.activity, cohort: x.cohort })).kind, "notFound", "not open yet");
    assert.equal((await trainerPage(trainer, { activity: elsewhere.activity, cohort: elsewhere.cohort })).kind, "notFound", "not her cohort");
    assert.equal((await trainerPage(trainer, { activity: "x", cohort: "y" })).kind, "notFound");
    assert.ok(request);
  }));
