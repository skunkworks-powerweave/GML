// The workbook curriculum editor (spec 174, WP 4.3; plan D2, D3, D8, E4): the server's rules against Postgres, the
// editor's pure rules, the real editor component worked through its own handlers, and the pages. All text is invented.

import { stubSupabaseServer, request, resetRequest, mount, render, withAppRouter, webRequire, textOf, openingTags, attr, elements, decodeEntities } from "./_ui.js";
import { signIn, outcome, closeAppDb, form, type TestUser } from "./_server-actions.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { canonicalJson } from "../../packages/shared/src/workbook/index.ts";
import { connect, needsDatabase, withClient } from "./_harness.js";
import { ASCEND, definition, workbookWorld, type Person } from "./_workbook-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
beforeEach(() => {
  resetRequest();
  signIn(null);
  request.locale = "en";
});

const WEB = "../../apps/web/src";
const BASE = `${WEB}/app/(authenticated)/admin/programmes/workbook`;
const curriculum = () => import(`${WEB}/lib/workbook/curriculum.ts`);
const publishing = () => import(`${WEB}/lib/workbook/publish.ts`);
const editorActions = () => import(`${BASE}/editor-actions.ts`);

type World = Awaited<ReturnType<typeof workbookWorld>>;
/** Editors on the screen: each is taken down before its rows go, so that no save is left waiting to be retried. */
const mounted: { unmount(): void }[] = [];
const inWorld = (label: string, body: (x: World, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const x = await workbookWorld(c, label);
    try {
      await body(x, c);
    } finally {
      for (const m of mounted.splice(0)) m.unmount();
      await new Promise((r) => setTimeout(r, 300));
      // What the editor makes itself is under the world's module or under a module it says to remove.
      await x.finish();
    }
  });
const adminOf = (x: World) => ({ id: x.admin, role: "programme_admin" as const });
const appDb = async () => (await import("../../packages/db/src/client.ts")).db as never;

const versionsOf = async (c: Client, activityId: string) =>
  (await c.query(`SELECT id, version_no, definition, published_at FROM workbook_activity_versions WHERE activity_id = $1 ORDER BY version_no`, [activityId])).rows;
const auditOf = async (c: Client, action: string, userId: string) =>
  (await c.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 AND user_id = $2 ORDER BY created_at`, [action, userId])).rows;
const activitiesOf = async (c: Client, moduleId: string) =>
  (await c.query(`SELECT id, code, position, done_policy, required FROM workbook_activities WHERE module_id = $1 ORDER BY position, code`, [moduleId])).rows;

/** A definition that lacks everything an administrator has not typed yet. */
const unfinished = () => ({
  schema: 1,
  title: { en: "" },
  purpose: { en: "" },
  parts: [
    {
      id: "one",
      title: { en: "" },
      blocks: [
        { id: "vid", type: "video", title: { en: "" } },
        { id: "pick", type: "choice", label: { en: "" }, multiple: false, required: true, options: [] },
        { id: "go", type: "link", url: "", title: { en: "" }, source: { en: "" } },
        { id: "cls", type: "classActivity", title: { en: "" }, steps: [] },
      ],
    },
  ],
});

// ── what the server takes ───────────────────────────────────────────────────

test("a draft may be unfinished; what the editor could not open again is refused and nothing is written", { skip }, () =>
  inWorld("wbe-shape", async (x, c) => {
    const k = await curriculum();
    const db = drizzle(c);
    const activityId = await x.activity("submit");
    const first = await k.saveDraft(db, adminOf(x), { activityId, definition: unfinished(), base: null });
    assert.ok(first.ok, JSON.stringify(first));

    const broken: Record<string, (d: ReturnType<typeof unfinished>) => void> = {
      "an unknown key": (d) => Object.assign(d.parts[0]!.blocks[0]!, { extra: 1 }),
      "an unknown kind": (d) => Object.assign(d.parts[0]!.blocks[0]!, { type: "poll" }),
      "a value of the wrong form": (d) => Object.assign(d.parts[0]!, { blocks: "none" }),
      "an id in the wrong pattern": (d) => Object.assign(d.parts[0]!.blocks[0]!, { id: "Not An Id" }),
      "two blocks with one id": (d) => Object.assign(d.parts[0]!.blocks[1]!, { id: "vid" }),
      "a part and a block with one id": (d) => Object.assign(d.parts[0]!.blocks[1]!, { id: "one" }),
      "two options with one id": (d) => Object.assign(d.parts[0]!.blocks[1]!, { options: [{ id: "a", label: { en: "" } }, { id: "a", label: { en: "" } }] }),
    };
    for (const [what, spoil] of Object.entries(broken)) {
      const d = unfinished();
      spoil(d);
      const r = await k.saveDraft(db, adminOf(x), { activityId, definition: d, base: first.hash });
      assert.equal(r.ok, false, what);
      assert.equal(r.error, "invalid", what);
    }
    assert.equal(canonicalJson((await versionsOf(c, activityId))[0].definition), canonicalJson(unfinished()));
  }));

test("a language is marked as checked only with the reviewer's name, which is in the audit log once", { skip }, () =>
  inWorld("wbe-review", async (x, c) => {
    const k = await curriculum();
    const db = drizzle(c);
    const actor = adminOf(x);
    const activityId = await x.activity("submit");
    const plain = { ...definition(), title: { en: "Invented", hi: "कल्पित" } };
    const first = await k.saveDraft(db, actor, { activityId, definition: plain, base: null });
    const marked = { ...plain, reviewed: ["hi"] };
    for (const reviewers of [undefined, {}, { hi: "  " }, { bo: "Invented Reviewer" }, { hi: "n".repeat(121) }]) {
      const r = await k.saveDraft(db, actor, { activityId, definition: marked, base: first.hash, reviewers: reviewers as never });
      assert.equal(!r.ok && r.error, "reviewer_required", JSON.stringify(reviewers));
    }
    assert.equal((await versionsOf(c, activityId))[0].definition.reviewed, undefined);
    const saved = await k.saveDraft(db, actor, { activityId, definition: marked, base: first.hash, reviewers: { hi: "Invented Reviewer" } });
    assert.ok(saved.ok, JSON.stringify(saved));
    // A repeat, and a later change that keeps the mark, ask for no name and write no second row.
    assert.ok((await k.saveDraft(db, actor, { activityId, definition: marked, base: first.hash, reviewers: { hi: "Invented Reviewer" } })).ok);
    assert.ok((await k.saveDraft(db, actor, { activityId, definition: { ...marked, purpose: { en: "Changed" } }, base: saved.hash })).ok);
    const rows = await auditOf(c, "workbook.translation_reviewed", x.admin);
    assert.deepEqual(rows.map((r) => r.metadata), [{ activityId, versionNo: 1, language: "hi", reviewer: "Invented Reviewer" }]);
  }));

test("a new activity starts from each of the three starting points, unfinished, and a copy keeps every question id", { skip }, () =>
  inWorld("wbe-new", async (x, c) => {
    const k = await curriculum();
    const { fromTemplate, TEMPLATES } = await import(`${WEB}/components/workbook/editor/model.ts`);
    const db = drizzle(c);
    const actor = adminOf(x);
    assert.deepEqual([...TEMPLATES], ["reflection", "reading", "classActivity"]);
    for (const [i, start] of TEMPLATES.entries()) {
      signIn({ id: x.admin, role: "programme_admin" });
      const r = await outcome(async () => (await editorActions()).createActivityAction(form({ moduleId: x.module, code: `T${i}`, start })));
      assert.equal(r.kind, "redirect", JSON.stringify(r));
      assert.match((r as { location: string }).location, /\?notice=saved$/);
    }
    const made = await activitiesOf(c, x.module);
    assert.deepEqual(made.map((a) => [a.code, a.done_policy]), [["T0", "submit"], ["T1", "submit"], ["T2", "confirm"]]);
    for (const [i, a] of made.entries()) {
      const [v] = await versionsOf(c, a.id);
      assert.equal(v.published_at, null);
      // The same shape as the starting point; only the ids are new.
      assert.deepEqual(v.definition.parts.flatMap((p: { blocks: { type: string }[] }) => p.blocks.map((b) => b.type)), fromTemplate(TEMPLATES[i]).parts.flatMap((p: { blocks: { type: string }[] }) => p.blocks.map((b) => b.type)));
    }
    const source = await x.activity("approve", { code: "SRC", required: false, minutes: 7 });
    await x.version(source, { definition: definition([], "Invented source") });
    await x.version(source, { definition: definition([], "Invented source, edited"), publish: false });
    const copy = await k.duplicateActivity(db, actor, { activityId: source, code: "SRC copy" });
    assert.ok(copy.ok, JSON.stringify(copy));
    const [draft] = await versionsOf(c, copy.activityId);
    assert.equal(canonicalJson(draft.definition), canonicalJson(definition([], "Invented source, edited")), "the newest text, ids and all");
    assert.equal(draft.published_at, null);
    const row = (await c.query(`SELECT done_policy, required, minutes FROM workbook_activities WHERE id = $1`, [copy.activityId])).rows[0];
    assert.deepEqual(row, { done_policy: "approve", required: false, minutes: 7 });
    // Sent twice: the code is taken and nothing is left half made.
    const again = await k.duplicateActivity(db, actor, { activityId: source, code: "SRC copy" });
    assert.equal(!again.ok && again.error, "code_taken");
    const bad = await k.createActivity(db, actor, { moduleId: x.module, code: "BAD", donePolicy: "submit", definition: { nonsense: true } });
    assert.equal(!bad.ok && bad.error, "invalid");
    assert.equal((await activitiesOf(c, x.module)).filter((a) => a.code === "BAD").length, 0);
  }));

test("copying an activity waits for its module before it holds the activity, so it cannot block somebody who puts them in order", { skip }, () =>
  inWorld("wbe-copy-order", async (x, c) => {
    const k = await curriculum();
    const activityId = await x.activity("submit", { code: "SRC" });
    await x.version(activityId, { definition: definition(), publish: false });
    const [ordering, copying] = [await connect(), await connect()];
    try {
      await ordering.query("BEGIN");
      await ordering.query(`SELECT 1 FROM workbook_modules WHERE id = $1 FOR NO KEY UPDATE`, [x.module]);
      const copy = k.duplicateActivity(drizzle(copying), adminOf(x), { activityId, code: "COPY" });
      copy.catch(() => undefined);
      const pid = (copying as unknown as { processID: number }).processID;
      for (let n = 0; (await c.query("SELECT cardinality(pg_blocking_pids($1)) AS n", [pid])).rows[0].n === 0; n++) {
        assert.ok(n < 500, "it waits for the module");
        await new Promise((r) => setTimeout(r, 20));
      }
      await ordering.query(`SELECT 1 FROM workbook_activities WHERE id = $1 FOR NO KEY UPDATE NOWAIT`, [activityId]);
      await ordering.query("COMMIT");
      assert.ok((await copy).ok);
    } finally {
      await Promise.all([ordering.end(), copying.end()]);
    }
  }));

test("saving on and on is one audit row for a stretch of one person's work; another person, another draft or an hour is a new one", { skip }, () =>
  inWorld("wbe-stretch", async (x, c) => {
    const k = await curriculum();
    const db = drizzle(c);
    const first = adminOf(x);
    const second = { id: await x.f.user("programme_admin", "wbe-stretch-2"), role: "programme_admin" as const };
    const activityId = await x.activity("submit");
    let base: string | null = null;
    let n = 0;
    const save = async (actor: typeof first) => {
      const r = await k.saveDraft(db, actor, { activityId, definition: definition([], `Invented ${++n}`), base });
      assert.ok(r.ok, JSON.stringify(r));
      base = r.hash;
      return r;
    };
    const who = async (versionId: string) =>
      (await c.query(`SELECT user_id FROM audit_log WHERE entity_id = $1 AND action = 'workbook.draft_saved' ORDER BY created_at`, [versionId])).rows.map((r) => r.user_id);
    const { versionId } = await save(first);
    for (let i = 0; i < 3; i++) await save(first);
    assert.deepEqual(await who(versionId), [first.id]);
    await save(second);
    await save(second);
    assert.deepEqual(await who(versionId), [first.id, second.id]);
    await save(first);
    assert.deepEqual(await who(versionId), [first.id, second.id, first.id], "who saved last is always the newest row");

    // The next draft of the same activity has its own row.
    await c.query(`UPDATE workbook_activity_versions SET published_at = now(), published_by_user_id = $2, content_sha256 = $3 WHERE id = $1`, [versionId, first.id, base]);
    const next = await save(first);
    assert.notEqual(next.versionId, versionId);
    assert.deepEqual(await who(next.versionId), [first.id]);

    for (const [minutes, rows] of [[59, 1], [61, 2]] as const) {
      const other = await x.activity("submit", { code: `OLD${minutes}` });
      const draft = await x.version(other, { definition: definition(), publish: false });
      await c.query(
        `INSERT INTO audit_log (user_id, action, entity_type, entity_id, created_at) VALUES ($1, 'workbook.draft_saved', 'workbook_activity_version', $2, now() - make_interval(mins => $3))`,
        [first.id, draft, minutes],
      );
      const { hash } = (await k.readDraft(db, first, { activityId: other })) as { hash: string };
      assert.ok((await k.saveDraft(db, first, { activityId: other, definition: definition([], "Later"), base: hash })).ok);
      assert.equal((await who(draft)).length, rows, `${minutes} minutes`);
    }
  }));

test("every editor action refuses every other role and a signed-out request, and nothing is written", { skip }, () =>
  inWorld("wbe-roles", async (x, c) => {
    const k = await curriculum();
    const db = drizzle(c);
    const w = await x.workbook("submit");
    const formActions = [
      "createModuleAction",
      "saveModuleAction",
      "orderModulesAction",
      "orderActivitiesAction",
      "createActivityAction",
      "duplicateActivityAction",
      "startDraftAction",
      "releaseModuleAction",
    ];
    const actions = await editorActions();
    assert.deepEqual(Object.keys(actions).filter((n) => n.endsWith("Action")).sort(), [...formActions, "loadDraftAction", "saveDraftAction"].sort(), "every editor action is checked here");
    const fields = {
      moduleId: x.module,
      moduleIds: x.module,
      activityId: w.activity,
      activityIds: w.activity,
      code: "ROLE",
      title: "Invented",
      start: "reflection",
      cohortId: x.cohort,
    };
    const state = async () =>
      JSON.stringify([
        (await c.query(`SELECT code, content, position FROM workbook_modules WHERE programme_id = $1 ORDER BY id`, [ASCEND])).rows,
        await activitiesOf(c, x.module),
        await versionsOf(c, w.activity),
        (await c.query(`SELECT count(*)::int AS n FROM workbook_releases WHERE activity_id = $1`, [w.activity])).rows[0],
      ]);
    const before = await state();
    const changed = definition([], "Invented change");
    const base = (await k.readDraft(db, adminOf(x), { activityId: w.activity })) as { hash: string };
    const roles: (TestUser | null)[] = [null];
    for (const role of ["teacher", "mentor", "observer", "member"]) roles.push({ id: await x.f.user(role, `wbe-${role}`), role });
    for (const who of roles) {
      signIn(who);
      for (const name of formActions) {
        const r = await outcome(async () => actions[name](form(fields)));
        assert.equal(r.kind, "redirect", `${who?.role}: ${name}`);
        assert.match((r as { location: string }).location, who ? /^\/forbidden$/ : /^\/login/, `${who?.role}: ${name}`);
      }
      // These two answer instead of leaving the page, so that nothing typed is lost.
      const refusal = who ? "forbidden" : "signed_out";
      assert.deepEqual(await actions.saveDraftAction({ activityId: w.activity, definition: changed, base: base.hash }), { ok: false, error: refusal });
      assert.deepEqual(await actions.loadDraftAction(w.activity), { ok: false, error: refusal });
      if (who) {
        const actor = { id: who.id, role: who.role as never };
        for (const r of [await k.editorDraft(db, actor, { activityId: w.activity }), await k.duplicateActivity(db, actor, { activityId: w.activity, code: "ROLE" })]) {
          assert.equal(!r.ok && r.error, "forbidden", who.role);
        }
      }
    }
    assert.equal(await state(), before, "nothing was written");
    for (const role of ["programme_admin", "super_admin"]) {
      signIn({ id: await x.f.user(role, `wbe-ok-${role}`), role });
      assert.equal((await actions.loadDraftAction(w.activity)).ok, true, role);
    }
  }));

// ── the editor itself, worked through its own handlers ──────────────────────

type El = { type: unknown; key: unknown; props: Record<string, any> };

/** Every element of a tree, components included (left unexpanded). */
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) for (const n of node) all(n, out);
  else if (node && typeof node === "object" && "props" in node) {
    out.push(node as El);
    all((node as El).props.children, out);
  }
  return out;
}
const named = (node: unknown, component: string) => all(node).filter((e) => typeof e.type === "function" && (e.type as { name: string }).name === component);
const byId = (node: unknown, id: string) => all(node).find((e) => typeof e.type === "string" && e.props.id === id);
const buttonNamed = (node: unknown, text: string) => all(node).find((e) => e.type === "button" && textOf(e) === text);

const routed: string[] = [];
function withRouter() {
  const { AppRouterContext } = webRequire("next/dist/shared/lib/app-router-context.shared-runtime") as { AppRouterContext: { _currentValue: unknown } };
  AppRouterContext._currentValue = { push: (u: string) => routed.push(u), refresh: () => routed.push("refresh"), replace: () => undefined, back: () => undefined, forward: () => undefined, prefetch: () => undefined };
}

const editorModule = () => import(`${WEB}/components/workbook/editor/Editor.tsx`);
const modelModule = () => import(`${WEB}/components/workbook/editor/model.ts`);

/** The activity page as it is now, for an administrator. */
async function activityPage(x: World, activityId: string, query: Record<string, string> = {}) {
  signIn({ id: x.admin, role: "programme_admin" });
  const { default: Page } = await import(`${BASE}/[activityId]/page.tsx`);
  return Page({ params: Promise.resolve({ activityId }), searchParams: Promise.resolve(query) });
}

/** The editor the page puts on the screen, mounted with the page's own properties. */
async function openEditor(x: World, activityId: string) {
  const { Editor } = await editorModule();
  const element = named(await activityPage(x, activityId), "Editor")[0];
  assert.ok(element, "the page shows the editor");
  withRouter();
  signIn({ id: x.admin, role: "programme_admin" });
  const props = { ...element.props };
  const m = mount(Editor, props as never, { intl: "en", effects: true });
  mounted.push(m);
  const at = (id: string) => {
    const found = byId(m.tree, id);
    assert.ok(found, `no field ${id}`);
    return found;
  };
  return {
    m,
    at,
    type(id: string, value: string) {
      at(id).props.onChange({ target: { value } });
      m.rerender();
    },
    press(id: string) {
      at(id).props.onClick({ preventDefault: () => undefined });
      m.rerender();
    },
    tick(id: string) {
      at(id).props.onChange({ target: {} });
      m.rerender();
    },
    open(part: number, block: number) {
      const id = `f-parts-${part}-blocks-${block}`;
      if (!at(id).props["aria-expanded"]) this.press(id);
    },
    html: () => render(withAppRouter(m.tree)),
    /** What router.refresh() does: the page is read again and the editor is given its new properties. */
    async refresh() {
      Object.assign(props, named(await activityPage(x, activityId), "Editor")[0]!.props);
      signIn({ id: x.admin, role: "programme_admin" });
      m.rerender();
    },
  };
}

const newest = async (c: Client, activityId: string) => (await versionsOf(c, activityId)).at(-1)!;

async function until<T>(what: string, look: () => Promise<T | null | undefined | false>, ms = 15_000): Promise<T> {
  for (const end = Date.now() + ms; ; ) {
    const found = await look();
    if (found) return found;
    assert.ok(Date.now() < end, `timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const visibleText = (html: string) => decodeEntities(html.replace(/<(style|script)[\s\S]*?<\/\1>/g, "").replace(/<[^>]*>/g, " "));

/** Every control has a name, and every handler sits on something the keyboard reaches. */
function keyboardReaches(html: string, tree: unknown) {
  const labelled = new Set([...openingTags(html, "label")].map((l) => attr(l, "for")).filter(Boolean));
  // Controls inside a <label> are named by it.
  const bare = html.replace(/<label\b[\s\S]*?<\/label>/g, "");
  for (const tag of ["input", "select", "textarea"]) {
    for (const control of openingTags(bare, tag)) {
      if (attr(control, "type") === "hidden") continue;
      assert.ok(labelled.has(attr(control, "id")) || attr(control, "aria-label"), `a control without a label: ${control}`);
    }
  }
  assert.doesNotMatch(html, /draggable|tabindex="[1-9]/);
  for (const e of all(tree)) {
    if (typeof e.type !== "string") continue;
    const handlers = Object.keys(e.props).filter((k) => /^on[A-Z]/.test(k) && typeof e.props[k] === "function");
    if (handlers.length) assert.match(e.type, /^(button|input|select|textarea|a|form)$/, `${handlers} on <${e.type}>`);
  }
}

// ── round trip ──────────────────────────────────────────────────────────────

/** Every kind of block with what it may hold, invented. `has` decides what is optional. */
function everyKind(has: () => boolean) {
  let n = 0;
  const id = (p: string) => `${p}-${++n}`;
  const t = () => ({ en: `en ${++n}`, ...(has() ? { hi: `hi ${n}` } : {}), ...(has() ? { bo: `bo ${n}` } : {}) });
  const some = <T extends object>(k: T): T | object => (has() ? k : {});
  const uuid = () => randomUUID();
  const options = () => [{ id: "constructor", label: t() }, { id: id("opt"), label: t() }];
  const choiceOptions = options();
  const controller = { id: id("pick"), type: "choice", label: t(), multiple: true, required: has(), options: choiceOptions, ...some({ help: t() }), ...some({ max: 1 }), ...some({ groups: [{ id: id("grp"), label: t(), options: choiceOptions.map((o) => o.id) }] }) };
  const when = () => some({ showIf: { block: controller.id, is: [choiceOptions[1]!.id] } });
  const practiceOptions = options();
  const blocks = [
    controller,
    { id: id("text"), type: "text", body: t(), ...when() },
    { id: id("read"), type: "reading", title: t(), sections: [{ paragraphs: [t(), t()], ...some({ heading: t() }) }, { paragraphs: [t()] }], ...some({ mediaId: uuid() }), ...when() },
    { id: id("cards"), type: "cards", cards: [{ id: id("card"), title: t(), body: [{ label: t(), text: t() }, { label: t(), text: t() }] }] },
    { id: id("video"), type: "video", mediaId: uuid(), title: t() },
    { id: id("ack"), type: "acknowledge", label: t(), required: has() },
    { id: id("long"), type: "longText", label: t(), required: has(), ...some({ help: t() }), ...some({ max: 500 }), ...when() },
    { id: id("note"), type: "note", label: t(), ...some({ help: t() }), ...some({ words: [{ id: id("list"), label: t(), words: [t(), t()] }] }) },
    { id: id("short"), type: "shortText", label: t(), required: has(), ...some({ help: t() }), ...some({ max: 90 }) },
    { id: id("table"), type: "rows", label: t(), columns: [{ id: id("col"), label: t(), ...some({ max: 40 }) }], rows: [{ id: id("row"), label: t() }], ...some({ minRows: 0 }), ...some({ help: t() }) },
    { id: id("slots"), type: "rows", label: t(), columns: [{ id: id("col"), label: t() }], slots: 3 },
    { id: id("prac"), type: "practice", label: t(), ...some({ help: t() }), items: [{ id: id("item"), prompt: t(), options: practiceOptions, ...some({ correct: ["constructor"] }), ...some({ explanation: t() }) }] },
    { id: id("class"), type: "classActivity", title: t(), steps: [{ id: id("step"), text: t(), ...some({ minutes: 5 }) }], ...some({ group: t() }), ...some({ materials: t() }), ...some({ roles: [{ id: id("role"), label: t(), text: t() }] }) },
    { id: id("dia"), type: "diagram", title: t(), levels: [{ boxes: [t()] }, { boxes: [t(), t()] }], explanation: t() },
    { id: id("img"), type: "image", mediaId: uuid(), alt: t(), ...some({ caption: t() }) },
    { id: id("file"), type: "file", mediaId: uuid(), title: t() },
    { id: id("link"), type: "link", url: "https://example.test/page", title: t(), source: t() },
    { id: id("up"), type: "upload", label: t(), ...some({ help: t() }) },
  ];
  return {
    schema: 1,
    title: t(),
    purpose: t(),
    ...some({ reviewed: ["hi"] }),
    parts: [
      { id: id("part"), title: t(), blocks: blocks.slice(0, 9) },
      { id: id("part"), title: t(), blocks: blocks.slice(9) },
    ],
  };
}

/** What typing "~" after every text, and one more on every number, ought to give. */
function typedOver(v: unknown, key = ""): unknown {
  if (Array.isArray(v)) return v.map((x) => typedOver(x, key));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typedOver(x, k)]));
  if (typeof v === "string") return ["en", "hi", "bo", "url"].includes(key) ? `${v}~` : v;
  return typeof v === "number" && key !== "schema" ? v + 1 : v;
}

test("every kind of block has a field for everything it holds, and what is typed there is all that changes", { skip }, () =>
  inWorld("wbe-round", async (x, c) => {
    const k = await curriculum();
    const { parseActivity } = await import("../../packages/shared/src/workbook/index.ts");
    const db = drizzle(c);
    // All that is optional, none of it, and three mixtures.
    let seed = 7;
    const mixed = () => (seed = (seed * 48271) % 2147483647) % 2 === 0;
    for (const [round, has] of [() => true, () => false, mixed, mixed, mixed].entries()) {
      const original = everyKind(has);
      assert.deepEqual(parseActivity(original), { ok: true, activity: original }, `round ${round}: the fixture is a whole activity`);
      const activityId = await x.activity("submit");
      // Stored as it is, marks of review and all.
      assert.ok((await k.saveDraft(db, adminOf(x), { activityId, definition: original, base: null, reviewers: { hi: "Invented Reviewer" } })).ok, `round ${round}`);
      const u = await openEditor(x, activityId);
      u.tick("f-translations");
      const done = new Set<string>();
      const typeAll = () => {
        for (const e of all(u.m.tree)) {
          const id = String(e.props.id ?? "");
          const typed = e.type === "textarea" || (e.type === "input" && !["checkbox", "radio", "hidden"].includes(e.props.type));
          if (!typed || !/^f-(title|purpose|parts)-/.test(id) || done.has(id)) continue;
          done.add(id);
          // A translation that was not there stays away when nothing is typed into it.
          if (e.props.value === "") continue;
          u.at(id).props.onChange({ target: { value: e.props.inputMode === "numeric" ? String(Number(e.props.value) + 1) : `${e.props.value}~` } });
        }
        u.m.rerender();
      };
      typeAll();
      original.parts.forEach((p, i) =>
        p.blocks.forEach((b, j) => {
          u.open(i, j);
          typeAll();
          // Nothing of the block that is chosen or ticked is shown otherwise than it is.
          const ticks = all(u.m.tree).filter((e) => e.type === "input" && e.props.type === "checkbox" && String(e.props.id).startsWith(`f-parts-${i}-blocks-${j}-`));
          for (const e of ticks) assert.equal(typeof e.props.checked, "boolean", `${b.type} ${e.props.id}`);
          const chosen = all(u.m.tree).filter((e) => e.type === "select" && String(e.props.id) === `f-parts-${i}-blocks-${j}-mediaId`);
          for (const e of chosen) assert.equal(e.props.value, (b as { mediaId?: string }).mediaId ?? "");
          keyboardReaches("", u.m.tree);
        }),
      );
      u.m.unmount();
      const expected = canonicalJson(typedOver(original));
      await until(`round ${round} saved`, async () => canonicalJson((await newest(c, activityId)).definition) === expected).catch(async (err) => {
        assert.equal(canonicalJson((await newest(c, activityId)).definition), expected, String(err));
      });
    }
  }));

// ── the measure ─────────────────────────────────────────────────────────────

test("a person who types only words builds a reflection, checks it at phone width, publishes it and releases it", { skip }, () =>
  inWorld("wbe-walk", async (x, c) => {
    signIn({ id: x.admin, role: "programme_admin" });
    const actions = await editorActions();
    // A module, from the form on the workbook page.
    const made = await outcome(async () => actions.createModuleAction(form({ code: `W${x.t.slice(-6)}`, title: "Invented walk module" })));
    const moduleId = /\/module\/([0-9a-f-]{36})\?notice=saved$/.exec((made as { location: string }).location)?.[1];
    assert.ok(moduleId, JSON.stringify(made));
    x.f.defer(`DELETE FROM workbook_modules WHERE id = $1`, [moduleId]);
    for (const sql of [
      `DELETE FROM workbook_activities WHERE module_id = $1`,
      `DELETE FROM workbook_activity_versions WHERE activity_id IN (SELECT id FROM workbook_activities WHERE module_id = $1)`,
      `WITH gone AS (DELETE FROM workbook_releases WHERE activity_id IN (SELECT id FROM workbook_activities WHERE module_id = $1) RETURNING assignment_id) DELETE FROM assignments WHERE id IN (SELECT assignment_id FROM gone)`,
    ]) {
      x.f.defer(sql, [moduleId]);
    }
    const started = await outcome(async () => actions.createActivityAction(form({ moduleId, code: "R1", start: "reflection" })));
    const activityId = /workbook\/([0-9a-f-]{36})\?notice=saved$/.exec((started as { location: string }).location)?.[1];
    assert.ok(activityId, JSON.stringify(started));

    let u = await openEditor(x, activityId);
    let html = await u.html();
    assert.match(html, /data-problems="[1-9]/, "what is not written yet is listed");
    assert.ok(!named(u.m.tree, "SubmitButton").some((b) => b.props.action === "workbookPublish"), "nothing to publish yet");

    u.type("f-title-en", "Invented reflection");
    u.type("f-purpose-en", "Think about one invented lesson.");
    u.type("f-parts-0-title-en", "Your lesson");
    for (const [j, field, words] of [[0, "body", "Remember one lesson."], [1, "label", "What went well?"], [2, "label", "A thought for yourself"]] as const) {
      u.open(0, j);
      u.type(`f-parts-0-blocks-${j}-${field}-en`, words);
    }
    // Saved by itself after the pause, without a press.
    await until("autosave", async () => (await newest(c, activityId)).definition.parts[0].blocks[2].label.en === "A thought for yourself");
    await until("the editor knows it is saved", async () => {
      u.m.rerender();
      return textOf(u.m.tree).includes("Saved");
    });
    u.m.unmount();

    // Drawn again: no problems, the preview at phone width, and Publish.
    const phone = await render(withAppRouter(await activityPage(x, activityId, { width: "phone" })));
    assert.match(phone, /data-preview="phone"/);
    assert.match(phone, /Remember one lesson\./);
    u = await openEditor(x, activityId);
    html = await u.html();
    assert.doesNotMatch(html, /data-problems/);
    keyboardReaches(html, u.m.tree);
    const seen = openingTags(html, "input").find((i) => attr(i, "name") === "seen");
    const publish = named(u.m.tree, "SubmitButton").find((b) => b.props.action === "workbookPublish");
    assert.equal(publish?.props.disabled, false);
    u.m.unmount();
    const published = await outcome(async () => (await import(`${BASE}/actions.ts`)).publishAction(form({ activityId, seen: attr(seen!, "value")! })));
    assert.match((published as { location: string }).location, /notice=published/);

    // The whole module, from its page.
    const { default: ModulePage } = await import(`${BASE}/module/[moduleId]/page.tsx`);
    const step = await render(withAppRouter(await ModulePage({ params: Promise.resolve({ moduleId }), searchParams: Promise.resolve({ step: "release", cohortId: x.cohort }) })));
    const fields = new FormData();
    for (const input of openingTags(step, "input")) {
      const [name, value] = [attr(input, "name"), attr(input, "value")];
      if (name && !name.startsWith("$")) fields.append(name, value ?? "");
    }
    for (const select of elements(step, "select")) {
      const option = openingTags(select.inner, "option").find((o) => / selected/.test(o)) ?? openingTags(select.inner, "option")[0]!;
      fields.append(attr(select.open, "name")!, attr(option, "value")!);
    }
    assert.equal(fields.getAll("pick").length, 1);
    const released = await outcome(async () => actions.releaseModuleAction(fields));
    assert.match((released as { location: string }).location, /notice=released#releases$/, JSON.stringify(released));
    const rows = (await c.query(`SELECT done_policy, required, cohort_id FROM workbook_releases WHERE activity_id = $1`, [activityId])).rows;
    assert.deepEqual(rows, [{ done_policy: "submit", required: true, cohort_id: x.cohort }]);
  }));

test("no screen says definition or JSON, and no id the editor made is ever written where it is read", { skip }, () =>
  inWorld("wbe-words", async (x, c) => {
    const k = await curriculum();
    const { fromTemplate, newBlock, blocksOf, FIELDS } = await modelModule();
    const activityId = await x.activity("submit");
    const d = fromTemplate("reflection");
    d.parts[0].blocks.push(...Object.keys(FIELDS).map((type) => newBlock(type as never)));
    assert.ok((await k.saveDraft(drizzle(c), adminOf(x), { activityId, definition: d, base: null })).ok);
    const ids = JSON.stringify(d).match(/n[0-9a-z]{10}/g)!;
    assert.ok(ids.length > 20);

    const u = await openEditor(x, activityId);
    u.tick("f-translations");
    const screens: string[] = [];
    for (let j = 0; j < blocksOf(d).length; j++) {
      u.open(0, j);
      const html = await u.html();
      screens.push(html);
      keyboardReaches(html, u.m.tree);
    }
    u.m.unmount();
    const { default: Home } = await import(`${BASE}/page.tsx`);
    const { default: ModulePage } = await import(`${BASE}/module/[moduleId]/page.tsx`);
    signIn({ id: x.admin, role: "programme_admin" });
    screens.push(await render(withAppRouter(await Home({ searchParams: Promise.resolve({}) }))));
    screens.push(await render(withAppRouter(await ModulePage({ params: Promise.resolve({ moduleId: x.module }), searchParams: Promise.resolve({}) }))));
    screens.push(await render(withAppRouter(await activityPage(x, activityId))));
    for (const html of screens) {
      const text = visibleText(html);
      assert.doesNotMatch(text, /definition|json/i);
      for (const id of ids) assert.ok(!text.includes(id), `an id is shown: ${id}`);
    }
  }));

test("each problem is a link that opens the block and lands on its field", { skip }, () =>
  inWorld("wbe-links", async (x, c) => {
    const k = await curriculum();
    const { placeOfProblem } = await modelModule();
    const activityId = await x.activity("submit");
    assert.ok((await k.saveDraft(drizzle(c), adminOf(x), { activityId, definition: unfinished(), base: null })).ok);
    const u = await openEditor(x, activityId);
    const links = () => all(u.m.tree).filter((e) => e.type === "a" && String(e.props.href).startsWith("#f-"));
    const found = (await k.editorDraft(drizzle(c), adminOf(x), { activityId })) as { definition: unknown };
    const problems = (await (await publishing()).draftProblems(drizzle(c), adminOf(x), { activityId })) as { problems: { where: string; code: string }[] };
    assert.equal(links().length, problems.problems.length);
    for (const [i, p] of problems.problems.entries()) {
      links()[i]!.props.onClick({ preventDefault: () => undefined });
      u.m.rerender();
      const at = placeOfProblem(found.definition, p.where);
      const target = at.ids.find((id: string) => byId(u.m.tree, id));
      // The field itself, not only the part it is in.
      assert.ok(target && (at.block === null || target.startsWith(`f-parts-${at.part}-blocks-${at.block}-`)), `${p.where} ${p.code} -> ${target}`);
    }
    u.m.unmount();
  }));

test("a photo alone cannot be released, and the problems list says so with a link to its part", { skip }, () =>
  inWorld("wbe-upload", async (x, c) => {
    const k = await curriculum();
    const activityId = await x.activity("confirm");
    const d = { schema: 1, title: { en: "Invented" }, purpose: { en: "Invented" }, parts: [{ id: "one", title: { en: "Send" }, blocks: [{ id: "photo", type: "upload", label: { en: "Send a photo" } }] }] };
    assert.ok((await k.saveDraft(drizzle(c), adminOf(x), { activityId, definition: d, base: null })).ok);
    const u = await openEditor(x, activityId);
    const html = await u.html();
    assert.match(html, /data-problems="1"/);
    assert.match(visibleText(html), /cannot be released/);
    assert.ok(all(u.m.tree).some((e) => e.type === "a" && e.props.href === "#f-parts-0-blocks-0"));
    // One upload box in an activity: a second is not offered.
    assert.ok(!all(byId(u.m.tree, "f-parts-0-add")).some((e) => e.type === "option" && e.props.value === "upload"));
    assert.ok(!named(u.m.tree, "SubmitButton").some((b) => b.props.action === "workbookPublish"));
    u.m.unmount();
  }));

// ── is it still the same question? ──────────────────────────────────────────

test("a published question keeps its id only when publishing allows it, and only after being asked", { skip }, () =>
  inWorld("wbe-same", async (x, c) => {
    const activityId = await x.activity("submit");
    await x.version(activityId, { definition: definition() });
    let u = await openEditor(x, activityId);
    const publishButton = () => named(u.m.tree, "SubmitButton").find((b) => b.props.action === "workbookPublish");
    // Reworded: asked, and Publish waits for the answer.
    u.open(1, 1);
    u.type("f-parts-1-blocks-1-label-en", "Say why, in your own words");
    assert.equal(publishButton(), undefined, "nothing is a draft yet");
    await until("saved", async () => (await newest(c, activityId)).version_no === 2);
    assert.ok(routed.includes("refresh"), "a save asks for the page again");
    await u.refresh();
    assert.match(textOf(u.m.tree), /Is it still the same question\?/);
    assert.equal(publishButton()!.props.disabled, true);
    buttonNamed(u.m.tree, "Yes, the same question")!.props.onClick();
    u.m.rerender();
    assert.equal(publishButton()!.props.disabled, false);
    assert.equal((await newest(c, activityId)).definition.parts[1].blocks[1].id, "why");
    // Changed again: asked again. "No" gives it a new id and nothing else.
    u.type("f-parts-1-blocks-1-label-en", "Now say something else");
    assert.equal(publishButton()!.props.disabled, true);
    buttonNamed(u.m.tree, "No, a new question")!.props.onClick();
    u.m.rerender();
    u.m.unmount();
    const renamed = await until("new id saved", async () => {
      const v = (await newest(c, activityId)).definition.parts[1].blocks[1];
      return v.id !== "why" && v;
    });
    assert.match(renamed.id, /^[a-z][a-z0-9-]{1,39}$/);
    assert.deepEqual({ ...renamed, id: "why" }, { id: "why", type: "longText", label: { en: "Now say something else" }, required: true });
  }));

test("changing the choices of a published question offers a new question or the published one, never yes", { skip }, () =>
  inWorld("wbe-options", async (x, c) => {
    const activityId = await x.activity("submit");
    const published = definition();
    Object.assign(published.parts[1]!.blocks[1]!, { showIf: { block: "pick", is: ["yes"] } });
    await x.version(activityId, { definition: published });
    const u = await openEditor(x, activityId);
    u.open(1, 0);
    // A third choice, added by its button.
    u.press("f-parts-1-blocks-0-options");
    u.type("f-parts-1-blocks-0-options-2-label-en", "Perhaps");
    assert.match(textOf(u.m.tree), /has other choices or another kind than the published question/);
    assert.equal(buttonNamed(u.m.tree, "Yes, the same question"), undefined);
    buttonNamed(u.m.tree, "Make it a new question")!.props.onClick();
    u.m.rerender();
    u.m.unmount();
    const draft = await until("renamed", async () => {
      const v = await newest(c, activityId);
      return v.version_no === 2 && v.definition.parts[1].blocks[0].id !== "pick" && v.definition.parts[1].blocks[0].options.length === 3 && v.definition;
    });
    assert.deepEqual(draft.parts[1].blocks[1].showIf, { block: draft.parts[1].blocks[0].id, is: ["yes"] });
    const fine = await (await publishing()).draftProblems(drizzle(c), adminOf(x), { activityId });
    assert.deepEqual(fine, { ok: true, problems: [] });
  }));

test("an id a block has had keeps its kind for ever, a word like constructor included", async () => {
  const { questionChecks } = await modelModule();
  const { publishedBlocks } = await import(`${WEB}/lib/workbook/admin-view.ts`);
  const q = (id: string, type: string, en: string, more: object = {}) => ({ id, type, label: { en }, ...more });
  const version = (...blocks: object[]) => ({ schema: 1, parts: [{ id: "p1", title: { en: "P" }, blocks }] });
  const published = publishedBlocks([version(q("constructor", "longText", "Why?"), { id: "intro", type: "text", body: { en: "A" } }) as never, null]);
  assert.deepEqual(questionChecks(version(q("constructor", "longText", "Why?")), published), []);
  assert.deepEqual(questionChecks(version(q("constructor", "shortText", "Why?")), published).map((c: { kind: string }) => c.kind), ["changed"]);
  assert.deepEqual(questionChecks(version(q("constructor", "longText", "Where?")), published).map((c: { kind: string }) => c.kind), ["reworded"]);
  // Another kind of help or limit is the same question; other words in a text that asks nothing are not asked about.
  assert.deepEqual(questionChecks(version(q("constructor", "longText", "Why?", { max: 90, help: { en: "h" }, required: false }), { id: "intro", type: "text", body: { en: "B" } }), published), []);
  assert.deepEqual(questionChecks(version(q("tostring", "longText", "Why?")), published), []);
});

// ── two administrators, and lost replies ────────────────────────────────────

test("two administrators on one draft: nothing is overwritten, both texts are shown and both are kept", { skip }, () =>
  inWorld("wbe-two", async (x, c) => {
    const k = await curriculum();
    const db = drizzle(c);
    const second = { id: await x.f.user("programme_admin", "wbe-second"), role: "programme_admin" as const };
    await c.query(`UPDATE users SET name = 'Invented Second' WHERE id = $1`, [second.id]);
    const activityId = await x.activity("submit");
    const start = definition();
    const first = await k.saveDraft(db, adminOf(x), { activityId, definition: start, base: null });
    const u = await openEditor(x, activityId);

    // The other administrator changes the introduction and the choice question's words.
    const theirs = structuredClone(start);
    (theirs.parts[0]!.blocks[0] as { body: { en: string } }).body.en = "Their introduction.";
    (theirs.parts[1]!.blocks[1] as { label: { en: string } }).label.en = "Their why";
    assert.ok((await k.saveDraft(db, second, { activityId, definition: theirs, base: first.hash })).ok);

    // This one changes the same question and the title.
    u.open(1, 1);
    u.type("f-parts-1-blocks-1-label-en", "My why");
    u.type("f-title-en", "My title");
    await until("conflict", async () => {
      u.m.rerender();
      return byId(u.m.tree, "f-conflict");
    });
    assert.equal(canonicalJson((await newest(c, activityId)).definition), canonicalJson(theirs), "theirs stands until a choice is made");
    const panel = visibleText(await u.html());
    assert.match(panel, /Invented Second/);
    for (const words of ["Their why", "My why", "Their introduction.", "My title", "Invented introduction."]) assert.ok(panel.includes(words), words);
    // What only one changed is chosen already; the question both changed is not.
    const save = () => buttonNamed(u.m.tree, "Save the chosen text")!;
    assert.equal(save().props.disabled, true);
    const radios = all(u.m.tree).filter((e) => e.type === "input" && e.props.type === "radio");
    assert.equal(radios.length, 6);
    assert.equal(radios.filter((r) => r.props.checked).length, 2);
    // Theirs for the question.
    const undecided = radios.filter((r) => !radios.some((o) => o.props.name === r.props.name && o.props.checked));
    undecided[1]!.props.onChange();
    u.m.rerender();
    assert.equal(save().props.disabled, false);
    save().props.onClick();
    const merged = await until("merged", async () => {
      const v = (await newest(c, activityId)).definition;
      return v.title.en === "My title" && v;
    });
    assert.equal(merged.parts[0].blocks[0].body.en, "Their introduction.");
    assert.equal(merged.parts[1].blocks[1].label.en, "Their why");
    u.m.unmount();
  }));

test("a save whose answer was lost is not read as somebody else's change", { skip }, () =>
  inWorld("wbe-lost", async (x, c) => {
    const { Autosave } = await import(`${WEB}/components/workbook/editor/autosave.ts`);
    const actions = await editorActions();
    const activityId = await x.activity("submit");
    signIn({ id: x.admin, role: "programme_admin" });
    const start = definition();
    const first = await actions.saveDraftAction({ activityId, definition: start, base: null });
    let lose = true;
    const store = new Autosave(activityId, start, (first as { hash: string }).hash, [], {
      save: async (input: never) => {
        const reply = await actions.saveDraftAction(input);
        if (lose) {
          lose = false;
          throw new Error("the line dropped");
        }
        return reply;
      },
      load: actions.loadDraftAction,
    }, () => undefined);
    store.change({ ...start, title: { en: "Once" } });
    assert.equal(await store.flush(), false);
    assert.equal(store.trouble, "retry");
    // She goes on writing before the retry.
    store.change({ ...start, title: { en: "Twice" } });
    assert.equal(await store.flush(), true);
    assert.equal(store.conflict, null);
    assert.equal((await newest(c, activityId)).definition.title.en, "Twice");
    // Signed out: it says so and keeps what was written.
    signIn(null);
    store.change({ ...start, title: { en: "Thrice" } });
    assert.equal(await store.flush(), false);
    assert.equal(store.trouble, "signed_out");
    assert.equal(store.draft.title && (store.draft.title as { en: string }).en, "Thrice");
    assert.equal(store.unsaved, true);
    signIn({ id: x.admin, role: "programme_admin" });
    assert.equal(await store.flush(), true);
    assert.equal((await newest(c, activityId)).definition.title.en, "Thrice");
  }));

test("merging keeps what either added, and what one changed in a part the other took away", async () => {
  const { differences, merge } = await import(`${WEB}/components/workbook/editor/merge.ts`);
  const text = (id: string, en: string) => ({ id, type: "text", body: { en } });
  const part = (id: string, ...blocks: object[]) => ({ id, title: { en: id }, blocks });
  const d = (...parts: object[]) => ({ schema: 1, title: { en: "T" }, purpose: { en: "P" }, parts });
  const base = d(part("p1", text("a", "1"), text("b", "1")), part("p2", text("c", "1")));
  // Mine: moved b before a, added m. Theirs: removed p2 wholly, added t after b.
  const mine = d(part("p1", text("b", "1"), text("a", "1"), text("m", "mine")), part("p2", text("c", "2")));
  const theirs = d(part("p1", text("a", "1"), text("b", "1"), text("t", "theirs")));
  const found = differences(base, mine, theirs);
  const suggested = Object.fromEntries(found.map((x: { key: string; suggest: string | null }) => [x.key, x.suggest]));
  assert.deepEqual(suggested, { "block:m": "mine", "block:t": "theirs", "block:c": null, "part:p2": "theirs", order: "mine" });
  const merged = merge(mine, theirs, { ...suggested, "block:c": "mine" } as never);
  assert.deepEqual(merged, d(part("p1", text("b", "1"), text("t", "theirs"), text("a", "1"), text("m", "mine")), part("p2", text("c", "2"))));
  // Theirs for the block as well: the part goes with it.
  const gone = merge(mine, theirs, { ...suggested, "block:c": "theirs" } as never) as { parts: { id: string }[] };
  assert.deepEqual(gone.parts.map((p) => p.id), ["p1"]);
});

// ── order, deletion, conditions ─────────────────────────────────────────────

test("parts and blocks move by buttons, a condition is picked by words, and deleting written text asks", { skip }, () =>
  inWorld("wbe-move", async (x, c) => {
    const k = await curriculum();
    const activityId = await x.activity("submit");
    assert.ok((await k.saveDraft(drizzle(c), adminOf(x), { activityId, definition: definition(), base: null })).ok);
    const u = await openEditor(x, activityId);
    const press = (label: string) => {
      const b = all(u.m.tree).find((e) => e.type === "button" && e.props["aria-label"] === label);
      assert.ok(b, label);
      b.props.onClick();
      u.m.rerender();
    };
    const focused: string[] = [];
    const g = globalThis as Record<string, unknown>;
    // An effect runs before the new tree is handed back, so the stand-in only records what was asked for.
    g.document = { getElementById: (id: string) => ({ focus: () => focused.push(id) }) };
    try {
      // The note goes up, past the written answer.
      press("Move up: Private note: For yourself");
      u.m.rerender();
      assert.equal(focused.at(-1), "f-parts-1-blocks-1-up", "the keyboard stays on the button it pressed");
      // A block at the top of its part moves to the end of the part before.
      press("Move up: Question with choices: Pick one");
      u.m.rerender();
      assert.equal(focused.at(-1), "f-parts-0-blocks-2-up");
    } finally {
      delete g.document;
    }
    // Nothing in front of the introduction can decide whether it is shown.
    u.open(0, 0);
    assert.equal(byId(u.m.tree, "f-parts-0-blocks-0-showIf"), undefined);
    // The answer is shown only for "Yes": the choice is picked by its words.
    u.open(1, 1);
    const select = byId(u.m.tree, "f-parts-1-blocks-1-showIf")!;
    const choice = all(select).find((e) => e.type === "option" && textOf(e) === "Pick one")!;
    select.props.onChange({ target: { value: choice.props.value } });
    u.m.rerender();
    const yes = all(u.m.tree).find((e) => e.type === "label" && textOf(e) === "Yes")!;
    all(yes).find((e) => e.type === "input")!.props.onChange();
    u.m.rerender();
    // Deleting a written block asks; an empty one goes at once.
    const asks = named(u.m.tree, "ConfirmButton").filter((b) => b.props.action === "workbookDelete");
    assert.ok(asks.some((b) => b.props["aria-label"] === "Delete: Text: Invented introduction."));
    u.press("f-parts-1-blocks");
    assert.ok(buttonNamed(u.m.tree, "Delete"), "the new, empty block");
    press("Delete: Text: not written yet");
    u.m.unmount();
    const saved = await until("saved", async () => {
      const v = (await newest(c, activityId)).definition;
      return v.parts[1].blocks.some((b: { showIf?: { is: string[] } }) => b.showIf?.is.length) && v;
    });
    assert.deepEqual(saved.parts[0].blocks.map((b: { id: string }) => b.id), ["intro", "seen", "pick"]);
    assert.deepEqual(saved.parts[1].blocks.map((b: { id: string }) => b.id), ["own-note", "why"]);
    assert.deepEqual(saved.parts[1].blocks[1].showIf, { block: "pick", is: ["yes"] });
    // The same through the server: publishable.
    assert.deepEqual(await (await publishing()).draftProblems(drizzle(c), adminOf(x), { activityId }), { ok: true, problems: [] });
  }));

test("two versions are compared by wording, block by block, without ids", { skip }, () =>
  inWorld("wbe-compare", async (x) => {
    const activityId = await x.activity("submit");
    await x.version(activityId, { definition: definition() });
    const changed = definition();
    (changed.parts[1]!.blocks[0] as { options: { label: { en: string } }[] }).options[1]!.label.en = "Not yet";
    await x.version(activityId, { definition: changed });
    const third = definition([], "Invented third");
    await x.version(activityId, { definition: third });
    const two = visibleText(await render(withAppRouter(await activityPage(x, activityId, { compare: "2" }))));
    assert.match(two, /Part 2, item 1, Question with choices, Choice 2, Words of the choice\s+No\s+Not yet/);
    const far = visibleText(await render(withAppRouter(await activityPage(x, activityId, { compare: "3", with: "1" }))));
    assert.match(far, /title \[en\]\s+Invented activity\s+Invented third/);
    assert.doesNotMatch(far, /Not yet/);
  }));

// ── leaving, and a page drawn again ─────────────────────────────────────────

test("leaving with unsaved text asks, a form waits for the text, and a saved page lets go", { skip }, () =>
  inWorld("wbe-leave", async (x, c) => {
    const k = await curriculum();
    const activityId = await x.activity("submit");
    assert.ok((await k.saveDraft(drizzle(c), adminOf(x), { activityId, definition: definition(), base: null })).ok);
    const listeners: Record<string, (e: unknown) => void> = {};
    const g = globalThis as Record<string, unknown>;
    const here = { pathname: `/admin/programmes/workbook/${activityId}`, href: `http://invented.test/admin/programmes/workbook/${activityId}` };
    g.window = { location: here, addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn), removeEventListener: () => undefined };
    try {
      const u = await openEditor(x, activityId);
      const event = (more: object = {}) => {
        const seen = { stopped: false };
        return { seen, e: { button: 0, preventDefault: () => (seen.stopped = true), stopPropagation: () => undefined, ...more } };
      };
      const link = (href: string, target: string | null = null) => event({ target: { closest: () => ({ getAttribute: (n: string) => (n === "href" ? href : target) }) } });
      for (const make of [() => link("/dashboard"), () => event(), () => event()]) {
        const [type, { e, seen }] = ["click", make()] as const;
        listeners[type]!(e);
        assert.equal(seen.stopped, false, "nothing to lose yet");
      }
      u.type("f-title-en", "Unsaved title");
      // Another view of this same page is not leaving: it sends the text and lets the press through.
      u.type("f-purpose-en", "Sent by a press");
      const view = link(`${here.pathname}?width=phone`);
      listeners.click!(view.e);
      assert.equal(view.seen.stopped, false);
      await until("sent by the press", async () => (await newest(c, activityId)).definition.purpose.en === "Sent by a press");
      u.type("f-title-en", "Unsaved again");
      const unload = event();
      listeners.beforeunload!(unload.e);
      assert.equal(unload.seen.stopped, true);
      const away = link("/dashboard");
      listeners.click!(away.e);
      u.m.rerender();
      assert.equal(away.seen.stopped, true);
      const box = named(u.m.tree, "ConfirmDialog")[0]!;
      assert.equal(box.props.action, "workbookLeave");
      // A release step draws the page without the editor, so it asks too.
      const step = link(`${here.pathname}?step=use`);
      listeners.click!(step.e);
      assert.equal(step.seen.stopped, true);
      // The problem links of the page itself, and a new tab, are not leaving it.
      for (const stays of [link("#f-title-en"), link("/admin/programmes/workbook/media", "_blank")]) {
        listeners.click!(stays.e);
        assert.equal(stays.seen.stopped, false);
      }
      box.props.onConfirm();
      assert.equal(routed.at(-1), "/dashboard");
      // Another form of this page, a release or an archive, is held and the text sent first.
      const sent = event();
      listeners.submit!(sent.e);
      u.m.rerender();
      assert.equal(sent.seen.stopped, true);
      assert.match(textOf(u.m.tree), /Saving your text first/);
      await until("saved", async () => (await newest(c, activityId)).definition.title.en === "Unsaved again");
      await until("the editor knows", async () => {
        const again = event();
        listeners.beforeunload!(again.e);
        return !again.seen.stopped;
      });
      u.m.unmount();
    } finally {
      delete g.window;
    }
  }));

test("a page drawn again with somebody else's draft offers it and takes nothing over by itself", { skip }, () =>
  inWorld("wbe-stale", async (x, c) => {
    const k = await curriculum();
    const db = drizzle(c);
    const activityId = await x.activity("submit");
    const first = await k.saveDraft(db, adminOf(x), { activityId, definition: definition(), base: null });
    const u = await openEditor(x, activityId);
    assert.ok((await k.saveDraft(db, adminOf(x), { activityId, definition: definition([], "Changed in another tab"), base: (first as { hash: string }).hash })).ok);
    await u.refresh();
    assert.match(textOf(u.m.tree), /Somebody else changed this draft\./);
    assert.equal(u.at("f-title-en").props.value, "Invented activity");
    buttonNamed(u.m.tree, "Show their version")!.props.onClick();
    u.m.rerender();
    assert.equal(u.at("f-title-en").props.value, "Changed in another tab");
    assert.doesNotMatch(textOf(u.m.tree), /Somebody else changed/);
    u.m.unmount();
  }));

// ── the media the picker offers ─────────────────────────────────────────────

test("the same text or link sent twice is one record", { skip }, () =>
  inWorld("wbe-media", async (x, c) => {
    const title = `Invented link ${x.t}`;
    x.f.defer(`DELETE FROM learning_media WHERE title LIKE $1`, [`${title}%`]);
    const { addMediaAction } = await import(`${BASE}/actions.ts`);
    signIn({ id: x.admin, role: "programme_admin" });
    const add = async (more: Record<string, string> = {}) => ((await outcome(async () => addMediaAction(form({ kind: "link", title, attribution: "Invented", ...more })))) as { location: string }).location;
    const first = await add();
    assert.match(first, /\?id=[0-9a-f-]{36}&notice=saved$/);
    assert.equal(await add({ title: `  ${title} ` }), first.replace("saved", "unchanged"));
    await add({ title: `${title} two` });
    await add({ licence: "Invented licence" });
    await add({ kind: "text" });
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM learning_media WHERE title LIKE $1`, [`${title}%`])).rows[0].n, 4);
  }));

test("the picker offers only what publishing would take, with its rights", { skip }, () =>
  inWorld("wbe-picker", async (x, c) => {
    const k = await curriculum();
    const file = (mime: string, n: number) => x.f.row("files", { bucket: "invented", object_key: `${x.t}/${n}`, mime_type: mime, kind: "attachment", status: "stored" });
    const picture = await x.media({ kind: "file", file_id: await file("image/png", 1), title: `Invented picture ${x.t}`, rights_status: "pending" });
    const pdf = await x.media({ kind: "file", file_id: await file("application/pdf", 2), title: `Invented paper ${x.t}` });
    const words = await x.media({ title: `Invented source ${x.t}` });
    const activityId = await x.activity("submit");
    const block = (id: string, type: string, more: object) => ({ id, type, ...more });
    const d = {
      schema: 1,
      title: { en: "Invented" },
      purpose: { en: "Invented" },
      parts: [{ id: "one", title: { en: "One" }, blocks: [block("pic", "image", { alt: { en: "A" } }), block("doc", "file", { title: { en: "B" } }), block("read", "reading", { title: { en: "C" }, sections: [] })] }],
    };
    assert.ok((await k.saveDraft(drizzle(c), adminOf(x), { activityId, definition: d, base: null })).ok);
    const u = await openEditor(x, activityId);
    const offered = (j: number) => {
      u.open(0, j);
      return all(byId(u.m.tree, `f-parts-0-blocks-${j}-mediaId`)).filter((e) => e.type === "option" && e.props.value);
    };
    for (const [j, only] of [[0, picture], [1, pdf], [2, words]] as const) {
      const ids = offered(j).map((o) => o.props.value);
      assert.ok(ids.includes(only), `block ${j}`);
      for (const other of [picture, pdf, words]) if (other !== only) assert.ok(!ids.includes(other), `block ${j}`);
    }
    assert.match(textOf(offered(0).find((o) => o.props.value === picture)), /waiting for approval/);
    u.open(0, 0);
    byId(u.m.tree, "f-parts-0-blocks-0-mediaId")!.props.onChange({ target: { value: picture } });
    u.m.rerender();
    u.m.unmount();
    await until("chosen", async () => (await newest(c, activityId)).definition.parts[0].blocks[0].mediaId === picture);
  }));
