// The participant's workbook pages (spec 174, WP 2.1): /programmes/learn,
// .../[module], .../[module]/[activity] and /programmes/notes -- the real pages
// and form actions against Postgres. Every page starts from the signed-in
// login: nothing in an address or a form names a person, and a marker word of
// one participant's private text must not reach another's pages.
// All text here is invented.

import { stubSupabaseServer, request, resetRequest, render, withAppRouter, decodeEntities, elements, attr, openingTags } from "./_ui.js";
import { signIn, outcome, closeAppDb, form, type TestUser } from "./_server-actions.js";
import { test, after, beforeEach } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { needsDatabase, withClient } from "./_harness.js";
import { appDb } from "./_review-world.js";
import { answersOf, definition, daysFromNow, workbookWorld, type Person, type Workbook, type DonePolicy } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
});

const PAGES = "../../apps/web/src/app/(authenticated)/programmes";
const homePage = () => import(`${PAGES}/learn/page.tsx`);
const modulePage = () => import(`${PAGES}/learn/[module]/page.tsx`);
const activityPage = () => import(`${PAGES}/learn/[module]/[activity]/page.tsx`);
const notesPage = () => import(`${PAGES}/notes/page.tsx`);
const actions = () => import(`${PAGES}/learn/actions.ts`);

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

const as = (p: Person): TestUser => ({ id: p.user, role: "member" });
const codes = async (c: Client, w: Workbook) =>
  (
    await c.query(`SELECT m.code AS module, a.code AS activity FROM workbook_activities a JOIN workbook_modules m ON m.id = a.module_id WHERE a.id = $1`, [w.activity])
  ).rows[0] as { module: string; activity: string };

async function view(who: TestUser | null, load: () => Promise<unknown>) {
  signIn(who);
  return outcome(async () => render(withAppRouter(await (load as () => Promise<React.ReactElement>)())));
}
const html = (r: Awaited<ReturnType<typeof view>>) => {
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return String((r as { value: unknown }).value);
};
const text = (h: string) => decodeEntities(h.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const home = async (who: TestUser) => html(await view(who, async () => (await homePage()).default()));
const moduleOf = (who: TestUser | null, module: string) => view(who, async () => (await modulePage()).default({ params: Promise.resolve({ module }) }));
const activityOf = (who: TestUser | null, at: { module: string; activity: string }, sp: Query = {}) =>
  view(who, async () => (await activityPage()).default({ params: Promise.resolve(at), searchParams: Promise.resolve(sp) }));
const notes = async (who: TestUser) => html(await view(who, async () => (await notesPage()).default()));

/** The page's element tree, to read what is handed to the client component. */
async function tree(who: TestUser, at: { module: string; activity: string }, sp: Query = {}) {
  signIn(who);
  // Next's own modules are circular through "default" (an element's type may be one).
  return JSON.stringify(await (await activityPage()).default({ params: Promise.resolve(at), searchParams: Promise.resolve(sp) }), (k, v) => (k === "default" ? undefined : v));
}

/** An activity whose last part only explains, so that "check" is on it: the pilot's shape. */
const three = (media: string[] = []) => {
  const d = definition(media);
  d.parts.push({ id: "send", title: { en: "Check and submit" }, blocks: [{ id: "send-intro", type: "text", body: { en: "Invented closing words." } } as never] });
  return d;
};
async function released(x: World, policy: DonePolicy = "submit", def: unknown = three(), opts: Parameters<World["release"]>[3] & { media?: string[] } = {}): Promise<Workbook> {
  const activity = await x.activity(policy);
  const version = await x.version(activity, { definition: def, media: opts.media });
  return { activity, version, cohort: opts.cohort ?? x.cohort, policy, ...(await x.release(activity, version, policy, opts)) };
}
const FILLED = { pick: ["no"], why: "Invented reason marker-why" };

// ── who may see anything ────────────────────────────────────────────────────

test("signed out, and logins without a participant record, get nothing from the pages or the actions", { skip }, () =>
  inWorld("wbp-roles", async (x, c) => {
    const w = await released(x);
    const at = await codes(c, w);
    const out = await activityOf(null, at);
    assert.equal(out.kind, "redirect");
    assert.match((out as { location: string }).location, /^\/login/);

    signIn(null);
    const input = { activityId: w.activity, versionId: w.version, baseRevision: 0, answers: { why: "x" }, base: {} };
    assert.deepEqual(await (await actions()).saveAnswersAction(input), { ok: false, error: "signed_out" });

    for (const role of ["teacher", "mentor", "observer", "programme_admin", "super_admin", "member"]) {
      const who = { id: await x.f.user(role, `${role}-no-record`), role };
      assert.equal((await view(who, async () => (await homePage()).default())).kind, "notFound", `${role}: home`);
      assert.equal((await moduleOf(who, at.module)).kind, "notFound", `${role}: module`);
      assert.equal((await activityOf(who, at)).kind, "notFound", `${role}: activity`);
      assert.equal((await view(who, async () => (await notesPage()).default())).kind, "notFound", `${role}: notes`);
      signIn(who);
      assert.deepEqual(await (await actions()).saveAnswersAction(input), { ok: false, error: "not_found" }, `${role}: save`);
    }

    // A participant of a cohort that was not given the activity.
    const other = await x.person("other", { cohortId: await x.newCohort("other") });
    assert.equal((await activityOf(as(other), at)).kind, "notFound");
    assert.equal((await moduleOf(as(other), at.module)).kind, "notFound");
    assert.doesNotMatch(text(await home(as(other))), /Invented activity/);
    // An enrolment id that is not hers picks nothing.
    const me = await x.person("me");
    assert.equal((await activityOf(as(me), at, { enrolment: other.enrolment })).kind, "notFound");
  }));

// ── home and module ─────────────────────────────────────────────────────────

test("home and module list what she has, with codes in the address, counts in words and no score", { skip }, () =>
  inWorld("wbp-home", async (x, c) => {
    const w = await released(x, "submit", three(), { dueOn: "2027-01-15" });
    const later = await released(x, "submit", three(), { opensAt: daysFromNow(3) });
    const [at, next] = [await codes(c, w), await codes(c, later)];
    const me = await x.person("me");

    const h = await home(as(me));
    const href = `/programmes/learn/${at.module}/${at.activity}?enrolment=${me.enrolment}`;
    assert.ok(openingTags(h, "a").some((a) => attr(a, "href") === href), `home links ${href}`);
    assert.match(text(h), /0 of 2 required done/);
    assert.match(text(h), /Not started/);
    assert.match(text(h), /Required/);
    assert.match(text(h), /Due 15 Jan 2027/);
    assert.match(text(h), /Not open yet/);
    assert.match(text(h), /Opens /);
    assert.ok(openingTags(h, "a").some((a) => attr(a, "href") === "/programmes/notes"), "a way to the notes");
    assert.doesNotMatch(text(h), /%|score|your style is/i);
    for (const id of [w.activity, w.version, later.activity]) assert.ok(!openingTags(h, "a").some((a) => (attr(a, "href") ?? "").includes(id)), "no activity id in an address");

    const m = html(await moduleOf(as(me), at.module));
    assert.ok(openingTags(m, "a").some((a) => attr(a, "href") === href));
    assert.equal((await moduleOf(as(me), "nope")).kind, "notFound");

    // Not open yet: its title and date, nothing of it.
    const n = text(html(await activityOf(as(me), next, { enrolment: me.enrolment })));
    assert.match(n, /Invented activity/);
    assert.match(n, /This activity opens on /);
    assert.doesNotMatch(n, /Invented introduction|Invented purpose/);
  }));

// ── starting ────────────────────────────────────────────────────────────────

test("looking writes nothing; Start starts it, and only for her own activity", { skip }, () =>
  inWorld("wbp-start", async (x, c) => {
    const w = await released(x);
    const at = await codes(c, w);
    const me = await x.person("me");
    const count = async () => (await c.query(`SELECT count(*)::int AS n FROM workbook_progress WHERE enrolment_id = $1`, [me.enrolment])).rows[0].n;

    const before = html(await activityOf(as(me), at));
    assert.match(text(before), /Start/);
    assert.match(text(before), /Invented purpose/);
    assert.doesNotMatch(before, /<textarea/);
    assert.equal(await count(), 0);

    const fields = { activityId: w.activity, versionId: w.version, enrolmentId: me.enrolment, module: at.module, activity: at.activity };
    const rival = await x.person("rival");
    signIn(as(rival));
    await outcome(async () => (await actions()).startAction(form(fields)));
    assert.equal(await count(), 0, "another login cannot start hers");

    signIn(as(me));
    const done = await outcome(async () => (await actions()).startAction(form(fields)));
    assert.deepEqual(done, { kind: "redirect", location: `/programmes/learn/${at.module}/${at.activity}?enrolment=${me.enrolment}` });
    assert.equal(await count(), 1);
    assert.match(text(html(await activityOf(as(me), at))), /Part 1 of 3/);

    // A code that would leave the site stays a path on it.
    signIn(as(me));
    const odd = await outcome(async () => (await actions()).startAction(form({ ...fields, module: "//evil.test", activity: "?x=1" })));
    assert.match((odd as { location: string }).location, /^\/programmes\/learn\/%2F%2Fevil\.test\/%3Fx%3D1/);
  }));

// ── the states of one activity ──────────────────────────────────────────────

test("stopped and completed are read only; withdrawn and not completed show her own work and none of the content", { skip }, () =>
  inWorld("wbp-read", async (x, c) => {
    const w = await released(x);
    const at = await codes(c, w);
    const make = async (name: string) => {
      const p = await x.person(name);
      await x.start(p, w);
      await x.draft(p, w, FILLED);
      await x.note(p, w, `Invented private note of ${name}`);
      return p;
    };
    const done = await make("done");
    await x.setStatus(done, "completed");
    const completed = html(await activityOf(as(done), at));
    assert.match(text(completed), /Your programme is complete/);
    assert.match(text(completed), /Invented introduction/);
    assert.doesNotMatch(completed, /<textarea/);

    for (const status of ["withdrawn", "not_completed"] as const) {
      const gone = await make(status.replace("_", "-"));
      await x.setStatus(gone, status);
      const h = text(html(await activityOf(as(gone), at)));
      assert.match(h, /You are no longer in this programme/, status);
      assert.match(h, /Say why/);
      assert.match(h, /Invented reason marker-why/);
      assert.match(h, /Invented private note of/);
      assert.doesNotMatch(h, /Invented introduction|Invented closing words|Invented purpose/, `${status}: none of the content`);
    }

    const open = await make("open");
    await x.stop(w);
    const stopped = html(await activityOf(as(open), at));
    assert.match(text(stopped), /This activity was stopped/);
    assert.doesNotMatch(stopped, /<textarea(?![^>]*wb-own-note)/);
    assert.doesNotMatch(stopped, />Submit</);
  }));

test("changes requested shows the feedback above the answers with Revise; rejected says Not accepted", { skip }, () =>
  inWorld("wbp-review", async (x, c) => {
    const w = await released(x, "approve");
    const at = await codes(c, w);
    const decided = async (name: string, status: string) => {
      const p = await x.person(name);
      await x.start(p, w);
      const id = await x.draft(p, w, FILLED);
      await x.submit(p, id);
      await c.query(`UPDATE assignment_submissions SET status = $2, decided_at = now(), feedback = 'Invented <i>words</i> from the reviewer' WHERE id = $1`, [id, status]);
      return p;
    };
    const back = await decided("back", "changes_requested");
    const h = html(await activityOf(as(back), at));
    assert.match(text(h), /Changes requested/);
    assert.match(text(h), />?\s*Revise/);
    assert.match(h, /Invented &lt;i&gt;words&lt;\/i&gt; from the reviewer/);
    assert.ok(h.indexOf("from the reviewer") < h.indexOf("Part 1 of"), "feedback comes before the activity");

    signIn(as(back));
    await outcome(async () =>
      (await actions()).startAction(form({ activityId: w.activity, versionId: w.version, enrolmentId: back.enrolment, module: at.module, activity: at.activity })),
    );
    const revised = text(html(await activityOf(as(back), at)));
    assert.match(revised, /Invented .*words.* from the reviewer/, "the feedback stays while she revises");
    assert.match(revised, /Saved/);

    const no = await decided("no", "rejected");
    const r = text(html(await activityOf(as(no), at)));
    assert.match(r, /Not accepted/);
    assert.match(r, /from the reviewer/);
    assert.doesNotMatch(r, /Revise/);
  }));

test("the check page: every answer beside its question, the missing named, who can read, the consent link, no reviewer line without review", { skip }, () =>
  inWorld("wbp-check", async (x, c) => {
    const onCheck = async (policy: DonePolicy, consent: boolean, answers: unknown) => {
      const w = await released(x, policy);
      const p = await x.person(`p${policy}${consent}`);
      if (consent) await x.consent(p);
      await x.start(p, w, { resume: JSON.stringify({ part: "send" }) });
      await x.draft(p, w, answers);
      return html(await activityOf(as(p), await codes(c, w)));
    };
    const h = text(await onCheck("submit", true, { why: "Invented reason marker-why" }));
    assert.match(h, /Part 3 of 3/);
    assert.match(h, /Check and submit/);
    assert.match(h, /Say why .*Invented reason marker-why/);
    assert.match(h, /Pick one .*Not answered yet/);
    assert.match(h, /Answer: Pick one/);
    assert.match(h, /These people can read your submitted answers: GML programme administrators and GML super administrators, and the trainers who review for your cohort\./);
    assert.match(h, /The consent form you signed says GML may also share your work with the Department of School Education and the DIETs\. Your private notes and unfinished answers are not included\./);
    assert.doesNotMatch(h, /Your consent form is needed/);
    assert.match(h, /Submit/);

    const review = await onCheck("approve", false, FILLED);
    assert.match(text(review), /GML super administrators, and the trainers who review for your cohort\./);
    assert.match(text(review), /Your consent form is needed/);
    assert.ok(openingTags(review, "a").some((a) => attr(a, "href") === "/programmes/consent"));
  }));

test("a withdrawn reading is not sent to the browser, and definition text is never HTML", { skip }, () =>
  inWorld("wbp-media", async (x, c) => {
    const media = await x.media();
    const d = definition();
    d.parts[0]!.title.en = "Start <img src=x onerror=alert(1)>";
    d.parts[0]!.blocks[0] = {
      id: "intro",
      type: "reading",
      title: { en: "Invented reading" },
      mediaId: media,
      sections: [{ paragraphs: [{ en: "marker-withdrawn <script>alert(1)</script>" }] }],
    } as never;
    const w = await released(x, "submit", d, { media: [media] });
    const at = await codes(c, w);
    const me = await x.person("me");
    await x.start(me, w);

    const live = html(await activityOf(as(me), at));
    assert.match(live, /marker-withdrawn &lt;script&gt;/);
    assert.doesNotMatch(live, /<script|<img/);

    await c.query(`UPDATE learning_media SET rights_status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'Invented' WHERE id = $1`, [media]);
    assert.match(text(html(await activityOf(as(me), at))), /This item is no longer available \(withdrawn /);
    assert.doesNotMatch(await tree(as(me), at), /marker-withdrawn/, "nothing of the text reaches the client");
  }));

test("content is English with lang and a notice until its language is reviewed", { skip }, () =>
  inWorld("wbp-lang", async (x, c) => {
    const d = definition();
    (d.parts[0]!.title as { hi?: string }).hi = "आरंभ marker";
    const make = async (reviewed: string[]) => {
      const w = await released(x, "submit", { ...d, ...(reviewed.length ? { reviewed } : {}) });
      const p = await x.person(`lang${reviewed.length}`);
      await x.start(p, w);
      request.locale = "hi";
      return html(await activityOf(as(p), await codes(c, w)));
    };
    const english = await make([]);
    assert.doesNotMatch(english, /आरंभ marker/);
    assert.match(english, /lang="en"[^>]*>Start</);
    assert.match(english, /data-english/);
    const hindi = await make(["hi"]);
    assert.match(hindi, /आरंभ marker/);
    request.locale = "bo";
    const me = await x.person("bo");
    assert.match(text(await home(as(me))), /[ༀ-࿿]/);
  }));

test("a newer version is offered, previewed and moved to only when she says so", { skip }, () =>
  inWorld("wbp-move", async (x, c) => {
    const w = await released(x);
    const at = await codes(c, w);
    const me = await x.person("me");
    await x.start(me, w);
    await x.draft(me, w, FILLED);
    const d = three();
    d.parts[1]!.blocks = d.parts[1]!.blocks.filter((b) => (b as { id: string }).id !== "why");
    const newer = await x.version(w.activity, { definition: d });
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, newer]);
    const on = async () => (await c.query(`SELECT version_id FROM workbook_progress WHERE enrolment_id = $1`, [me.enrolment])).rows[0].version_id;

    const h = html(await activityOf(as(me), at));
    assert.match(text(h), /A newer version of this activity is available/);
    const preview = text(html(await activityOf(as(me), at, { move: "1" })));
    assert.match(preview, /These do not fit/);
    assert.match(preview, /Say why/);
    assert.equal(await on(), w.version, "a preview moves nothing");

    signIn(as(me));
    await outcome(async () =>
      (await actions()).moveAction(form({ activityId: w.activity, toVersionId: newer, enrolmentId: me.enrolment, module: at.module, activity: at.activity })),
    );
    assert.equal(await on(), newer);
    assert.doesNotMatch(text(html(await activityOf(as(me), at))), /A newer version/);
  }));

// ── privacy and the notes page ──────────────────────────────────────────────

test("her notes and saved copies are on her pages and on nobody else's", { skip }, () =>
  inWorld("wbp-private", async (x, c) => {
    const w = await released(x);
    const at = await codes(c, w);
    const me = await x.person("me");
    const rival = await x.person("rival");
    for (const p of [me, rival]) await x.start(p, w);
    await x.note(me, w, "marker-note-mine <b>x</b>");
    await x.savedCopy(me, w, { why: "marker-copy-mine", pick: ["yes"] });
    await x.draft(me, w, { why: "marker-draft-mine" });

    const mine = await notes(as(me));
    assert.match(mine, /marker-note-mine &lt;b&gt;x&lt;\/b&gt;/);
    const said = text(mine);
    assert.match(said, /Only you can see this\. GML staff have no screen, report or download that shows it\./);
    assert.match(said, /For yourself/, "beside its question");
    assert.match(said, /Invented module/);
    assert.match(said, /marker-copy-mine/);
    assert.match(said, /Say why/);
    assert.match(said, /Changed in two places/);
    assert.match(said, /Yes/, "a chosen option by its words");
    assert.ok(elements(mine, "button").some((b) => b.text === "Delete"));

    const theirs = [
      await notes(as(rival)),
      await home(as(rival)),
      html(await moduleOf(as(rival), at.module)),
      html(await activityOf(as(rival), at)),
      await tree(as(rival), at),
    ].join("");
    assert.doesNotMatch(theirs, /marker-note-mine|marker-copy-mine|marker-draft-mine/);
    assert.match(text(await notes(as(rival))), /You have not written any notes yet/);

    // Deleting is hers alone.
    const note = (await c.query(`SELECT id, revision FROM workbook_notes WHERE user_id = $1`, [me.user])).rows[0];
    signIn(as(rival));
    assert.deepEqual(await (await actions()).deleteNoteAction({ id: note.id, baseRevision: note.revision }), { ok: false, error: "not_found" });
    signIn(as(me));
    assert.equal((await (await actions()).deleteNoteAction({ id: note.id, baseRevision: note.revision })).ok, true);
    assert.doesNotMatch(await notes(as(me)), /marker-note-mine/);
  }));

// ── second round (FIX-2.1) ──────────────────────────────────────────────────

const hrefs = (h: string) => openingTags(h, "a").map((a) => decodeEntities(attr(a, "href") ?? ""));
const titled = (title: string) => {
  const d = three();
  d.title.en = title;
  return d;
};

test("the module page has the outcomes and the session groups; the home stays one list", { skip }, () =>
  inWorld("wbp-groups", async (x, c) => {
    await c.query(`UPDATE workbook_modules SET content = jsonb_set(content, '{outcomes}', '[{"en":"Invented outcome one"}]') WHERE id = $1`, [x.module]);
    const made: Workbook[] = [];
    for (const [title, phase] of [["Invented after", "after"], ["Invented loose", null], ["Invented before", "before"]] as const) {
      const w = await released(x, "submit", titled(title));
      await c.query(`UPDATE workbook_releases SET session_phase = $2 WHERE id = $1`, [w.release, phase]);
      made.push(w);
    }
    const me = await x.person("me");
    const at = await codes(c, made[0]!);
    const said = text(html(await moduleOf(as(me), at.module)));
    assert.match(said, /Learning outcomes Invented outcome one/);
    assert.match(said, /Before the session Invented before.*After the session Invented after.*Invented loose/);
    assert.doesNotMatch(said, /In the session/, "an empty group is left out");
    const list = await home(as(me));
    const flat = text(list);
    // Each line names its phase (cycle 1, P2); the home still has no heading for a phase.
    assert.doesNotMatch(list, />(Before|In|After) the session</);
    assert.match(flat, /Invented after.*Invented loose.*Invented before/);
    // Home and the task list keep that order: not by title, and a due date comes first.
    const { myTasks } = await import("../../apps/web/src/lib/programmes/assignments.ts");
    for (const [i, title] of ["C", "B", "A"].entries()) await c.query(`UPDATE assignments SET title = $2 WHERE id = $1`, [made[i]!.assignment, title]);
    const listed = async () => (await myTasks(appDb(), me.user)).flatMap((e) => e.tasks).map((k) => k.title).join("");
    assert.equal(await listed(), "CBA");
    const dated = await released(x, "submit", titled("Invented dated"), { dueOn: "2027-01-05" });
    await c.query(`UPDATE assignments SET title = 'D' WHERE id = $1`, [dated.assignment]);
    assert.equal(await listed(), "DCBA");
  }));

test("after handing in: Submission received with the date, and the next activity", { skip }, () =>
  inWorld("wbp-sent", async (x, c) => {
    const first = await released(x);
    const second = await released(x, "submit", titled("Invented second"));
    const tap = await released(x, "confirm");
    const me = await x.person("me");
    await x.consent(me);
    for (const w of [first, tap]) await x.start(me, w, w === tap ? { done_at: new Date().toISOString() } : {});
    await x.submit(me, await x.draft(me, first, FILLED));
    const at = await codes(c, first);
    const h = html(await activityOf(as(me), at));
    assert.match(text(h), /Submission received, .*\d{4}/);
    const next = await codes(c, second);
    assert.ok(hrefs(h).includes(`/programmes/learn/${next.module}/${next.activity}?enrolment=${me.enrolment}`), "a way to the next activity");
    assert.match(text(h), /Next activity Invented second/);

    // Only a private box can still be written, so a task without one is no longer "Saved".
    const plain = three();
    plain.parts = plain.parts.map((p) => ({ ...p, blocks: p.blocks.filter((b) => b.type !== "note") }));
    const bare = await released(x, "submit", plain);
    await x.start(me, bare);
    await x.submit(me, await x.draft(me, bare, FILLED));
    assert.match(await tree(as(me), at), /"editNotes":true/);
    const read = await tree(as(me), await codes(c, bare));
    assert.match(read, /"editAnswers":false/);
    assert.match(read, /"editNotes":false/);

    const done = text(html(await activityOf(as(me), await codes(c, tap))));
    assert.match(done, /You marked this as done on .*\d{4}/);
    assert.doesNotMatch(done, /Submission received/, "nothing was handed in");
  }));

test("a saved copy names a choice by the words of its own version, never by an id", { skip }, () =>
  inWorld("wbp-options", async (x, c) => {
    const w = await released(x);
    const d = three();
    (d.parts[1]!.blocks[0] as unknown as { options: unknown[] }).options.push({ id: "perhaps-id", label: { en: "Invented older option" } });
    const older = await x.version(w.activity, { definition: d });
    const me = await x.person("me");
    await x.start(me, w);
    await x.savedCopy(me, w, { pick: ["perhaps-id"] }, { version_id: older });
    await x.savedCopy(me, w, { pick: ["vanished-id"] });
    const said = text(await notes(as(me)));
    assert.match(said, /Invented older option/);
    assert.match(said, /a choice that no longer exists/);
    assert.doesNotMatch(said, /perhaps-id|vanished-id/);
  }));

test("an unknown error code in the address gets the general sentence", { skip }, () =>
  inWorld("wbp-error", async (x, c) => {
    const w = await released(x);
    const me = await x.person("me");
    const at = await codes(c, w);
    const bad = text(html(await activityOf(as(me), at, { error: "marker-bogus" })));
    assert.match(bad, /That did not work\. Please try again\./);
    assert.doesNotMatch(bad, /marker-bogus/);
    assert.match(text(html(await activityOf(as(me), at, { error: "closed" }))), /This activity is closed to changes\./);
    assert.doesNotMatch(text(html(await activityOf(as(me), at))), /That did not work/);
  }));

test("an answer to a question neither version here has is shown as an earlier question, with its text", { skip }, () =>
  inWorld("wbp-earlier", async (x, c) => {
    const d = three();
    d.parts[1]!.blocks.push({ id: "old-q-id", type: "longText", label: { en: "Invented old question" }, required: false } as never);
    const w = await released(x, "approve", d);
    const at = await codes(c, w);
    const me = await x.person("me");
    const between = await x.version(w.activity, { definition: three() });
    const latest = await x.version(w.activity, { definition: titled("Invented latest") });
    await x.start(me, w, { version_id: between });
    const sent = await x.draft(me, w, { ...answersOf("Invented"), "old-q-id": "marker-earlier" });
    await x.submit(me, sent);
    await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), feedback = 'Invented' WHERE id = $1`, [sent]);
    await c.query(`UPDATE workbook_releases SET version_id = $2 WHERE id = $1`, [w.release, latest]);
    const said = text(html(await activityOf(as(me), at, { move: "1" })));
    assert.match(said, /These do not fit.*An earlier question: marker-earlier/);
    assert.doesNotMatch(said, /old-q-id/);
  }));

// ── one line of labels, and due dates that lock nothing (cycle 1, P2) ───────

test("Home, the module list and the task page name module, activity, phase and minutes in one line", { skip }, () =>
  inWorld("wbp-labels", async (x, c) => {
    const tag = x.t.slice(-4).replace(/\D/g, "") || "1";
    const module = `M9${tag}`;
    await c.query(`UPDATE workbook_modules SET code = $2 WHERE id = $1`, [x.module, module]);
    const make = async (code: string, phase: string) => {
      const activity = await x.activity("submit", { code: `${module}-${code}`, minutes: 10 });
      const version = await x.version(activity, { definition: three() });
      const w = { activity, version, cohort: x.cohort, policy: "submit" as const, ...(await x.release(activity, version, "submit")) };
      await c.query(`UPDATE workbook_releases SET session_phase = $2 WHERE id = $1`, [w.release, phase]);
      return w;
    };
    const fourth = await make("A04", "before");
    // A code with a letter after its number names no activity of its own: its title says what it follows.
    const after = await make("A13R", "after");
    const me = await x.person("me");
    const line = `Module 9${tag} · Activity 4 · Before the session · About 10 minutes`;
    const other = `Module 9${tag} · After the session · About 10 minutes`;

    const h = text(await home(as(me)));
    assert.ok(h.includes(line), h);
    assert.ok(h.includes(other) && !h.includes("Activity 13"), h);
    const m = text(html(await moduleOf(as(me), module)));
    assert.ok(m.includes(line) && m.includes(other), m);
    const task = text(html(await activityOf(as(me), { module, activity: `${module}-A04` })));
    assert.ok(task.includes(line), task);
    const { WorkbookCard } = await import("../../apps/web/src/app/(authenticated)/programmes/WorkbookCard.tsx");
    signIn(as(me));
    const card = text(await render(withAppRouter((await WorkbookCard({ userId: me.user })) as React.ReactElement)));
    assert.ok(card.includes(line), card);
    assert.ok(fourth.release && after.release);
  }));

test("a due date is information only: after it, work is still saved and submitted", { skip }, () =>
  inWorld("wbp-due", async (x, c) => {
    const w = await released(x, "submit", three(), { opensAt: daysFromNow(-10), dueOn: "2026-01-05" });
    const me = await x.person("me");
    await x.consent(me);
    await x.start(me, w);
    const { saveAnswers } = await import("../../apps/web/src/lib/workbook/draft.ts");
    const { submitWorkbookAttempt } = await import("../../apps/web/src/lib/workbook/submit.ts");
    const db = appDb() as never;
    const saved = await saveAnswers(db, me.user, { activityId: w.activity, versionId: w.version, baseRevision: 0, answers: FILLED, base: {} });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const sent = await submitWorkbookAttempt(db, { id: me.user, role: "member" }, { activityId: w.activity, versionId: w.version, attempt: 1, baseRevision: (saved as { revision: number }).revision, submitKey: randomUUID(), shown: FILLED });
    assert.equal(sent.ok, true, JSON.stringify(sent));
    assert.match(text(await home(as(me))), /Due 5 Jan 2026/);
  }));
