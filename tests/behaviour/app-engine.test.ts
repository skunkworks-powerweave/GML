// The phone app itself (apps/mobile/src/core: accounts, API client, engine,
// store) in the place of the model of _phone.ts, on the hostile network of
// app-sync-random.test.ts and against the real routes. Two phones and the
// website of one person. A message is lost, or its answer is, or it arrives
// twice at once, or long after newer ones, or is turned away as too large or for
// now; she goes on writing while it is on its way; meanwhile the release stops
// and opens, a newer version comes, consent and enrolment change. When the
// network is well again: no text is lost, nothing was submitted twice, both
// phones hold what the server has, and the material of every activity.
//
// SYNC_ROUNDS and SYNC_SEED as there. All text is invented.

import { appProvider, closeAppDb, phone as api, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { needsDatabase } from "./_harness.js";
import { clockNow, fakePhone } from "./_mobile.ts";
import { Phone } from "./_phone.ts";
import { definition, workbookWorld, type Workbook } from "./_workbook-world.js";
import { Accounts, type Account } from "../../apps/mobile/src/core/account.ts";
import type { Net } from "../../apps/mobile/src/core/api.ts";
import type { Copy, Place, Value } from "../../apps/mobile/src/core/store.ts";
import { changeFirst, stepOf } from "../../apps/mobile/src/core/words.ts";
import type { SyncRequest } from "../../packages/shared/src/api-contracts/app/sync.ts";

const SEED = Number(process.env.SYNC_SEED ?? 20261223);
const ROUNDS = Number(process.env.SYNC_ROUNDS ?? 40);
const skip = needsDatabase();
let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;

before(async () => {
  if (skip) return;
  p = await appProvider();
  x = await workbookWorld(p.pg, "appeng");
});
after(async () => {
  if (skip) return;
  await x.finish();
  await p.close();
  await closeAppDb();
});

type Dice = ReturnType<typeof dice>;
/** mulberry32. */
function dice(seed: number) {
  let a = seed >>> 0;
  const roll = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (n: number) => Math.floor(roll() * n);
  return { chance: (share: number) => roll() < share, upTo, one: <T>(of: readonly T[]): T => of[upTo(of.length)]!, mixed: <T>(of: readonly T[]) => of.map((v) => [roll(), v] as const).sort((l, r) => l[0] - r[0]).map((v) => v[1]) };
}

type Wire = { status: number; text(): Promise<string> };
type Road = (token: string | null, message: SyncRequest) => Promise<Wire>;

/** One phone: the app's own accounts and engine, with the test's network under them. */
function realPhone(userId: string) {
  const device = fakePhone();
  let road: Road;
  const net: Net = async (url, init) => {
    const at = new URL(url);
    const path = at.pathname.replace("/api/app/v1/", "");
    const token = init.headers.authorization?.slice("Bearer ".length) ?? null;
    const json = init.body === undefined ? undefined : JSON.parse(init.body);
    if (path === "sync") return road(token, json as SyncRequest);
    await p.pg.query("DELETE FROM rate_limits WHERE key LIKE $1", [`app-%:${userId}`]);
    const r = path.startsWith("versions/")
      ? await api.version(token, path.slice("versions/".length), { query: at.search })
      : path === "session" && init.method === "POST"
        ? await api.post(json)
        : null;
    if (!r) throw new Error(`the test has no road to ${init.method} ${path}`);
    return { status: r.status, text: async () => r.raw };
  };
  const accounts = new Accounts({ base: "http://app.test", net, secrets: device.store, local: device.local, moment: clockNow, newId: randomUUID });
  const now = (): Account => accounts.current()!;
  return {
    accounts,
    set road(r: Road) {
      road = r;
    },
    get store() {
      return now().store;
    },
    sync: () => now().engine.sync(),
    // The surface of the model in _phone.ts, so that what she does reads the same in both tests.
    record: (at: Place) => now().store.activity(at),
    shown: (at: Place, q: string) => now().store.shown(at, q),
    shownNote: (at: Place, block: string) => now().store.shownNote(at, block),
    type: (at: Place, q: string, v: Value) => now().store.type(at, q, v),
    note: (at: Place, block: string, body: string) => now().store.note(at, block, body),
    deleteNote: (at: Place, block: string) => now().store.deleteNote(at, block),
    tick: (at: Place, part: string) => now().store.tick(at, part),
    begin: (at: Place, part: string) => now().store.position(at, { part }),
    finish: (at: Place) => now().store.finish(at),
    submit: (at: Place) => now().store.submit(at, now().store.screen(at)),
    settle: (c: Copy, erase: boolean) => now().store.settle(c, erase),
    copies: () => now().store.copies(),
    outbox: () => now().store.waiting().map((r) => r.change),
    kept: () => now().store.kept().map((r) => r.change),
    held() {
      const s = now().store;
      const by = <T>(of: T[], key: (t: T) => string) => Object.fromEntries(of.map((t) => [key(t), t] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
      return {
        enrolments: s.enrolments(),
        media: s.media(),
        activities: by(s.activities(), (a) => `${a.enrolmentId}/${a.id}`),
        notes: by(s.notes(), (n) => n.id),
        copies: by(s.copies(), (c) => c.id),
      };
    },
  };
}
type RealPhone = ReturnType<typeof realPhone>;

test(`the app's own engine, ${ROUNDS} rounds (seed ${SEED}): no text lost, nothing submitted twice, the server equals both phones`, { skip, timeout: 900_000 }, async (t) => {
  const { pg } = p;
  const { saveAnswers } = await import("../../apps/web/src/lib/workbook/draft.ts");
  const { saveNote, resolveSavedCopy } = await import("../../apps/web/src/lib/workbook/notes.ts");
  const { stopRelease, reopenRelease, useVersion, moveToNewVersion } = await import("../../apps/web/src/lib/workbook/release.ts");
  // The website works on the application's own pool, so it can be in the middle of something at the same time.
  const web = (webRequire("@gml/db") as { db: Parameters<typeof saveAnswers>[0] }).db;
  const admin = { id: x.admin, role: "programme_admin" as const };
  const main = dice(SEED);
  /** Each step has its own, so what happens at the same time does not change what comes after it. */
  const own = () => dice(main.upTo(2 ** 31));

  const me = await x.person("engine");
  let paper = await x.consent(me);
  const quiet = definition();
  quiet.parts[1]!.blocks = quiet.parts[1]!.blocks.filter((b) => b.type === "note"); // it hands nothing in, so it asks nothing
  const activity = await x.activity("confirm");
  const version = await x.version(activity, { definition: quiet });
  const works: Workbook[] = [
    await x.workbook("submit"),
    await x.workbook("submit"),
    { activity, version, cohort: x.cohort, policy: "confirm", ...(await x.release(activity, version, "confirm")) },
  ];
  const place = (w: Workbook) => ({ enrolment: me.enrolment, activity: w.activity });

  const post = async (token: string | null, m: SyncRequest): Promise<Wire> => {
    await pg.query("DELETE FROM rate_limits WHERE key = $1", [`app-sync:${me.user}`]);
    const r = await api.sync(token, m);
    assert.equal(r.status, 200, `${r.error} ${r.raw.slice(0, 300)}`);
    return { status: r.status, text: async () => r.raw };
  };
  const login = await p.account(me.user);
  const phones = [realPhone(me.user), realPhone(me.user)];
  for (const f of phones) {
    f.road = post;
    assert.deepEqual(await f.accounts.signIn(login.email, login.password), { ok: true });
    assert.equal(await f.sync(), "done");
    assert.deepEqual(f.store.missingContent(), []);
  }

  // ── what is remembered to check it by ─────────────────────────────────────
  /** Every text she wrote. */
  const written = new Set<string>();
  /** Those she had in front of her when she put another in its place, or threw them away. */
  const replaced = new Set<string>();
  let n = 0;
  let round = 0;
  const words = (over: Value | undefined | null) => {
    if (typeof over === "string") replaced.add(over);
    const s = `text ${++n}`;
    written.add(s);
    return s;
  };
  const did: Record<string, number> = {};
  const count = (what: string) => void (did[what] = (did[what] ?? 0) + 1);

  // ── what she does on a phone ──────────────────────────────────────────────
  const onPhone = (f: RealPhone, d: Dice) => {
    const w = d.one(works);
    const here = place(w);
    if (!f.record(here)?.version) return;
    const i = d.upTo(20);
    const answered = w.policy !== "confirm";
    if (i < 8 && answered) f.type(here, "why", words(f.shown(here, "why")));
    else if (i < 9 && answered) {
      const was = f.shown(here, "why");
      if (typeof was === "string") replaced.add(was);
      f.type(here, "why", "");
    } else if (i < 11 && answered) f.type(here, "pick", [d.one(["yes", "no"])]);
    else if (i < 15) f.note(here, "own-note", words(f.shownNote(here, "own-note")?.body));
    else if (i < 16 && f.shownNote(here, "own-note")) {
      replaced.add(f.shownNote(here, "own-note")!.body);
      f.deleteNote(here, "own-note");
    } else if (i < 17) f.tick(here, d.one(["start", "seen", "think"]));
    else if (i < 18 && f.copies().length) {
      const c = d.one(f.copies());
      const erase = d.chance(0.3);
      if (erase) for (const v of Object.values(c.payload)) if (typeof v === "string") replaced.add(v);
      f.settle(c, erase);
    } else if (i < 19 && d.chance(round > ROUNDS * 0.6 ? 0.8 : 0.05)) {
      if (answered) f.submit(here);
      else f.finish(here);
    } else f.begin(here, d.one(["start", "think"]));
  };

  // ── what she does on the website ──────────────────────────────────────────
  const versionOf = async (w: Workbook) =>
    (await pg.query(`SELECT coalesce(g.version_id, r.version_id) AS v FROM workbook_releases r LEFT JOIN workbook_progress g ON g.activity_id = r.activity_id AND g.enrolment_id = $2 WHERE r.id = $1`, [w.release, me.enrolment])).rows[0].v as string;
  const onWeb = async (d: Dice) => {
    const w = d.one(works);
    const versionId = await versionOf(w);
    const on = { activityId: w.activity, enrolmentId: me.enrolment, versionId };
    if (d.chance(0.5) && w.assignment) {
      const { rows } = await pg.query("SELECT status, answers FROM assignment_submissions WHERE enrolment_id = $1 AND assignment_id = $2 ORDER BY attempt DESC LIMIT 1", [me.enrolment, w.assignment]);
      if (rows[0] && rows[0].status !== "draft") return;
      const was = rows[0]?.answers.why as string | undefined;
      const why = words(undefined);
      const r = await saveAnswers(web, me.user, { ...on, baseRevision: 0, answers: { why }, base: was ? { why: was } : {} });
      // A page keeps what was not taken on the screen, and says so.
      if (r.ok) was && replaced.add(was);
      else if (r.error !== "revision_conflict") written.delete(why);
      count(`web answer ${r.ok ? "saved" : r.error}`);
    } else {
      const { rows } = await pg.query("SELECT id, body, revision FROM workbook_notes WHERE enrolment_id = $1 AND activity_id = $2 AND deleted_at IS NULL", [me.enrolment, w.activity]);
      const was = rows[0] as { id: string; body: string; revision: number } | undefined;
      const body = words(undefined);
      const r = await saveNote(web, me.user, { ...on, id: was?.id ?? randomUUID(), blockId: "own-note", body, baseRevision: was?.revision ?? 0 });
      if (r.ok) was && replaced.add(was.body);
      else if (r.error !== "revision_conflict") written.delete(body);
      count(`web note ${r.ok ? "saved" : r.error}`);
    }
  };

  // ── what happens around her ───────────────────────────────────────────────
  const around = async (d: Dice) => {
    const w = d.one(works);
    const what = d.one(["stop", "open", "open", "consent", "status", "status back", "status back", "version", "version", "move", "move", "copy"]);
    count(what);
    if (what === "stop") await stopRelease(web, admin, { releaseId: w.release });
    if (what === "open") await reopenRelease(web, admin, { releaseId: w.release });
    if (what === "consent") {
      const { rows } = await pg.query("UPDATE consent_documents SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1 AND status <> 'withdrawn' RETURNING id", [paper]);
      if (!rows.length) paper = await x.consent(me);
    }
    if (what === "status") await x.setStatus(me, d.one(["withdrawn", "completed", "paused"]));
    if (what === "status back") await x.setStatus(me, "active");
    if (what === "version") {
      const r = await useVersion(web, admin, { releaseId: w.release, versionId: await x.version(w.activity, w.assignment ? {} : { definition: quiet }), apply: true });
      count(`version ${r.ok ? "given" : r.error}`);
    }
    // Half of the time she takes a new version at once; her phones do not know of it yet.
    if (what === "move" || (what === "version" && d.chance(0.5))) {
      const { rows } = await pg.query("SELECT version_id AS v FROM workbook_releases WHERE id = $1", [w.release]);
      const r = await moveToNewVersion(web, me.user, w.activity, { apply: true, enrolmentId: me.enrolment, toVersionId: rows[0].v });
      count(`move ${r.ok ? (r.applied ? "applied" : "not needed") : r.error}`);
    }
    if (what === "copy") {
      const { rows } = await pg.query("SELECT id FROM workbook_saved_copies WHERE user_id = $1 AND resolved_at IS NULL ORDER BY id LIMIT 1", [me.user]);
      if (rows[0]) await resolveSavedCopy(web, me.user, rows[0].id);
    }
  };

  // ── the network ───────────────────────────────────────────────────────────
  const late: [string | null, SyncRequest][] = [];
  const refusedBy = (status: number, error: string): Wire => ({ status, text: async () => JSON.stringify({ error }) });
  const exchange = async (f: RealPhone, d: Dice) => {
    f.road = async (token, m) => {
      const how = d.one(["well", "well", "well", "well", "lost", "answer lost", "twice", "late", "late and well", "too large", "not now"]);
      if (how === "too large" && m.changes.length > 1) {
        count(how);
        return refusedBy(413, "too_large");
      }
      if (how === "not now") {
        count(how);
        return refusedBy(503, "unavailable");
      }
      count(how === "too large" ? "well" : how);
      if (how === "late" || how === "late and well") late.push([token, m]);
      let answer: Wire | undefined;
      if (how === "answer lost") await post(token, m);
      if (how === "twice") answer = d.one(await Promise.all([post(token, m), post(token, m)]));
      if (how === "well" || how === "late and well" || how === "too large") answer = await post(token, m);
      // She does not wait for it.
      if (d.chance(0.3)) onPhone(f, d);
      if (!answer) throw new Error("no network");
      return answer;
    };
    await f.sync();
  };

  for (round = 1; round <= ROUNDS; round++) {
    for (let i = main.upTo(3); i >= 0; i--) onPhone(main.one(phones), own());
    if (main.chance(0.35)) await onWeb(own());
    if (main.chance(0.35)) await around(own());
    if (main.chance(0.3) && late.length) await post(...late.splice(own().upTo(late.length), 1)[0]!);
    if (main.chance(0.15)) {
      count("all at once");
      await Promise.all([...phones.map((f) => exchange(f, own())), onWeb(own())]);
    } else await exchange(main.one(phones), own());
  }

  // ── the network is well again ─────────────────────────────────────────────
  for (const w of works) await reopenRelease(web, admin, { releaseId: w.release });
  await x.setStatus(me, "active");
  for (const m of main.mixed(late)) await post(...m);
  for (const f of phones) f.road = post;
  const settle = async () => {
    for (let i = 0; i === 0 || phones.some((f) => f.outbox().length); i++) {
      assert.ok(i < 20, `still not sent: ${JSON.stringify(phones.map((f) => f.outbox()))}`);
      assert.deepEqual(await Promise.all(phones.map((f) => f.sync())), ["done", "done"]);
    }
  };
  await settle();
  // She sends what she has not sent yet, from both phones at once.
  if ((await pg.query("SELECT 1 FROM consent_documents WHERE id = $1 AND status = 'withdrawn'", [paper])).rowCount) paper = await x.consent(me);
  const tasks = works.filter((w) => w.assignment);
  for (const w of tasks) {
    const here = place(w);
    for (let i = 0; !["submitted", "accepted"].includes(phones[0]!.record(here)!.work?.status ?? ""); i++) {
      assert.ok(i < 5, "not sent after five tries");
      for (const f of phones) {
        if (!f.shown(here, "why")) f.type(here, "why", words(undefined));
        f.type(here, "pick", ["yes"]);
        f.submit(here);
      }
      await settle();
    }
  }
  await settle();

  // The server equals the phones.
  const all = new Phone((await p.signedIn(me.user)).accessToken);
  all.take(JSON.parse(await (await post(all.token, all.message())).text()));
  for (const f of phones) assert.deepEqual(f.held(), all.held());

  // Each has the material of every activity it may open, as the server last named it.
  for (const f of phones) {
    assert.deepEqual(f.store.missingContent(), []);
    for (const a of f.store.activities()) if (a.version) assert.equal(f.store.content({ enrolment: a.enrolmentId, activity: a.id })?.hash, a.version.hash);
  }

  // No text lost: it is her work, in a saved copy, on the phone that was told so, or she replaced it herself.
  const { rows: rests } = await pg.query(
    `SELECT v #>> '{}' AS text FROM (
        SELECT jsonb_path_query(answers, '$.*') AS v FROM assignment_submissions WHERE enrolment_id = $1
        UNION ALL SELECT to_jsonb(body) FROM workbook_notes WHERE enrolment_id = $1
        UNION ALL SELECT jsonb_path_query(payload, '$.*') FROM workbook_saved_copies WHERE enrolment_id = $1) s`,
    [me.enrolment],
  );
  const there = new Set(rests.map((r) => r.text as string));
  const onAPhone = new Set(phones.flatMap((f) => f.kept()).flatMap((c) => (c.kind === "note" ? [c.body] : c.kind === "answers" ? Object.values(c.answers).filter((v): v is string => typeof v === "string") : [])));
  const lost = [...written].filter((s) => !there.has(s) && !onAPhone.has(s) && !replaced.has(s));
  assert.deepEqual(lost, []);

  // Nothing twice.
  const { rows: sent } = await pg.query(
    `SELECT s.assignment_id, count(*)::int AS n, bool_and(s.submit_key IN (SELECT id FROM sync_mutations WHERE kind = 'submit' AND result = 'accepted')) AS "byOneChange"
       FROM assignment_submissions s WHERE s.enrolment_id = $1 AND s.status <> 'draft' GROUP BY 1`,
    [me.enrolment],
  );
  assert.deepEqual(sent.map((s) => [s.n, s.byOneChange]), tasks.map(() => [1, true]));
  const { rows: results } = await pg.query("SELECT kind || ' ' || result || coalesce(' ' || error, '') AS what, count(*)::int AS n FROM sync_mutations WHERE user_id = $1 GROUP BY 1 ORDER BY 1", [me.user]);
  assert.equal(results.filter((r) => r.what.startsWith("submit accepted")).reduce((s, r) => s + r.n, 0), sent.length);

  t.diagnostic(`${written.size} texts, ${replaced.size} replaced by her, ${onAPhone.size} kept on a phone, ${sent.length} submitted; ${JSON.stringify(did)}`);
  t.diagnostic(JSON.stringify(Object.fromEntries(results.map((r) => [r.what, r.n]))));

  // It was a hostile network: each of these happened, or the run proves less than it says.
  if (ROUNDS >= 200 && !process.env.SYNC_SEED) {
    for (const how of ["lost", "answer lost", "twice", "late", "too large", "not now", "all at once", "stop", "consent", "status", "version", "move"]) assert.ok(did[how], how);
    const what = results.map((r) => r.what as string);
    for (const w of ["answers accepted", "answers conflict revision_conflict", "note accepted", "note conflict revision_conflict"]) assert.ok(what.includes(w), w);
  }
});

test("a file added on the website after the last contact is listed before she can submit; work sent back starts from a change", { skip }, async () => {
  const { pg } = p;
  const me = await x.person("engine-files");
  await x.consent(me);
  const activity = await x.activity("approve");
  const withUpload = definition();
  withUpload.parts[1]!.blocks.push({ id: "photo", type: "upload", label: { en: "Invented photo" } } as never);
  const version = await x.version(activity, { definition: withUpload });
  const { assignment } = await x.release(activity, version, "approve");
  const here = { enrolment: me.enrolment, activity };
  const f = realPhone(me.user);
  f.road = async (token, m) => {
    await pg.query("DELETE FROM rate_limits WHERE key = $1", [`app-sync:${me.user}`]);
    const r = await api.sync(token, m);
    return { status: r.status, text: async () => r.raw };
  };
  const login = await p.account(me.user);
  assert.deepEqual(await f.accounts.signIn(login.email, login.password), { ok: true });
  assert.equal(await f.sync(), "done");
  f.begin(here, "think");
  f.type(here, "pick", ["yes"]);
  f.type(here, "why", "words");
  assert.equal(await f.sync(), "done");

  // The website adds a file to the draft, as addUpload does: the file, its link and a new revision.
  const attempt = async () => (await pg.query("SELECT id, status, attempt FROM assignment_submissions WHERE enrolment_id = $1 AND assignment_id = $2 ORDER BY attempt DESC LIMIT 1", [me.enrolment, assignment])).rows[0];
  const { id: draft } = await attempt();
  const file = await x.f.row("files", { bucket: "documents", object_key: `test/${x.t}/${randomUUID()}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored", original_filename: "invented.pdf", size_bytes: 12 });
  await pg.query("INSERT INTO assignment_submission_files (submission_id, file_id) VALUES ($1, $2)", [draft, file]);
  await pg.query("UPDATE assignment_submissions SET revision = revision + 1, updated_at = now() WHERE id = $1", [draft]);

  /** Submit as the screen does: what the check page lists at that moment. */
  const listed = () => f.record(here)!.work!.files.map((one) => one.id);
  const submit = () => f.store.submit(here, f.store.screen(here), listed());
  const refused = () => f.store.kept().map((r) => [r.change.kind, r.refused]);
  assert.deepEqual(listed(), [], "the phone has not heard of it");
  submit();
  assert.equal(await f.sync(), "done");
  assert.deepEqual(refused(), [["submit", "revision_conflict"]]);
  assert.equal((await attempt()).status, "draft");
  assert.deepEqual(listed(), [file], "the same exchange brought it");
  assert.equal(stepOf(f.store, here, ["start", "think"], null), 1);
  submit();
  assert.equal(await f.sync(), "done");
  assert.deepEqual(refused(), []);
  assert.equal((await attempt()).status, "submitted");

  // Sent back: no files for the next attempt, and the server begins it with a changed answer.
  await pg.query("UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1", [draft]);
  assert.equal(await f.sync(), "done");
  assert.deepEqual([listed(), changeFirst(f.store, here)], [[], true]);
  submit();
  assert.equal(await f.sync(), "done");
  assert.deepEqual(refused(), [["submit", "not_a_draft"]], "why the screen asks for a change first");
  f.type(here, "why", "better words");
  assert.equal(changeFirst(f.store, here), false);
  submit();
  assert.equal(await f.sync(), "done");
  assert.deepEqual(refused(), []);
  const second = await attempt();
  assert.deepEqual([second.attempt, second.status], [2, "submitted"]);
});

test("practice picks are kept with her place: from one phone to the server and to the other, the last pick of each item stands, and they are no answer", { skip }, async () => {
  const { pg } = p;
  const me = await x.person("engine-practice");
  await x.consent(me);
  const activity = await x.activity("submit");
  const withPractice = definition();
  const options = [{ id: "aa", label: { en: "A" } }, { id: "bb", label: { en: "B" } }];
  withPractice.parts[1]!.blocks.push({ id: "quiz", type: "practice", label: { en: "Invented practice" }, items: [{ id: "one", prompt: { en: "One?" }, options, correct: ["aa"] }, { id: "two", prompt: { en: "Two?" }, options }] } as never);
  const version = await x.version(activity, { definition: withPractice });
  const { assignment } = await x.release(activity, version, "submit");
  const here = { enrolment: me.enrolment, activity };
  const login = await p.account(me.user);
  const phones = [realPhone(me.user), realPhone(me.user)];
  for (const f of phones) {
    f.road = async (token, m) => {
      await pg.query("DELETE FROM rate_limits WHERE key = $1", [`app-sync:${me.user}`]);
      const r = await api.sync(token, m);
      return { status: r.status, text: async () => r.raw };
    };
    assert.deepEqual(await f.accounts.signIn(login.email, login.password), { ok: true });
    assert.equal(await f.sync(), "done");
  }
  const [a, b] = phones as [(typeof phones)[0], (typeof phones)[0]];
  const kept = async () => (await pg.query("SELECT resume->'practice' AS practice FROM workbook_progress WHERE enrolment_id = $1 AND activity_id = $2", [me.enrolment, activity])).rows[0]?.practice;

  a.begin(here, "think");
  a.store.position(here, { practice: { quiz: { one: "bb" } } });
  assert.equal(await a.sync(), "done");
  assert.deepEqual(await kept(), { quiz: { one: "bb" } });
  assert.equal(await b.sync(), "done");
  assert.deepEqual(b.store.resume(here).practice, { quiz: { one: "bb" } });
  b.store.position(here, { practice: { quiz: { one: "aa", two: "bb" } } });
  assert.equal(await b.sync(), "done");
  assert.equal(await a.sync(), "done");
  assert.deepEqual([await kept(), a.store.resume(here).practice, a.store.resume(here).part], [{ quiz: { one: "aa", two: "bb" } }, { quiz: { one: "aa", two: "bb" } }, "think"]);
  assert.deepEqual([a.store.kept(), a.store.waiting(), b.store.waiting()], [[], [], []]);

  a.type(here, "pick", ["yes"]);
  a.type(here, "why", "Invented answer");
  a.submit(here);
  assert.equal(await a.sync(), "done");
  const sent = (await pg.query("SELECT status, answers FROM assignment_submissions WHERE enrolment_id = $1 AND assignment_id = $2", [me.enrolment, assignment])).rows;
  assert.deepEqual(sent, [{ status: "submitted", answers: { pick: ["yes"], why: "Invented answer" } }]);
});
