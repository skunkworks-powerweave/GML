// What the owner's UAT of 26 December 2026 found, one test for each finding:
// I-02 the question names the person, I-03 a trainer finds the task texts,
// I-05 the answer to a form is beside that form, I-11 Home does not ask for
// work done on paper, I-12 no link downloads in advance, I-13 a participant's
// help. I-01 is in ui-login-errors, I-09 and I-10 in programme-reports.

import { stubSupabaseServer, request, resetRequest, mount, hostElements, textOf, render, withAppRouter, SRC_DIR } from "./_ui.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "pg";
import { signIn, outcome, closeAppDb, type TestUser } from "./_server-actions.js";
import { needsDatabase, withClient } from "./_harness.js";
import { appDb } from "./_review-world.js";
import { ASCEND, workbookWorld } from "./_workbook-world.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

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

const APP = "../../apps/web/src/app/(authenticated)";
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
async function page(who: TestUser, path: string, searchParams: Record<string, string> = {}): Promise<string> {
  signIn(who);
  const r = await outcome(async () => String(await render(withAppRouter(await (await import(`${APP}/${path}/page.tsx`)).default({ searchParams: Promise.resolve(searchParams) })))));
  assert.equal(r.kind, "returned", JSON.stringify(r));
  return (r as { value: string }).value;
}

test("I-02: the question names the person it is about, also for a screen reader", async () => {
  const { ConfirmDialog } = await import("../../apps/web/src/components/ui/ConfirmDialog.tsx");
  const { SubmitButton } = await import("../../apps/web/src/components/SubmitButton.tsx");
  const nothing = () => undefined;
  const box = (who?: string) => hostElements(mount(ConfirmDialog as (p: any) => unknown, { action: "ascendWithdraw", who, onClose: nothing, onConfirm: nothing }, { intl: "en" }).tree);
  const named = box("Invented Person, Cycle 1");
  const line = named.find((e) => "data-confirm-who" in e.props)!;
  assert.equal(textOf(line), "Invented Person, Cycle 1");
  assert.ok(String(named.find((e) => e.type === "dialog")!.props["aria-describedby"]).split(" ").includes(String(line.props.id)));
  assert.equal(box().filter((e) => "data-confirm-who" in e.props).length, 0, "a question about no person has no empty line");

  // The submit button hands the name on.
  const m = mount(SubmitButton as (p: any) => unknown, { action: "consentWithdraw", who: "Invented Person", children: "Withdraw" }, { intl: "en", client: true });
  const button = hostElements(m.tree).find((e) => e.type === "button")!;
  (button.props.ref as { current: unknown }).current = { form: { reportValidity: () => true } };
  (button.props.onClick as (e: unknown) => void)({ preventDefault: nothing });
  assert.ok(JSON.stringify(m.rerender(), (k, v) => (k.startsWith("_") ? undefined : v)).includes('"who":"Invented Person"'));

  // Every question about one person is asked with a name.
  const about = /action=(?:"(?:consent(?:Verify|Reject|Withdraw|Erase)|userRole|completion(?:Cycle|Done|Not|Revoke))"|\{[^}]*"(?:ascendAdd|ascendWithdraw|userDeactivate)"[^}]*\})/g;
  let asked = 0;
  for (const f of tsx(SRC_DIR)) {
    const source = readFileSync(f, "utf8");
    for (const at of source.matchAll(about)) {
      asked += 1;
      assert.match(source.slice(at.index, at.index + at[0].length + 40), /\swho=\{/, `${f}: ${at[0]}`);
    }
  }
  assert.equal(asked, 11, "consent four times, membership, role, deactivation, completion four times");
});

function tsx(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tsx(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : []));
}

test("I-12: no next/link points at a download or an api route without prefetch={false}: it would be fetched, and audited, by itself", () => {
  const wrong = tsx(SRC_DIR).flatMap((f) =>
    [...readFileSync(f, "utf8").matchAll(/<Link\b[^>]*>/g)].map((m) => m[0]).filter((l) => (/\sdownload\b/.test(l) || /["`]\/api\//.test(l)) && !l.includes("prefetch={false}")).map((l) => `${f}: ${l}`),
  );
  assert.deepEqual(wrong, []);
});

test("I-03: a trainer finds the task texts from Review, only while the switch is on", { skip }, () =>
  inWorld("fix-read", async (x) => {
    await x.workbook("submit");
    const id = await x.f.user("member", "reads");
    await x.f.row("programme_staff", { user_id: id, programme_id: ASCEND, cohort_id: x.cohort, staff_role: "trainer", reviews_submissions: true });
    const link = 'href="/programmes/cohort-workbook"';
    assert.ok(!(await page({ id, role: "member" }, "programmes/review")).includes(link));
    process.env.WORKBOOK_TRAINER_ACCESS = "on";
    assert.ok((await page({ id, role: "member" }, "programmes/review")).includes(link));

    // Module by module: a position counts inside its module only.
    const second = await x.insert("workbook_modules", { programme_id: ASCEND, code: `N${Date.now() % 1e7}`, position: 2, content: { title: { en: "Invented second module" }, outcomes: [] } });
    const [other, own] = [await x.workbook("submit"), await x.workbook("submit")];
    await x.c.query("UPDATE workbook_activities SET module_id = $2 WHERE id = $1", [other.activity, second]);
    await x.c.query("UPDATE workbook_releases SET position = CASE WHEN id = $1 THEN 1 ELSE 9 END WHERE id = ANY($2)", [other.release, [other.release, own.release]]);
    try {
      const { trainerActivities } = await import("../../apps/web/src/lib/workbook/admin-view.ts");
      const order = (await trainerActivities((await appDb()) as never, id))!.map((a) => a.activityId);
      assert.ok(order.indexOf(own.activity) >= 0 && order.indexOf(own.activity) < order.indexOf(other.activity), "the first module first");
    } finally {
      await x.c.query("UPDATE workbook_activities SET module_id = $2 WHERE id = $1", [other.activity, x.module]);
      await x.c.query("DELETE FROM workbook_modules WHERE id = $1", [second]);
    }
  }));

test("I-05: the answer to a form stands in the card of that form, once", { skip }, () =>
  inWorld("fix-said", async (x) => {
    await x.workbook("submit");
    const her = await x.person("paper");
    const admin = { id: x.admin, role: "programme_admin" };
    const done = (loadMessages("en") as unknown as { workbookAdmin: { done: Record<string, string>; error: Record<string, string> } }).workbookAdmin;
    const open = (sp: Record<string, string>) => page(admin, "admin/programmes/workbook/progress", { cohort: x.cohort, ...sp });
    /** The id of the last card that opens before `words`; "" above them all. */
    const cardOf = (html: string, words: string) => {
      assert.equal(html.split(words).length, 2, `once: ${words}`);
      return [...html.slice(0, html.indexOf(words)).matchAll(/<section[^>]*\sid="([^"]+)"/g)].at(-1)?.[1] ?? "";
    };
    assert.equal(cardOf(await open({ person: her.enrolment, notice: "paperConfirmed" }), done.done.paperConfirmed!), "paper");
    assert.equal(cardOf(await open({ person: her.enrolment, error: "not_seen" }), done.error.not_seen!), "paper");
    assert.equal(cardOf(await open({ notice: "exempted" }), done.done.exempted!), "people");
    // The person is no longer in the list: the message is not lost.
    assert.equal(cardOf(await open({ person: "00000000-0000-0000-0000-00000000dead", notice: "paperConfirmed" }), done.done.paperConfirmed!), "");
  }));

test("I-11: Home does not ask for work that was seen on paper; she may still open it, and work sent back is asked for", { skip }, () =>
  inWorld("fix-paper", async (x, c) => {
    x.f.defer(`DELETE FROM audit_log WHERE user_id = $1`, [x.admin]);
    const her = await x.person("her");
    const [open, paper, begun, returned] = [await x.workbook("submit"), await x.workbook("submit"), await x.workbook("submit"), await x.workbook("approve")];
    await x.start(her, begun);
    await x.draft(her, begun);
    await x.start(her, returned);
    // Begun, and then not asked of her any more: Home is silent about it too.
    const excused = await x.workbook("submit");
    await x.start(her, excused);
    await x.draft(her, excused);
    await c.query(`UPDATE workbook_progress SET exempt_at = now(), exempt_by_user_id = $3, exempt_reason = 'Invented', revision = revision + 1 WHERE enrolment_id = $1 AND activity_id = $2`, [her.enrolment, excused.activity, x.admin]);
    const db = await appDb();
    const { confirmPaper } = await import("../../apps/web/src/lib/workbook/release.ts");
    const seen = await confirmPaper(db, { id: x.admin, role: "programme_admin" }, { enrolmentId: her.enrolment, activityIds: [paper, begun, returned].map((w) => w.activity) });
    assert.deepEqual(seen, { ok: true, changed: 3 });
    const id = await x.draft(her, returned);
    await x.consent(her, "verified");
    await x.submit(her, id);
    await c.query(`UPDATE assignment_submissions SET status = 'changes_requested', decided_at = now() WHERE id = $1`, [id]);

    const { programmeTodos } = await import(`${APP}/dashboard/programme-todos.ts`);
    const todos = (await programmeTodos((key: string) => key, her.user, String)) as { id: string }[];
    assert.deepEqual(todos.map((t) => t.id).filter((k) => k.startsWith("task:")).sort(), [open, returned].map((w) => `task:${her.enrolment}:${w.assignment}`).sort());
    const { myTasks } = await import("../../apps/web/src/lib/programmes/assignments.ts");
    const tasks = (await myTasks(db as never, her.user)).flatMap((e) => e.tasks);
    assert.equal(tasks.find((k) => k.assignmentId === paper.assignment)?.canStart, true, "she may still hand it in");
  }));

test("I-13: a participant's help is about the one-time code and has nothing of lesson videos or WhatsApp", async () => {
  const { MEMBER_HELP_GROUPS, HELP } = await import("../../apps/web/src/lib/help.ts");
  const keys = MEMBER_HELP_GROUPS.flatMap((g) => [...g.keys]);
  for (const locale of ["en", "hi", "bo"] as const) {
    const { entries } = loadMessages(locale).help as unknown as { entries: Record<string, { title: string; short: string; long?: string }> };
    const start = (loadMessages(locale) as unknown as { login: { start: { link: string }; error: Record<string, string> } }).login;
    for (const k of keys) {
      assert.ok(HELP[k] && entries[k], `${locale}: ${k}`);
      assert.doesNotMatch(Object.values(entries[k]!).join(" "), /WhatsApp|video|वीडियो|sign-in link|साइन-इन लिंक/i, `${locale}: ${k}`);
    }
    // The help and the sign-in error name the link by the words it carries.
    assert.ok(entries.password_code!.long!.includes(start.start.link), locale);
    for (const code of ["invalid_username", "invalid_credentials"]) assert.ok(start.error[code]!.includes(start.start.link), `${locale}: ${code}`);
  }
});

test("audit of 27 December: without WhatsApp, nothing sends a teacher there, and no text promises a sign-in link", async () => {
  const { helpEntries } = await import("../../apps/web/src/components/help/entries.ts");
  const { HELP } = await import("../../apps/web/src/lib/help.ts");
  const kept = { secret: process.env.WHATSAPP_APP_SECRET, number: process.env.GML_WHATSAPP_NUMBER };
  const at = (o: unknown, path: string) => path.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown>)[k], o) as string;
  try {
    for (const locale of ["en", "hi", "bo"] as const) {
      delete process.env.WHATSAPP_APP_SECRET;
      const off = await helpEntries(locale);
      assert.deepEqual(Object.keys(HELP).filter((k) => !off[k]), ["whatsapp_ingest"], `${locale}: only this article is left out`);
      for (const [k, e] of Object.entries(off)) assert.doesNotMatch(Object.values(e).join(" "), /WhatsApp|sign-in link|साइन-इन लिंक/i, `${locale}: ${k}`);
      // These are shown with and without WhatsApp; where it is connected, the page has its own card for it.
      const { video } = loadMessages(locale) as unknown as { video: unknown };
      for (const p of ["uploads.intro", "uploads.recent.emptyHint", "actions.tooLarge", ...["library_unavailable", "too_large", "refused", "failed"].map((c) => `client.upload.error.${c}`)])
        assert.doesNotMatch(at(video, p), /WhatsApp/, `${locale}: ${p}`);
      process.env.WHATSAPP_APP_SECRET = "x";
      process.env.GML_WHATSAPP_NUMBER = "+919999999999";
      assert.ok((await helpEntries(locale)).whatsapp_ingest, `${locale}: with WhatsApp connected the article is there`);
    }
  } finally {
    for (const [k, v] of [["WHATSAPP_APP_SECRET", kept.secret], ["GML_WHATSAPP_NUMBER", kept.number]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test("I-08: a number of one reads right, in English and Hindi", async () => {
  const { getTranslations } = await import("next-intl/server");
  for (const [locale, one, two] of [
    ["en", ["1 question still needs an answer.", "1 participant submitted both", "1 submitted on an earlier version of the questionnaire is"], ["2 questions still need an answer.", "2 participants submitted both", "2 submitted on an earlier version of the questionnaire are"]],
    ["hi", ["1 प्रश्न का", "1 प्रतिभागी ने"], ["2 प्रश्नों के", "2 प्रतिभागियों ने"]],
  ] as const) {
    request.locale = locale;
    const t = (await getTranslations()) as unknown as (key: string, values: object) => string;
    for (const [count, starts] of [[1, one], [2, two]] as const)
      ["mel.client.survey.leftToAnswer", "mel.dashboard.results.pairs", "mel.dashboard.results.otherVersion"].slice(0, starts.length).forEach((k, i) => assert.ok(t(k, { count }).startsWith(starts[i]!), `${locale} ${count}: ${t(k, { count })}`));
  }
  // The same fault elsewhere: a list's length before a noun that is always plural.
  const strings = (o: unknown): string[] => (typeof o === "string" ? [o] : Object.values(o as object).flatMap(strings));
  const fixed = strings(loadMessages("en")).filter((m) => !m.includes("plural") && /\{count\} (?:questions|participants|mentees|mentors|files|subjects|items|grades|pages|sessions)\b/.test(m));
  assert.deepEqual(fixed, []);
});

test("E-01: the table that also holds ASCEND's days has one name, in its title, in the line at the top and in the help", async () => {
  const { buildCrumbs } = await import("../../apps/web/src/components/nav/Breadcrumbs.tsx");
  for (const locale of ["en", "hi", "bo"] as const) {
    const m = loadMessages(locale) as any;
    const name = m.adminData.entities["rtt-sessions"].label as string;
    assert.doesNotMatch(name, /RTT/, locale);
    assert.equal(buildCrumbs("/admin/data/rtt-sessions", (k) => m.crumb[k]).at(-1)!.label, name, locale);
    assert.ok(m.help.client.guide.walk.admin.training.step1.includes(name.replace(/།$/, "")), locale);
  }
});
