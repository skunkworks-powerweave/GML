// The workbook player (spec 174, WP 2.1): what happens to what she types. The
// saver (components/workbook/saver.ts) is driven with a fake server for the
// timing rules and with the real server actions and Postgres for conflicts and
// for Submit; the real Player is mounted and worked through its own handlers.
// All text here is invented.

import { React, render, mount, hostElements, textOf, withAppRouter, openingTags, attr, elements, webRequire, resetRequest, h } from "./_ui.js";
import { signIn, closeAppDb } from "./_server-actions.js";
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import type { Activity } from "../../packages/shared/src/workbook/index.ts";
import { needsDatabase, withClient } from "./_harness.js";
import { definition, workbookWorld, type Person, type Workbook, type DonePolicy } from "./_workbook-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

/** The browser's localStorage, as far as the saver uses it. */
const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  },
});
beforeEach(() => {
  kept.clear();
  resetRequest();
  signIn(null);
});

const saverModule = () => import("../../apps/web/src/components/workbook/saver.ts");
const playerModule = () => import("../../apps/web/src/components/workbook/Player.tsx");
const actions = () => import("../../apps/web/src/app/(authenticated)/programmes/learn/actions.ts");

type SaverModule = Awaited<ReturnType<typeof saverModule>>;
type Setup = ConstructorParameters<SaverModule["Saver"]>[0];
type Send = ConstructorParameters<SaverModule["Saver"]>[1];

const setup = (more: Partial<Setup> = {}): Setup => ({
  userId: "user-1",
  activityId: "activity-1",
  enrolmentId: "enrolment-1",
  versionId: "version-1",
  attempt: 0,
  revision: 0,
  answers: {},
  parts: [],
  fields: ["why", "pick"],
  notes: [],
  ...more,
});

/** A server that records what it is sent and answers as told. */
function fake(answer?: (input: Parameters<Send["answers"]>[0], n: number) => Promise<unknown>) {
  const sent: Parameters<Send["answers"]>[0][] = [];
  const stored: Record<string, unknown> = {};
  const ok = (input: Parameters<Send["answers"]>[0]) => {
    Object.assign(stored, input.answers as object);
    return { ok: true as const, attempt: 1, revision: sent.length, answers: { ...stored } as never, parts: (input.parts ?? []) as string[], resume: {} };
  };
  const send: Send = {
    answers: async (input) => {
      sent.push(structuredClone(input));
      return ((await answer?.(input, sent.length)) ?? ok(input)) as never;
    },
    note: async () => ({ ok: true, id: "n", revision: 1 }),
  };
  return { send, sent, stored };
}

const tick = async (ms: number) => {
  mock.timers.tick(ms);
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
async function withTimers(body: () => Promise<void>) {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    await body();
  } finally {
    mock.timers.reset();
  }
}

// ── the saver: timing and failures ──────────────────────────────────────────

test("it saves after a pause, at most once in 5 seconds while she types, and at once on flush", () =>
  withTimers(async () => {
    const { Saver } = await saverModule();
    const s = fake();
    const saver = new Saver(setup(), s.send, () => undefined);
    assert.equal(saver.state(), "saved");
    saver.change("why", "a");
    assert.equal(saver.state(), "saving");
    assert.equal(s.sent.length, 0);
    await tick(2000);
    assert.equal(s.sent.length, 1);
    assert.deepEqual(s.sent[0]!.answers, { why: "a" });
    assert.deepEqual(s.sent[0]!.base, {}, "what she saw: nothing");
    assert.equal(saver.state(), "saved");
    saver.change("why", "ab");
    await tick(4000);
    assert.equal(s.sent.length, 1, "not within 5 seconds of the last save");
    await tick(1000);
    assert.equal(s.sent.length, 2);
    assert.deepEqual(s.sent[1]!.base, { why: "a" }, "what she saw is sent");
    assert.equal(s.sent[1]!.versionId, "version-1");
    saver.change("why", "abc");
    assert.equal(await saver.flush(), true);
    assert.equal(s.sent.length, 3);
    assert.equal(kept.size, 0, "the device copy goes once the server has it");
  }));

test("private boxes that wait go together in one round, and still at most one round in 5 seconds", () =>
  withTimers(async () => {
    const { Saver } = await saverModule();
    const s = fake();
    const notes: string[] = [];
    const saver = new Saver(
      setup({ notes: ["q-1", "q-2", "q-3"].map((block) => ({ block, body: "", revision: 0 })) }),
      { ...s.send, note: async (input) => (notes.push(`${input.blockId}: ${input.body}`), { ok: true, id: input.id as string, revision: 1 }) },
      () => undefined,
    );
    for (const [k, v] of [["why", "a"], ["q-1", "one"], ["q-2", "two"], ["q-3", "three"]] as const) saver.change(k, v);
    await tick(2000);
    assert.equal(s.sent.length, 1);
    assert.deepEqual(notes, ["q-1: one", "q-2: two", "q-3: three"]);
    assert.equal(saver.state(), "saved", "eight boxes would otherwise say Saving for 40 seconds");
    saver.change("q-1", "one more");
    await tick(4000);
    assert.equal(notes.length, 3, "not within 5 seconds of the last save");
    await tick(1000);
    assert.equal(notes.length, 4);
  }));

test("one request at a time; after a lost reply the same request goes again before newer text", () =>
  withTimers(async () => {
    const { Saver } = await saverModule();
    let release!: () => void;
    const s = fake(async (_, n) => {
      if (n === 1) throw new TypeError("network");
      if (n === 2) await new Promise<void>((r) => (release = r));
      return undefined;
    });
    const saver = new Saver(setup(), s.send, () => undefined);
    saver.change("why", "first");
    await tick(2000);
    assert.equal(saver.state(), "waiting");
    assert.match([...kept.values()].join(), /first/, "kept on the device");
    saver.change("why", "newer");
    await tick(2000);
    assert.equal(s.sent.length, 2);
    assert.deepEqual(s.sent[1], s.sent[0], "the same request again");
    const flushed = saver.flush();
    await tick(10_000);
    assert.equal(s.sent.length, 2, "nothing beside the one in flight");
    release();
    assert.equal(await flushed, true);
    assert.deepEqual(s.sent[2]!.answers, { why: "newer" });
    assert.equal(kept.size, 0);
  }));

test("signed out, closed and a changed version keep the text; an over-long answer is not sent", () =>
  withTimers(async () => {
    const { Saver } = await saverModule();
    let say: unknown = { ok: false, error: "signed_out" };
    const s = fake(async () => say as never);
    const saver = new Saver(setup({ max: { why: 5 } }), s.send, () => undefined);
    saver.change("why", "far too long");
    await tick(10_000);
    assert.equal(s.sent.length, 0, "refused here, never cut");
    assert.equal(saver.state(), "fix");
    saver.change("why", "text");
    assert.equal(await saver.flush(), false);
    assert.equal(saver.trouble, "signed_out");
    assert.equal(saver.values.why, "text");
    say = undefined;
    await tick(60_000);
    assert.equal(saver.state(), "saved", "after she signs in again it goes through");

    for (const error of ["closed", "enrolment_closed", "version_unknown", "not_found", "already_submitted"]) {
      kept.clear();
      const t = fake(async () => ({ ok: false, error }));
      const one = new Saver(setup(), t.send, () => undefined);
      one.change("why", `words for ${error}`);
      assert.equal(await one.flush(), false);
      assert.equal(one.state(), "stopped", error);
      assert.equal(one.trouble, error);
      one.change("why", `more words for ${error}`);
      await tick(120_000);
      assert.equal(t.sent.length, 1, `${error}: it does not keep trying`);
      assert.deepEqual(one.unsent(), [{ block: "why", value: `more words for ${error}` }]);
      assert.match([...kept.values()].join(), new RegExp(`more words for ${error}`));
    }
  }));

test("after a refresh the device copy comes back, and a change made elsewhere is shown beside it", () =>
  withTimers(async () => {
    const { Saver } = await saverModule();
    const lost = fake(async () => {
      throw new TypeError("offline");
    });
    const first = new Saver(setup({ answers: { why: "saved before" } }), lost.send, () => undefined);
    first.change("why", "typed then refreshed");
    first.change("pick", ["yes"]);
    await tick(2000);
    assert.ok([...kept.keys()].every((k) => k.startsWith("gml-form-draft:user-1:wb:")), "keyed by the user, and cleared at sign-out like other drafts");

    // Another user of the same phone is offered nothing.
    const other = new Saver(setup({ userId: "user-2" }), fake().send, () => undefined);
    other.start()();
    assert.equal(other.values.why, undefined);

    const s = fake();
    const again = new Saver(setup({ answers: { why: "saved before" } }), s.send, () => undefined);
    const stop = again.start();
    assert.equal(again.values.why, "typed then refreshed");
    assert.deepEqual(again.values.pick, ["yes"]);
    await again.flush();
    assert.deepEqual(s.sent[0]!.base, { why: "saved before" });
    stop();

    kept.clear();
    const third = new Saver(setup({ answers: { why: "saved before" } }), lost.send, () => undefined);
    third.change("why", "mine");
    const t = fake();
    const elsewhere = new Saver(setup({ answers: { why: "changed elsewhere" } }), t.send, () => undefined);
    const stop2 = elsewhere.start();
    await tick(60_000);
    assert.equal(t.sent.length, 0, "not sent until she chooses");
    assert.equal(elsewhere.state(), "conflict");
    assert.equal(elsewhere.values.why, "mine");
    assert.equal(elsewhere.conflicts.get("why"), "changed elsewhere");
    stop2();
  }));

/** A window that hears events, as far as the saver uses one. */
async function withWindow(body: (w: EventTarget & { reloaded: number; document: EventTarget & { hidden: boolean } }) => Promise<void>) {
  const g = globalThis as Record<string, unknown>;
  const w = Object.assign(new EventTarget(), { reloaded: 0, localStorage: g.localStorage, location: { reload: () => void w.reloaded++ }, document: Object.assign(new EventTarget(), { hidden: false }) });
  g.window = w;
  try {
    await body(w);
  } finally {
    delete g.window;
  }
}

test("signing out while a save is on its way: its answer puts nothing back on the device", () =>
  withTimers(() =>
    withWindow(async () => {
      const { Saver } = await saverModule();
      const { clearAllLocalCopies, COPIES_CLEARED } = await import("../../apps/web/src/components/forms/draft-resilience.ts");
      let arrive = () => {};
      const slow = fake(() => new Promise((done) => (arrive = () => done(undefined))));
      const saver = new Saver(setup(), slow.send, () => undefined);
      const stop = saver.start();
      saver.change("why", "sent");
      await tick(2000);
      saver.change("why", "sent and typed on");
      assert.equal(kept.size, 1);
      const { setItem } = localStorage;
      const written: string[] = [];
      localStorage.setItem = (k) => void written.push(k);
      clearAllLocalCopies();
      localStorage.setItem = setItem;
      assert.deepEqual(written, [COPIES_CLEARED], "the other tabs are told");
      assert.equal(kept.size, 0);
      arrive();
      await tick(1);
      saver.change("why", "typed after signing out");
      assert.equal(slow.sent.length, 1);
      assert.deepEqual([...kept.keys()], []);
      // The sign-out never got through and the page is still hers: the safety copy works again.
      await tick(30_000);
      saver.change("why", "typed on without a network");
      assert.equal(kept.size, 1);
      stop();
    }),
  ));

test("signed out in another tab: this one keeps and sends nothing more, and loads again when somebody comes back to it", () =>
  withTimers(() =>
    withWindow(async (w) => {
      const { Saver } = await saverModule();
      const { COPIES_CLEARED } = await import("../../apps/web/src/components/forms/draft-resilience.ts");
      let arrive = () => {};
      const s = fake(() => new Promise((done) => (arrive = () => done(undefined))));
      const saver = new Saver(setup(), s.send, () => undefined);
      const stop = saver.start();
      saver.change("why", "on its way");
      await tick(2000);
      saver.change("why", "not sent yet");
      const stored = (key: string, newValue: string | null) => w.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));
      // Another tab saved the same field: ordinary work goes on.
      stored([...kept.keys()][0]!, null);
      w.dispatchEvent(new Event("focus"));
      assert.equal(w.reloaded, 0);
      kept.clear();
      stored(COPIES_CLEARED, "1");
      stored(COPIES_CLEARED, null);
      saver.change("why", "typed later");
      arrive();
      await tick(60_000);
      await saver.flush();
      assert.equal(s.sent.length, 1);
      assert.equal(kept.size, 0);
      assert.equal(saver.trouble, "signed_out_elsewhere", "also after the answer that was on its way");
      w.document.hidden = true;
      w.document.dispatchEvent(new Event("visibilitychange"));
      assert.equal(w.reloaded, 0, "going away is not coming back");
      w.document.hidden = false;
      w.document.dispatchEvent(new Event("visibilitychange"));
      w.dispatchEvent(new Event("focus"));
      assert.equal(w.reloaded, 1);
      stop();
    }),
  ));

test("a read-only screen does not send device text, it lists it", () =>
  withTimers(async () => {
    const { Saver } = await saverModule();
    const lost = fake(async () => {
      throw new TypeError("offline");
    });
    new Saver(setup(), lost.send, () => undefined).change("why", "never arrived");
    const s = fake();
    const locked = new Saver(setup({ locked: ["why", "pick"], answers: { why: "what was submitted" } }), s.send, () => undefined);
    const stop = locked.start();
    await tick(60_000);
    assert.equal(locked.values.why, "what was submitted");
    assert.deepEqual(locked.left, [{ block: "why", value: "never arrived" }]);
    assert.equal(s.sent.length, 0);
    locked.forget("why");
    assert.equal(kept.size, 0);
    stop();
  }));

// ── the saver against the real server ───────────────────────────────────────

type World = Awaited<ReturnType<typeof workbookWorld>>;
const inWorld = (label: string, body: (x: World, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, c);
    } finally {
      await x.finish();
    }
  });

const three = () => {
  const d = definition();
  d.parts.push({ id: "send", title: { en: "Check and submit" }, blocks: [{ id: "send-intro", type: "text", body: { en: "Invented closing words." } } as never] });
  return d as unknown as Activity;
};
async function started(x: World, policy: DonePolicy, name: string, def: Activity = three()) {
  const activity = await x.activity(policy);
  const version = await x.version(activity, { definition: def });
  const w: Workbook = { activity, version, cohort: x.cohort, policy, ...(await x.release(activity, version, policy)) };
  const p = await x.person(name);
  await x.consent(p);
  await x.start(p, w);
  signIn({ id: p.user, role: "member" });
  return { w, p, def };
}
const real = async (): Promise<Send> => {
  const a = await actions();
  return { answers: a.saveAnswersAction, note: a.saveNoteAction };
};
const forPerson = (p: Person, w: Workbook, more: Partial<Setup> = {}) =>
  setup({ userId: p.user, activityId: w.activity, enrolmentId: p.enrolment, versionId: w.version, notes: [{ block: "own-note", body: "", revision: 0 }], ...more });
const attempt = async (c: Client, p: Person) =>
  (await c.query(`SELECT status, revision, answers, submit_key FROM assignment_submissions WHERE enrolment_id = $1 ORDER BY attempt`, [p.enrolment])).rows;
const noteRows = async (c: Client, p: Person) => (await c.query(`SELECT body, revision FROM workbook_notes WHERE user_id = $1 AND deleted_at IS NULL`, [p.user])).rows;

test("two tabs: the second is told, both texts are shown, and she keeps one, the other or both", { skip }, () =>
  inWorld("wbs-tabs", async (x, c) => {
    const { w, p } = await started(x, "submit", "me");
    const { Saver } = await saverModule();
    const send = await real();
    const first = new Saver(forPerson(p, w), send, () => undefined);
    const second = new Saver(forPerson(p, w), send, () => undefined);
    first.change("why", "from the first tab");
    first.change("own-note", "note of the first tab");
    assert.equal(await first.flush(), true);
    assert.equal((await attempt(c, p))[0].answers.why, "from the first tab");
    assert.equal((await noteRows(c, p))[0].body, "note of the first tab");

    second.change("why", "from the second tab");
    second.change("own-note", "note of the second tab");
    second.change("pick", ["yes"]);
    assert.equal(await second.flush(), false);
    assert.equal(second.state(), "conflict");
    assert.equal(second.conflicts.get("why"), "from the first tab");
    assert.equal(second.values.why, "from the second tab");
    await second.flush();
    assert.equal(second.conflicts.get("own-note"), "note of the first tab");
    assert.deepEqual((await attempt(c, p))[0].answers, { why: "from the first tab", pick: ["yes"] }, "the rest was saved, the clash was not overwritten");

    await second.choose("why", "both");
    await second.choose("own-note", "mine");
    await second.flush();
    assert.equal((await attempt(c, p))[0].answers.why, "from the first tab\n\nfrom the second tab");
    assert.equal((await noteRows(c, p))[0].body, "note of the second tab");
    assert.equal((await noteRows(c, p)).length, 1);
    assert.equal(second.state(), "saved");

    first.change("why", "first tab again");
    await first.flush();
    await first.choose("why", "theirs");
    assert.equal(first.values.why, "from the first tab\n\nfrom the second tab");
    assert.equal(first.state(), "saved");
  }));

// ── the player ──────────────────────────────────────────────────────────────

type PlayerProps = Parameters<Awaited<ReturnType<typeof playerModule>>["Player"]>[0];
const props = (w: Workbook, p: Person, def: Activity, more: Partial<PlayerProps> = {}): PlayerProps => ({
  userId: p.user,
  activityId: w.activity,
  enrolmentId: p.enrolment,
  versionId: w.version,
  definition: def,
  locale: "en",
  editAnswers: true,
  editNotes: true,
  policy: w.policy,
  consentMissing: false,
  initial: { answers: {}, parts: [], attempt: 0, revision: 0 },
  notes: [],
  media: {},
  backHref: "/programmes/learn",
  ...more,
});

/** Mount the real Player with a router that records where it goes. */
async function player(p: PlayerProps) {
  const { Player } = await playerModule();
  const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
  const went: string[] = [];
  AppRouterContext._currentValue = { push: (u: string) => went.push(u), refresh: () => went.push("refresh"), replace: () => undefined, back: () => undefined, forward: () => undefined, prefetch: () => undefined };
  const m = mount(Player, p, { intl: "en", effects: true });
  type El = ReturnType<typeof hostElements>[number];
  const all = () => (m.rerender(), hostElements(m.tree));
  const settle = async () => {
    // Real requests to a real database: give them time, not just turns of the loop.
    for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 10));
    m.rerender();
  };
  const find = (match: (e: El) => boolean, what: string) => {
    const e = all().find(match);
    assert.ok(e, `no ${what} in: ${textOf(m.tree)}`);
    return e;
  };
  return {
    m,
    went,
    all,
    find,
    text: () => (m.rerender(), textOf(m.tree)),
    button: (name: string) => find((e) => e.type === "button" && textOf(e) === name, `button "${name}"`),
    click: async (e: El) => {
      (e.props.onClick as (ev: unknown) => void)({ preventDefault: () => undefined });
      await settle();
    },
    type: (id: string, value: string) => (find((e) => e.props.id === `wb-${id}`, id).props.onChange as (ev: unknown) => void)({ target: { value } }),
    settle,
  };
}

test("parts one at a time, focus on the part title, fieldsets, cards as buttons, a polite save state", { skip }, () =>
  inWorld("wbs-player", async (x, c) => {
    const def = three();
    def.parts[0]!.blocks.push({ id: "cards", type: "cards", cards: [{ id: "one", title: { en: "Card one" }, body: [{ label: { en: "Label" }, text: { en: "marker-card" } }] }] });
    const { w, p } = await started(x, "submit", "me", def);

    const { Player } = await playerModule();
    const markup = await render(withAppRouter(h(Player, props(w, p, def))));
    assert.match(markup, /<p[^>]*role="status"[^>]*aria-live="polite"/);
    const card = elements(markup, "button").find((b) => b.text.startsWith("Card one"))!;
    assert.equal(attr(card.open, "aria-expanded"), "false");
    assert.doesNotMatch(markup, /marker-card/);
    assert.match(markup, /Part (<!-- -->)?1/);

    // A text whose rights are not approved arrives with no sections.
    const withheld = structuredClone(def);
    withheld.parts[0]!.blocks.push({ id: "held", type: "reading", title: { en: "Held reading" }, sections: [] } as never);
    assert.match(await render(withAppRouter(h(Player, props(w, p, withheld)))), /This item is no longer available/);

    const u = await player(props(w, p, def));
    assert.match(u.text(), /Part 1 of 3/);
    const button = () => u.find((e) => e.type === "button" && textOf(e).startsWith("Card one"), "card button");
    await u.click(button());
    assert.equal(button().props["aria-expanded"], true);
    assert.match(u.text(), /marker-card/);
    u.m.unmount();
  }));

test("keyboard: every control is a native one in reading order; Next moves to the part title and saves", { skip }, () =>
  inWorld("wbs-keys", async (x, c) => {
    const { w, p, def } = await started(x, "submit", "me");
    const u = await player(props(w, p, def));
    assert.ok(!u.all().some((e) => e.props.onClick && e.type !== "button" && e.type !== "a"), "nothing clickable that the keyboard cannot reach");
    assert.ok(!u.all().some((e) => Number(e.props.tabIndex) > 0), "no order of its own");

    let focused = 0;
    const heading = () => u.find((e) => e.type === "h2" && e.props.tabIndex === -1, "part heading");
    // Only counted: looking at the tree from inside the effect would run the effect again.
    (heading().props.ref as { current: unknown }).current = { focus: () => void focused++ };
    await u.click(u.button("Next"));
    assert.match(u.text(), /Part 2 of 3/);
    assert.equal(textOf(heading()), "Think");
    assert.equal(focused, 1, "the new part's title is focused");
    assert.equal(u.all().filter((e) => e.type === "fieldset").length, 1);
    assert.equal(u.all().filter((e) => e.type === "legend").length, 1);
    const radios = u.all().filter((e) => e.type === "input" && e.props.type === "radio");
    assert.equal(radios.length, 2);
    const progress = (await c.query(`SELECT parts, resume FROM workbook_progress WHERE enrolment_id = $1`, [p.enrolment])).rows[0];
    assert.deepEqual(progress.parts, ["start"], "leaving a part passes it");
    assert.equal(progress.resume.part, "think");

    (radios[1]!.props.onChange as () => void)();
    u.type("why", "Invented words");
    u.type("own-note", "Invented private words");
    assert.match(u.text(), /Saving/);
    assert.match(u.text(), /Only you can see this\. GML staff have no screen, report or download that shows it\./);
    assert.match(u.text(), /Your trainer and the programme team can read this after you submit\. Until then, no GML screen, report or download shows it\./);
    assert.match(u.text(), /14 of 20000 characters/);
    await u.click(u.button("Save and leave"));
    assert.deepEqual(u.went, ["/programmes/learn"]);
    assert.deepEqual((await attempt(c, p))[0].answers, { pick: ["no"], why: "Invented words" });
    assert.equal((await noteRows(c, p))[0].body, "Invented private words");
    assert.equal(kept.size, 0);
    u.m.unmount();
  }));

test("a conflict is shown in words with both texts and three choices", { skip }, () =>
  inWorld("wbs-clash", async (x, c) => {
    const { w, p, def } = await started(x, "submit", "me");
    await x.draft(p, w, { why: "their words" });
    const u = await player(props(w, p, def, { initial: { answers: {}, parts: [], part: "think", attempt: 0, revision: 0 } }));
    u.type("why", "my words");
    await u.click(u.button("Next"));
    await u.click(u.button("Back"));
    assert.match(u.text(), /You changed this in two places/);
    assert.match(u.text(), /Written here.*my words/s);
    assert.match(u.text(), /Saved elsewhere.*their words/s);
    for (const name of ["Keep this one", "Keep the other", "Keep both"]) u.button(name);
    await u.click(u.button("Keep both"));
    assert.equal((await attempt(c, p))[0].answers.why, "their words\n\nmy words");
    u.m.unmount();
  }));

test("Submit: missing questions are named and take focus; sent once, with one key for a repeat", { skip }, () =>
  inWorld("wbs-submit", async (x, c) => {
    const { w, p, def } = await started(x, "submit", "me");
    const u = await player(props(w, p, def, { initial: { answers: {}, parts: [], part: "send", attempt: 0, revision: 0 } }));
    assert.match(u.text(), /Part 3 of 3/);
    let focused = false;
    const box = () => u.all().find((e) => e.props.role === "alert");
    await u.click(u.button("Submit"));
    assert.ok(box(), "an error summary");
    assert.match(textOf(box()), /Pick one: not answered/);
    assert.match(textOf(box()), /Say why: not answered/);
    (box()!.props.ref as { current: unknown }).current = { focus: () => (focused = true) };
    await u.click(u.button("Submit"));
    assert.equal(focused, true);
    assert.equal((await attempt(c, p)).length, 0);

    // To the question from the summary, then fill in both and come back.
    await u.click(u.find((e) => e.type === "button" && /Say why: not answered/.test(textOf(e)), "error link"));
    assert.match(u.text(), /Part 2 of 3/);
    u.type("why", "Invented reason");
    (u.all().find((e) => e.type === "input" && e.props.type === "radio")!.props.onChange as () => void)();
    await u.click(u.button("Next"));

    const submit = u.button("Submit");
    (submit.props.onClick as () => void)();
    (submit.props.onClick as () => void)();
    assert.equal(u.button("Submitting").props.disabled, true, "disabled while sending");
    await u.settle();
    const rows = await attempt(c, p);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "submitted");
    assert.ok(rows[0].submit_key);
    assert.deepEqual(u.went, ["refresh"]);
    assert.equal(kept.size, 0);
    u.m.unmount();
  }));

test("a submit key is for one attempt: after a lost reply and work sent back, the new attempt gets a new key", { skip }, () =>
  inWorld("wbs-key", async (x, c) => {
    const { w, p, def } = await started(x, "submit", "me");
    // The instance the app's own code gets (see closeAppDb).
    const { db } = webRequire("@gml/db") as typeof import("../../packages/db/src/index.ts");
    const u = await player(props(w, p, def, { initial: { answers: {}, parts: [], part: "think", attempt: 0, revision: 0 } }));
    const pick = () => (u.all().find((e) => e.type === "input" && e.props.type === "radio")!.props.onChange as () => void)();
    u.type("why", "First reason");
    pick();
    await u.click(u.button("Next"));

    // The submission is stored, and the reply never arrives.
    const real = db.transaction;
    let lose = false;
    db.transaction = (async (...args: Parameters<typeof real>) => {
      const result = await real.apply(db, args);
      if (lose && (result as { ok?: boolean }).ok && "submissionId" in (result as object)) throw new Error("reply lost");
      return result;
    }) as typeof real;
    try {
      lose = true;
      await u.click(u.button("Submit"));
    } finally {
      db.transaction = real;
    }
    const first = await attempt(c, p);
    assert.equal(first[0].status, "submitted");
    assert.match(u.text(), /Not sent/);

    // Sent back; she changes an answer, which starts attempt 2, and submits again.
    await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now(), feedback = 'Invented words' WHERE enrolment_id = $1`, [p.enrolment]);
    await u.click(u.button("Back"));
    u.type("why", "Second reason");
    await u.click(u.button("Next"));
    await u.click(u.button("Submit"));
    const rows = (await c.query(`SELECT status, submit_key FROM assignment_submissions WHERE enrolment_id = $1 ORDER BY attempt`, [p.enrolment])).rows;
    assert.deepEqual(rows.map((r) => r.status), ["changes_requested", "submitted"], "the new attempt was submitted");
    assert.notEqual(rows[1].submit_key, rows[0].submit_key);
    u.m.unmount();
  }));

test("hidden answers are named on the check view, and a confirm activity is marked done", { skip }, () =>
  inWorld("wbs-confirm", async (x, c) => {
    const def = three();
    def.parts[1]!.blocks.push({ id: "detail", type: "longText", label: { en: "Tell more" }, required: true, showIf: { block: "pick", is: ["yes"] } });
    const hidden = await started(x, "submit", "me", def);
    const u = await player(props(hidden.w, hidden.p, def, { initial: { answers: { pick: ["no"], why: "y", detail: "old detail" }, parts: [], part: "send", attempt: 1, revision: 1 } }));
    assert.match(u.text(), /These answers will not be sent.*Tell more.*old detail/s);
    u.m.unmount();

    const plain = definition();
    plain.parts = [plain.parts[0]!];
    const done = await started(x, "confirm", "other", plain as unknown as Activity);
    const v = await player(props(done.w, done.p, done.def, { policy: "confirm" }));
    await v.click(v.button("Mark as done"));
    assert.match(v.text(), /Finish these parts first/);
    (v.find((e) => e.type === "input" && e.props.type === "checkbox", "tick").props.onChange as () => void)();
    await v.click(v.button("Mark as done"));
    assert.ok((await c.query(`SELECT done_at FROM workbook_progress WHERE enrolment_id = $1`, [done.p.enrolment])).rows[0].done_at);
    assert.deepEqual(v.went, ["refresh"]);
    v.m.unmount();
  }));

// ── second round (FIX-2.1) ──────────────────────────────────────────────────

test("a save the server refuses marks the question it names", { skip }, () =>
  inWorld("wbs-refused", async (x, c) => {
    const { w, p, def } = await started(x, "submit", "me");
    // An option this version does not have, left on the device.
    kept.set(`gml-form-draft:${p.user}:wb:${p.enrolment}:${w.activity}:pick`, JSON.stringify({ v: ["gone"], base: null, c: false }));
    const u = await player(props(w, p, def, { initial: { answers: {}, parts: [], part: "think", attempt: 0, revision: 0 } }));
    await u.click(u.button("Next"));
    await u.click(u.button("Back"));
    assert.match(u.text(), /Pick one: please check this answer/);
    (u.all().find((e) => e.type === "input" && e.props.type === "radio")!.props.onChange as () => void)();
    assert.doesNotMatch(u.text(), /Pick one: please check this answer/, "gone once she changes it");
    u.m.unmount();
  }));

test("deleting a note that changed elsewhere: it is not deleted, the page is loaded again and the new text shown", { skip }, () =>
  inWorld("wbs-note-del", async (x, c) => {
    const { w, p } = await started(x, "submit", "me");
    const id = await x.note(p, w, "Invented first words");
    await c.query(`UPDATE workbook_notes SET body = 'Invented newer words', revision = revision + 1 WHERE id = $1`, [id]);
    const { NoteEditor } = await import("../../apps/web/src/components/workbook/NotesClient.tsx");
    const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
    const went: string[] = [];
    AppRouterContext._currentValue = { refresh: () => went.push("refresh") };
    const given = { userId: p.user, activityId: w.activity, enrolmentId: p.enrolment, versionId: w.version, block: "own-note", id, body: "Invented first words", revision: 1, editable: true, label: "For yourself" };
    const m = mount(NoteEditor, given, { intl: "en", effects: true });
    const settle = async () => {
      for (let i = 0; i < 60; i++) await new Promise((r) => setTimeout(r, 10));
      m.rerender();
    };
    const box = (node: unknown): { props: Record<string, unknown> } | undefined => {
      if (Array.isArray(node)) return node.map(box).find(Boolean);
      const el = node as { props?: Record<string, unknown> } | null;
      if (!el || typeof el !== "object" || !el.props) return undefined;
      return el.props.action === "workbookDelete" ? (el as { props: Record<string, unknown> }) : box(el.props.children);
    };
    (hostElements(m.tree).find((e) => e.type === "button" && textOf(e) === "Delete")!.props.onClick as () => void)();
    m.rerender();
    (box(m.tree)!.props.onConfirm as () => void)();
    await settle();
    assert.equal((await noteRows(c, p))[0].body, "Invented newer words", "text she has not seen is not thrown away");
    assert.deepEqual(went, ["refresh"]);
    const sentence = /Not deleted\. Check your connection and read the text again, then try once more\./;
    assert.match(textOf(m.tree), sentence);
    // What the reloaded page hands it.
    Object.assign(given, { body: "Invented newer words", revision: 2 });
    m.rerender();
    m.rerender();
    assert.equal(hostElements(m.tree).find((e) => e.type === "textarea")!.props.value, "Invented newer words");
    assert.match(textOf(m.tree), sentence);
    m.unmount();
  }));
