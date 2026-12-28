// The phone's sync on a hostile network (spec 174; plan F7): two phones and the
// website of one person, round after round of whatever they and the network do. A
// message is lost, or its answer is, or it arrives twice at once, or long after
// newer ones, or its changes in the wrong order; meanwhile the release stops and
// opens, a newer version comes, consent and enrolment change. When the network is
// well again: no text is lost, nothing was submitted twice, and both phones hold
// what the server has.
//
// The numbers come from a fixed seed, so a failure can be run again. 40 rounds
// keep the whole suite quick; before a release, or after a change to the sync,
// run SYNC_ROUNDS=200, which also checks that each kind of trouble happened.
// SYNC_SEED=… is another run. All text is invented.

import { appProvider, closeAppDb, phone as api, webRequire, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { needsDatabase } from "./_harness.js";
import { Phone, type Value } from "./_phone.ts";
import { definition, workbookWorld, type Workbook } from "./_workbook-world.js";
import type { SyncRequest, SyncResponse } from "../../packages/shared/src/api-contracts/app/sync.ts";

const SEED = Number(process.env.SYNC_SEED ?? 20261223);
const ROUNDS = Number(process.env.SYNC_ROUNDS ?? 40);
const skip = needsDatabase();
let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;

before(async () => {
  if (skip) return;
  p = await appProvider();
  x = await workbookWorld(p.pg, "syncrnd");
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

test(`${ROUNDS} rounds (seed ${SEED}): no text lost, nothing submitted twice, the server equals both phones`, { skip, timeout: 900_000 }, async (t) => {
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

  const me = await x.person("random");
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
  const { accessToken } = await p.signedIn(me.user);
  const phones = [new Phone(accessToken), new Phone(accessToken)];
  const post = async (m: SyncRequest): Promise<SyncResponse> => {
    await pg.query("DELETE FROM rate_limits WHERE key = $1", [`app-sync:${me.user}`]);
    const r = await api.sync(accessToken, m);
    assert.equal(r.status, 200, r.error);
    return r.body;
  };
  for (const f of phones) f.take(await post(f.message()));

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
  const onPhone = (f: Phone, d: Dice) => {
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
    else if (i < 18 && f.copies.size) {
      const c = d.one([...f.copies.values()]);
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
  const late: SyncRequest[] = [];
  const exchange = async (f: Phone, d: Dice) => {
    const some = f.outbox.slice(0, d.chance(0.3) ? 1 + d.upTo(3) : 50);
    const m = f.message(d.chance(0.1) ? d.mixed(some) : some);
    const how = d.one(["well", "well", "well", "lost", "answer lost", "twice", "late", "late and well"]);
    count(how);
    if (how === "late" || how === "late and well") late.push(m);
    let answer: SyncResponse | undefined;
    if (how === "answer lost") await post(m);
    if (how === "twice") answer = d.one(await Promise.all([post(m), post(m)]));
    if (how === "well" || how === "late and well") answer = await post(m);
    // She does not wait for it.
    if (d.chance(0.3)) onPhone(f, d);
    if (answer) f.take(answer);
  };

  for (round = 1; round <= ROUNDS; round++) {
    for (let i = main.upTo(3); i >= 0; i--) onPhone(main.one(phones), own());
    if (main.chance(0.35)) await onWeb(own());
    if (main.chance(0.35)) await around(own());
    if (main.chance(0.3) && late.length) await post(late.splice(own().upTo(late.length), 1)[0]!);
    if (main.chance(0.15)) {
      count("all at once");
      await Promise.all([...phones.map((f) => exchange(f, own())), onWeb(own())]);
    } else await exchange(main.one(phones), own());
  }

  // ── the network is well again ─────────────────────────────────────────────
  for (const w of works) await reopenRelease(web, admin, { releaseId: w.release });
  await x.setStatus(me, "active");
  for (const m of main.mixed(late)) await post(m);
  const settle = async () => {
    for (let i = 0; i === 0 || phones.some((f) => f.outbox.length); i++) {
      assert.ok(i < 100, `still not sent: ${JSON.stringify(phones.map((f) => f.outbox))}`);
      await Promise.all(phones.map(async (f) => f.take(await post(f.message()))));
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
  const all = new Phone(accessToken);
  all.take(await post(all.message()));
  for (const f of phones) assert.deepEqual(f.held(), all.held());

  // No text lost: it is her work, in a saved copy, on the phone that was told so, or she replaced it herself.
  const { rows: rests } = await pg.query(
    `SELECT v #>> '{}' AS text FROM (
        SELECT jsonb_path_query(answers, '$.*') AS v FROM assignment_submissions WHERE enrolment_id = $1
        UNION ALL SELECT to_jsonb(body) FROM workbook_notes WHERE enrolment_id = $1
        UNION ALL SELECT jsonb_path_query(payload, '$.*') FROM workbook_saved_copies WHERE enrolment_id = $1) s`,
    [me.enrolment],
  );
  const there = new Set(rests.map((r) => r.text as string));
  const onAPhone = new Set(phones.flatMap((f) => f.kept).flatMap(({ change: c }) => (c.kind === "note" ? [c.body] : c.kind === "answers" ? Object.values(c.answers).filter((v): v is string => typeof v === "string") : [])));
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
    for (const how of ["lost", "answer lost", "twice", "late", "all at once", "stop", "consent", "status", "version", "move"]) assert.ok(did[how], how);
    const what = results.map((r) => r.what as string);
    for (const w of ["answers accepted", "answers conflict revision_conflict", "note accepted", "note conflict revision_conflict"]) assert.ok(what.includes(w), w);
    assert.ok(what.some((w) => w.endsWith(" conflict version_unknown")), "written on a version that she has left");
  }
});
