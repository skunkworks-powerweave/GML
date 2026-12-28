// The screens of the Phase 4 blocks (CONTRACT_PHASE4.md, WP 4.1b): the real Player, the participant's page and the
// reviewer's view. The player is drawn and worked through its own handlers; saving, the page and Submit go to
// Postgres. All text here is invented.

import { React, render, mount, hostElements, textOf, withAppRouter, decodeEntities, webRequire, resetRequest, stubSupabaseServer, h } from "./_ui.js";
import { signIn, closeAppDb } from "./_server-actions.js";
import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import type { Activity } from "../../packages/shared/src/workbook/index.ts";
import { needsDatabase, withClient } from "./_harness.js";
import { workbookWorld, type Person, type Workbook } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

/** The browser's localStorage, as far as the saver uses it. */
const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
});
beforeEach(() => {
  kept.clear();
  resetRequest();
  signIn(null);
});

// ── an invented activity with every new block ───────────────────────────────

const T = (en: string) => ({ en });
const named = (id: string, label: string) => ({ id, label: T(label) });
const PHOTO = "00000000-0000-4000-8000-0000000000b1";
const PAPER = "00000000-0000-4000-8000-0000000000b2";
const GONE = "00000000-0000-4000-8000-0000000000b3";

/** Everything but the two media blocks, so that it can be published. */
const blocks = (): any[] => [
  { id: "short", type: "shortText", label: T("In a line"), required: true },
  {
    id: "plan",
    type: "rows",
    label: T("Your plan"),
    minRows: 2,
    columns: [named("who", "Who"), named("when", "When")],
    rows: [named("goals", "Goals"), named("roles", "Roles")],
  },
  { id: "extra", type: "rows", label: T("More ways"), columns: [named("way", "Way")], slots: 3 },
  {
    id: "try-it",
    type: "practice",
    label: T("Invented practice"),
    items: [
      { id: "q1", prompt: T("Prompt marker-one"), options: [named("aa", "marker-pick-a"), named("bb", "marker-pick-b")], correct: ["aa"], explanation: T("marker-because") },
      { id: "q2", prompt: T("Prompt marker-two"), options: [named("cc", "marker-pick-c"), named("dd", "marker-pick-d")], explanation: T("marker-open") },
    ],
  },
  {
    id: "match",
    type: "practice",
    label: T("Invented matching"),
    items: ["m1", "m2"].map((id) => ({ id, prompt: T(`Match ${id}`), options: [named("xx", "Left"), named("yy", "Right")], correct: ["xx"] })),
  },
  {
    id: "in-class",
    type: "classActivity",
    title: T("Invented class work"),
    group: T("Groups of three"),
    materials: T("Invented cards"),
    steps: [{ id: "one", text: T("Invented first step"), minutes: 5 }, { id: "two", text: T("Invented second step") }],
    roles: [{ id: "talker", label: T("Talker"), text: T("Invented talking role") }],
  },
  { id: "map", type: "diagram", title: T("Invented picture"), levels: [{ boxes: [T("Top box")] }, { boxes: [T("Left box"), T("Right box")] }], explanation: T("Invented explanation of the boxes.") },
  { id: "elsewhere", type: "link", url: "https://example.org/watch?v=1", title: T("Invented film"), source: T("Invented source") },
  { id: "evidence", type: "upload", label: T("A photo of your chart"), help: T("Invented upload help") },
  {
    id: "feel",
    type: "choice",
    label: T("Which feelings"),
    multiple: true,
    required: false,
    options: [named("glad", "Glad"), named("calm", "Calm"), named("cross", "Cross")],
    groups: [{ id: "good", label: T("Good feelings"), options: ["glad", "calm"] }, { id: "hard", label: T("Hard feelings"), options: ["cross"] }],
  },
  { id: "own-note", type: "note", label: T("For yourself"), words: [{ id: "more", label: T("Feeling words"), words: [T("hopeful"), T("tired")] }] },
];
const MEDIA_BLOCKS = [
  { id: "photo", type: "image", mediaId: PHOTO, alt: T("Invented alternative words"), caption: T("Invented caption") },
  { id: "old-photo", type: "image", mediaId: GONE, alt: T("marker-gone-alt") },
  { id: "paper", type: "file", mediaId: PAPER, title: T("Invented handout") },
];
const activityOf = (list: any[]): Activity =>
  ({
    schema: 1,
    title: T("Invented blocks activity"),
    purpose: T("Invented purpose."),
    parts: [
      { id: "do", title: T("Do"), blocks: list },
      { id: "send", title: T("Check and submit"), blocks: [{ id: "send-intro", type: "text", body: T("Invented closing words.") }] },
    ],
  }) as Activity;
const def = () => activityOf(blocks());

// ── drawing and working the player ──────────────────────────────────────────

const playerModule = () => import("../../apps/web/src/components/workbook/Player.tsx");
type PlayerProps = Parameters<Awaited<ReturnType<typeof playerModule>>["Player"]>[0];
const props = (more: Partial<PlayerProps> = {}): PlayerProps => ({
  userId: "user-1",
  activityId: "activity-1",
  enrolmentId: "enrolment-1",
  versionId: "version-1",
  definition: def(),
  locale: "en",
  editAnswers: true,
  editNotes: true,
  policy: "submit",
  consentMissing: false,
  initial: { answers: {}, parts: [], attempt: 0, revision: 0 },
  notes: [],
  media: {},
  backHref: "/programmes/learn",
  ...more,
});
const readOnly = { editAnswers: false, editNotes: false };
const markup = async (p: PlayerProps) => {
  const { Player } = await playerModule();
  return (await render(withAppRouter(h(Player, p)))).replace(/<!-- -->/g, "");
};
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

type El = { type: unknown; props: Record<string, any> };
/** Every element of a tree, components included (hostElements leaves those out). */
const everything = (node: unknown, out: El[] = []): El[] => {
  if (Array.isArray(node)) node.forEach((n) => everything(n, out));
  else if (node && typeof node === "object" && "props" in node) {
    out.push(node as El);
    everything((node as El).props.children, out);
  }
  return out;
};

async function player(p: PlayerProps) {
  const { Player } = await playerModule();
  const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
  AppRouterContext._currentValue = { push: () => undefined, refresh: () => undefined, replace: () => undefined, back: () => undefined, forward: () => undefined, prefetch: () => undefined };
  const m = mount(Player, p, { intl: "en", effects: true });
  const all = () => (m.rerender(), hostElements(m.tree) as El[]);
  const find = (match: (e: El) => boolean, what: string) => {
    const e = all().find(match);
    assert.ok(e, `no ${what} in: ${textOf(m.tree)}`);
    return e;
  };
  const settle = async () => {
    for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 10));
    m.rerender();
  };
  const byId = (id: string) => find((e) => e.props.id === `wb-${id}`, id);
  const buttons = (name: string) => all().filter((e) => e.type === "button" && textOf(e) === name);
  return {
    m,
    all,
    find,
    byId,
    buttons,
    settle,
    text: () => (m.rerender(), textOf(m.tree)),
    click: async (e: El) => {
      e.props.onClick({ preventDefault: () => undefined });
      await settle();
    },
    change: (e: El, value: string) => (e.props.onChange({ target: { value } }), m.rerender()),
    type: (id: string, value: string) => (byId(id).props.onChange({ target: { value } }), m.rerender()),
  };
}

/** A document that records what is focused. */
async function watchingFocus(body: (focused: string[]) => Promise<void>) {
  const focused: string[] = [];
  const g = globalThis as Record<string, unknown>;
  g.document = { getElementById: (id: string) => ({ focus: () => void focused.push(id) }) };
  try {
    await body(focused);
  } finally {
    delete g.document;
  }
}

// ── the player draws them ───────────────────────────────────────────────────

test("class work, diagram, link, upload, grouped choice and word lists are drawn, each in words", async () => {
  const html = await markup(props());
  const seen = text(html);
  for (const wanted of [
    "Invented class work", "Groups of three", "Invented cards", "Invented first step", "5 minutes", "Invented second step", "Talker", "Invented talking role",
    "Invented picture", "Top box", "Left box", "Right box", "Invented explanation of the boxes.",
    "Invented film", "Invented source", "Opens another website: example.org",
    "A photo of your chart", "Invented upload help", "No files added.",
    "Good feelings", "Hard feelings", "Glad", "Calm", "Cross",
    "Feeling words", "hopeful", "tired",
  ])
    assert.ok(seen.includes(wanted), wanted);
  // The boxes are a picture; a screen reader gets the explanation.
  const picture = html.match(/<div[^>]*aria-hidden="true"[^>]*data-diagram[^>]*>[\s\S]*?Right box/);
  assert.ok(picture, "the boxes are hidden from a screen reader");
  assert.ok(html.indexOf("Invented explanation of the boxes.") > html.indexOf("Right box"));
  assert.match(html, /<a[^>]*href="https:\/\/example\.org\/watch\?v=1"[^>]*>/);
  const link = html.match(/<a[^>]*href="https:\/\/example\.org[^>]*>/)![0];
  assert.match(link, /target="_blank"/);
  assert.match(link, /rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /<iframe|type="file"/);
  assert.equal((html.match(/<details/g) ?? []).length, 3, "two groups and one word list, opened by the keyboard as they are");
  assert.equal((html.match(/<summary/g) ?? []).length, 3);

  for (const locale of ["hi", "bo"] as const) {
    resetRequest();
    const { request } = await import("./_ui.js");
    request.locale = locale;
    assert.match(await markup(props({ locale })), /Invented class work/, `${locale}: no message is missing`);
  }
});

test("a picture and a PDF: the content route's address, nothing fetched for a file until asked, and the box for what is gone", async () => {
  const media = { [PHOTO]: { available: true, attribution: "Invented artist" }, [PAPER]: { available: true, attribution: null }, [GONE]: { available: false, attribution: null, withdrawnOn: "1 Dec 2026" } };
  const p = props({ definition: activityOf(MEDIA_BLOCKS), media, watermark: "Invented viewer" });
  const html = await markup(p);
  const img = html.match(/<img[^>]*>/g)!;
  assert.equal(img.length, 1, "the withdrawn picture has no address at all");
  assert.match(img[0]!, new RegExp(`src="/api/workbook/file/${PHOTO}"`));
  assert.match(img[0]!, /alt="Invented alternative words"/);
  assert.match(text(html), /Invented caption/);
  assert.match(text(html), /Invented artist/);
  assert.match(text(html), /This item is no longer available \(withdrawn 1 Dec 2026\)\./);
  assert.doesNotMatch(html, /marker-gone-alt|<iframe/);

  const u = await player(p);
  const open = () => u.find((e) => e.type === "button" && textOf(e).startsWith("Open the file"), "open button");
  assert.equal(open().props["aria-expanded"], false);
  assert.ok(!everything(u.m.tree).some((e) => e.props.src === `/api/workbook/file/${PAPER}`), "not opened, not fetched");
  await u.click(open());
  const viewer = (u.m.rerender(), everything(u.m.tree)).find((e) => e.props.src === `/api/workbook/file/${PAPER}`);
  assert.equal(viewer?.props.watermark, "Invented viewer");
  u.m.unmount();

  const none = await markup(props({ definition: activityOf(MEDIA_BLOCKS) }));
  assert.doesNotMatch(none, /<img|Open the file/);
  assert.equal((none.match(/This item is no longer available\./g) ?? []).length, 3);
});

test("every input has a label of its own, and a cell's names the row and the column", async () => {
  const html = await markup(props());
  const forIds = new Map([...html.matchAll(/<label[^>]*for="([^"]+)"[^>]*>([\s\S]*?)<\/label>/g)].map((m) => [m[1]!, text(m[2]!)]));
  const wrapped = html.replace(/<label[\s\S]*?<\/label>/g, "");
  const loose = [...wrapped.matchAll(/<(input|textarea|select)\b[^>]*>/g)].map((m) => m[0]).filter((tag) => !forIds.has(/id="([^"]+)"/.exec(tag)?.[1] ?? ""));
  assert.deepEqual(loose, []);
  assert.equal(forIds.get("wb-plan.goals.who"), "Goals – Who");
  assert.equal(forIds.get("wb-plan.roles.when"), "Roles – When");
  assert.equal(forIds.get("wb-extra.r1.way"), "Row 1 – Way");
  assert.equal(forIds.get("wb-short"), "In a line (Required)");
  assert.match(html, /<input[^>]*type="text"[^>]*id="wb-short"|<input[^>]*id="wb-short"[^>]*type="text"/);
  // A real table, with headers for both ways.
  assert.match(html, /<table[^>]*class="wb-table"/);
  assert.match(html, /<caption[^>]*>Your plan/);
  assert.match(html, /<th[^>]*scope="col"[^>]*>Who<\/th>/);
  assert.match(html, /<th[^>]*scope="row"[^>]*>Goals<\/th>/);
  assert.match(html, /<th[^>]*scope="row"[^>]*>Row 1<\/th>/);
  assert.match(text(html), /Fill in at least 2 rows\./);
});

test("numbered rows: the used ones, one empty one, and Add a row; a row never goes while she is on the page", async () => {
  const u = await player(props());
  const cells = () => u.all().filter((e) => String(e.props.id).startsWith("wb-extra."));
  assert.equal(cells().length, 1);
  u.type("extra.r1.way", "first");
  assert.equal(cells().length, 2);
  await u.click(u.buttons("Add a row")[0]!);
  assert.equal(cells().length, 3);
  assert.equal(u.buttons("Add a row").length, 0, "three at most");
  u.type("extra.r1.way", "");
  assert.equal(cells().length, 3);
  u.m.unmount();

  const gap = await markup(props({ initial: { answers: { "extra.r2.way": "second" }, parts: [], attempt: 1, revision: 1 } }));
  assert.match(gap, /id="wb-extra\.r3\.way"/, "up to one after the last used one");
  const read = await markup(props({ ...readOnly, initial: { answers: { "extra.r1.way": "marker-way", "plan.roles.who": "marker-who", short: "marker-short" }, parts: [], attempt: 1, revision: 0 } }));
  assert.doesNotMatch(read, /<textarea|<input|<select|Add a row/);
  assert.match(read, /marker-way[\s\S]*/);
  for (const wanted of ["marker-way", "marker-who", "marker-short", "Goals", "Who", "Not answered yet"]) assert.ok(text(read).includes(wanted), wanted);
  assert.doesNotMatch(read, /Row 2/);
});

test("practice: the result in words beside the item and announced, no score, and Try again", async () => {
  const before = await markup(props());
  assert.match(text(before), /For practice only\. There is no score\./);
  assert.doesNotMatch(before, /marker-because|marker-open|That matches/);
  assert.equal((before.match(/<select/g) ?? []).length, 2, "matching is done with pick-lists");

  const u = await player(props());
  const radio = (value: string) => u.find((e) => e.type === "input" && e.props.value === value, value);
  const statuses = () => u.all().filter((e) => e.props.role === "status").map(textOf);
  const check = () => u.buttons("Check")[0]!;
  assert.equal(check().props.disabled, true, "nothing picked yet");
  radio("bb").props.onChange();
  await u.click(check());
  assert.ok(statuses().some((s) => s === "That does not match.marker-because"), JSON.stringify(statuses()));
  await u.click(u.buttons("Try again")[0]!);
  assert.equal(radio("bb").props.checked, false);
  radio("aa").props.onChange();
  await u.click(check());
  assert.ok(statuses().some((s) => s === "That matches.marker-because"), JSON.stringify(statuses()));
  // An item without a right answer says why, and never right or wrong.
  radio("cc").props.onChange();
  await u.click(u.buttons("Check")[0]!);
  assert.ok(statuses().includes("marker-open"), JSON.stringify(statuses()));
  assert.doesNotMatch(u.text(), /\d+ (of|\/) \d+ (right|correct)|score:/i);
  u.change(u.byId("match.m1"), "xx");
  assert.equal(u.byId("match.m1").props.value, "xx");
  u.m.unmount();
});

test("a tap on a feeling word puts it into the private note and nowhere else", async () => {
  const u = await player(props({ notes: [{ block: "own-note", id: "note-1", body: "I was", revision: 1 }] }));
  await u.click(u.buttons("hopeful")[0]!);
  assert.equal(u.byId("own-note").props.value, "I was hopeful");
  await u.click(u.buttons("tired")[0]!);
  assert.equal(u.byId("own-note").props.value, "I was hopeful tired");
  assert.match(u.text(), /Added: tired/);
  u.m.unmount();
  const read = await markup(props({ ...readOnly }));
  assert.doesNotMatch(read, /<button[^>]*>hopeful/);
  assert.match(text(read), /hopeful, tired/);
});

test("grouped choice keeps the one answer and names what is chosen on its group", async () => {
  const u = await player(props({ initial: { answers: { feel: ["calm"] }, parts: [], attempt: 1, revision: 1 } }));
  assert.match(u.text(), /Good feelings: Calm/);
  u.find((e) => e.type === "input" && e.props.value === "cross", "cross").props.onChange();
  assert.match(u.text(), /Hard feelings: Cross/);
  u.m.unmount();
});

test("the check page lists cells and short answers, and nothing of practice or the private note", async () => {
  const html = await markup(
    props({
      initial: { answers: { short: "marker-short", "plan.goals.who": "marker-who" }, parts: [], part: "send", attempt: 1, revision: 1, practice: { "try-it": { q1: "aa" } } },
      notes: [{ block: "own-note", id: "note-1", body: "marker-private", revision: 1 }],
    }),
  );
  const check = text(html.slice(html.indexOf("data-check")));
  for (const wanted of ["In a line", "marker-short", "Your plan – Goals – Who", "marker-who", "More ways", "Answer: More ways"]) assert.ok(check.includes(wanted), wanted);
  assert.doesNotMatch(check, /Invented practice|marker-pick|marker-because|marker-private|Invented class work/);
});

test("a table with too few rows: the problem says how many, and focus goes to its first empty cell", () =>
  watchingFocus(async (focused) => {
    const u = await player(props({ initial: { answers: { short: "x", "plan.goals.who": "one", "plan.goals.when": "two" }, parts: [], part: "send", attempt: 1, revision: 1 } }));
    await u.click(u.buttons("Submit")[0]!);
    const problem = u.buttons("Your plan: fill in at least 2 rows")[0]!;
    assert.ok(problem, u.text());
    await u.click(problem);
    assert.equal(focused.at(-1), "wb-plan.roles.who");
    u.m.unmount();
  }));

// ── the saver ───────────────────────────────────────────────────────────────

test("practice picks travel in resume, only the changed ones, the last pick winning; one line stays one line", async () => {
  const { Saver } = await import("../../apps/web/src/components/workbook/saver.ts");
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const sent: any[] = [];
    let answers: Record<string, unknown> = {};
    const saver = new Saver(
      { userId: "u", activityId: "a", enrolmentId: "e", versionId: "v", attempt: 0, revision: 0, answers: {}, parts: [], fields: ["short"], oneLine: ["short"], notes: [], practice: { "try-it": { q1: "aa" } } },
      {
        answers: async (input) => {
          sent.push(structuredClone(input));
          answers = { ...answers, ...(input.answers as object) };
          return { ok: true, attempt: 1, revision: sent.length, answers: answers as never, parts: [], resume: {} };
        },
        note: async () => ({ ok: true, id: "n", revision: 1 }),
      },
      () => undefined,
    );
    assert.equal(saver.picked("try-it", "q1"), "aa");
    // An id such as "constructor" is legal and finds nothing of Object.
    assert.equal(saver.picked("constructor", "name"), undefined);
    saver.pick("try-it", "q1", "aa");
    await saver.flush();
    assert.equal(sent.length, 0, "the same pick again asks for nothing");
    saver.pick("try-it", "q2", "cc");
    saver.pick("try-it", "q2", "dd");
    await saver.flush();
    assert.deepEqual(sent.map((s) => [s.answers, s.resume]), [[{}, { practice: { "try-it": { q2: "dd" } } }]]);
    await saver.flush();
    assert.equal(sent.length, 1);
    saver.unpick("try-it", "q1");
    assert.equal(saver.picked("try-it", "q1"), undefined);
    await saver.flush();
    assert.equal(sent.length, 1, "Try again writes nothing");

    saver.change("short", "mine");
    saver.conflicts.set("short", "theirs");
    await saver.choose("short", "both");
    assert.equal(saver.values.short, "theirs mine");
  } finally {
    mock.timers.reset();
  }
});

// ── with the real server ────────────────────────────────────────────────────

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
async function started(x: World) {
  const activity = await x.activity("submit");
  const version = await x.version(activity, { definition: def() });
  const w: Workbook = { activity, version, cohort: x.cohort, policy: "submit", ...(await x.release(activity, version, "submit")) };
  const p = await x.person("me");
  await x.consent(p);
  await x.start(p, w);
  signIn({ id: p.user, role: "member" });
  return { w, p };
}
const ids = (w: Workbook, p: Person) => ({ userId: p.user, activityId: w.activity, enrolmentId: p.enrolment, versionId: w.version });

/** Her activity page: the element tree as text, to see what is handed to the player. */
async function pageTree(c: Client, w: Workbook) {
  const { rows } = await c.query(`SELECT m.code AS module, a.code AS activity FROM workbook_activities a JOIN workbook_modules m ON m.id = a.module_id WHERE a.id = $1`, [w.activity]);
  const page = await import("../../apps/web/src/app/(authenticated)/programmes/learn/[module]/[activity]/page.tsx");
  const element = await page.default({ params: Promise.resolve(rows[0]), searchParams: Promise.resolve({}) });
  return { element, json: () => JSON.stringify(element, (k, v) => (k === "default" ? undefined : v)) };
}

test("picks are saved as she makes them and come back to the player; after Submit no screen but none shows them", { skip }, () =>
  inWorld("wbk-picks", async (x, c) => {
    const { w, p } = await started(x);
    const u = await player(props({ ...ids(w, p), definition: def() }));
    const radio = (value: string) => u.find((e) => e.type === "input" && e.props.value === value, value);
    radio("bb").props.onChange();
    radio("aa").props.onChange();
    u.type("short", "Invented line");
    u.type("plan.goals.who", "marker-who");
    u.type("plan.roles.who", "Invented other");
    await u.click(u.buttons("Save and leave")[0]!);
    await u.settle();
    u.m.unmount();
    const resume = async () => (await c.query(`SELECT resume FROM workbook_progress WHERE enrolment_id = $1`, [p.enrolment])).rows[0].resume;
    assert.deepEqual((await resume()).practice, { "try-it": { q1: "aa" } });
    const answers = async () => (await c.query(`SELECT answers, revision FROM assignment_submissions WHERE enrolment_id = $1`, [p.enrolment])).rows[0];
    assert.deepEqual((await answers()).answers, { short: "Invented line", "plan.goals.who": "marker-who", "plan.roles.who": "Invented other" });

    const before = await pageTree(c, w);
    assert.match(before.json(), /"practice":\{"try-it":\{"q1":"aa"\}\}/);

    const { submitWorkbookAttempt } = await import("../../apps/web/src/lib/workbook/submit.ts");
    const { db } = await import("../../packages/db/src/index.ts");
    const sent = await submitWorkbookAttempt(db, { id: p.user, role: "member" }, { activityId: w.activity, enrolmentId: p.enrolment, versionId: w.version, submitKey: crypto.randomUUID(), attempt: 1, baseRevision: (await answers()).revision });
    assert.equal(sent.ok, true, JSON.stringify(sent));

    const after = await pageTree(c, w);
    assert.doesNotMatch(after.json(), /"q1":"aa"/, "the submitted view is not even sent the picks");
    const page = text(await render(withAppRouter(after.element)));
    assert.match(page, /marker-who/);
    assert.doesNotMatch(page, /That matches|Check(?! and)|Try again/);

    const { submissionForReview } = await import("../../apps/web/src/lib/programmes/submission.ts");
    const { SubmissionDetail } = await import("../../apps/web/src/components/programmes/SubmissionDetail.tsx");
    const review = (await submissionForReview(db as never, sent.ok ? sent.submissionId : ""))!;
    const staff = text(await render(withAppRouter(React.createElement(SubmissionDetail as never, { submission: review }))));
    assert.match(staff, /In a line Invented line/);
    assert.match(staff, /Your plan – Goals – Who marker-who/);
    assert.doesNotMatch(staff, /practice|matching|marker-pick|marker-because|Invented film|Invented class work/i);

    // Withdrawn: her own work alone, the cells and the short answer beside their questions, nothing of practice.
    await x.setStatus(p, "withdrawn");
    signIn({ id: p.user, role: "member" });
    const own = text(await render(withAppRouter((await pageTree(c, w)).element)));
    assert.match(own, /In a line Invented line/);
    assert.match(own, /Your plan – Goals – Who marker-who/);
    assert.match(own, /Your plan – Roles – Who Invented other/);
    assert.doesNotMatch(own, /practice|marker-pick|marker-because|Invented film/i);
  }));

// ── words ───────────────────────────────────────────────────────────────────

test("the three languages have the same workbook words, and publishing problems have words", () => {
  const read = (locale: string, file: string) => JSON.parse(readFileSync(new URL(`../../apps/web/src/i18n/locales/${locale}/${file}.json`, import.meta.url), "utf8"));
  const keys = (o: object, at = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v as object, `${at}${k}.`) : [`${at}${k}`])).sort();
  for (const file of ["workbook", "workbookAdmin"]) {
    for (const locale of ["hi", "bo"]) assert.deepEqual(keys(read(locale, file)), keys(read("en", file)), `${locale}/${file}`);
  }
  for (const code of ["rows_or_slots", "bad_option"]) assert.ok(read("en", "workbookAdmin").problem[code], code);
});

// ── what every box says (cycle 1, P2) ───────────────────────────────────────

test("every box says required or if you like, and who can read it; a private one only the author", async () => {
  const SHARED = "Your trainer and the programme team can read this after you submit.";
  const PRIVATE = "Only you can see this.";
  const FINISHED = "Your trainer and the programme team can see whether you have finished.";
  const list = blocks();
  const one = (id: string) => list.find((b) => b.id === id);
  const boxes: [any, string, string][] = [
    [one("short"), "Required", SHARED],
    [{ id: "long", type: "longText", label: T("At length"), required: false }, "If you like", SHARED],
    [one("plan"), "Required", SHARED],
    [one("extra"), "If you like", SHARED],
    [one("feel"), "If you like", SHARED],
    [one("own-note"), "If you like", PRIVATE],
    [one("evidence"), "If you like", SHARED],
    [{ id: "must-tick", type: "acknowledge", label: T("I have read it"), required: true }, "Required", FINISHED],
    [{ id: "may-tick", type: "acknowledge", label: T("I have tried it"), required: false }, "If you like", FINISHED],
  ];
  for (const [block, need, who] of boxes) {
    const seen = text(await markup(props({ definition: activityOf([block]), uploads: [] })));
    assert.ok(seen.includes(need), `${block.id}: ${need} in ${seen}`);
    assert.ok(!seen.includes(need === "Required" ? "If you like" : "Required"), `${block.id}: not both`);
    assert.ok(seen.includes(who), `${block.id}: ${who} in ${seen}`);
    assert.equal([SHARED, PRIVATE, FINISHED].filter((s) => seen.includes(s)).length, 1, `${block.id}: one answer to who`);
  }
});
