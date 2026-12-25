// The pages around the one-time code of an ASCEND participant (spec 175), executed with the app's real auth.ts: the sign-in
// and forgot pages, /login/start, a participant's page for both administrators, a renewal, and what its owner is told.
// The sign-in service is ./_fake_gotrue.ts. All people are invented.

import { freshIp, phone, request, resetRequest } from "./_app-api.ts";
import { form, outcome, type Outcome } from "./_auth-harness.ts";
import { attr, elements, mount, openingTags, renderSync, withAppRouter, withIntl } from "./_ui.js";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { INTL_LOCALE, loadMessages } from "../../apps/web/src/i18n/config.ts";
import { needsDatabase } from "./_harness.js";
import { webRequire } from "./_app-api.ts";
import { codesWorld, newPassword, type CodesWorld } from "./_codes-world.ts";

const skip = needsDatabase();
let w: CodesWorld;
before(async () => {
  if (!skip) w = await codesWorld("code-pages");
});
after(async () => {
  if (!skip) await w?.finish();
});

const LOCALES = ["en", "hi", "bo"] as const;
type Locale = (typeof LOCALES)[number];
const HELP = "+12025550123";
/** A message, with its values filled in. */
const msg = (path: string, values: Record<string, string> = {}, locale: Locale = "en"): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path}`);
  return Object.entries(values).reduce((s, [k, x]) => s.replace(`{${k}}`, x), v as string);
};
const code = (path: string, values?: Record<string, string>) => msg(`programmes.client.signInCode.${path}`, values);
const show = async (element: unknown, locale: Locale = "en") => renderSync(withAppRouter(await withIntl(element, locale)));
const plain = (html: string) => elements(`<main>${html}</main>`, "main")[0]!.text.replace(/\s+/g, " ");
const has = (html: string, said: string, label = said) => assert.ok(plain(html).includes(said), `${label}: not in ${plain(html).slice(0, 1500)}`);
const hasNot = (html: string, said: string) => assert.ok(!plain(html).includes(said), `there: ${said}`);
/** The name and type of each field, with the words of its label. */
const fields = (html: string) =>
  elements(html, "label").map((l) => {
    const [input] = openingTags(l.inner, "input");
    return { name: attr(input!, "name"), type: attr(input!, "type") ?? "text", autocomplete: attr(input!, "autoComplete") ?? attr(input!, "autocomplete"), label: l.text };
  });

async function withHelpNumber<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const was = process.env.GML_HELPDESK_PHONE;
  if (value === undefined) delete process.env.GML_HELPDESK_PHONE;
  else process.env.GML_HELPDESK_PHONE = value;
  try {
    return await run();
  } finally {
    if (was === undefined) delete process.env.GML_HELPDESK_PHONE;
    else process.env.GML_HELPDESK_PHONE = was;
  }
}

// ── Before anybody is signed in ───────────────────────────────────────────────

const LoginPage = async () => (await import("../../apps/web/src/app/login/page.tsx")).default;
const StartForm = async () => (await import("../../apps/web/src/app/login/start/StartForm.tsx")).StartForm;

test("the sign-in page asks for a username or an e-mail address and leads to the code page, on both screens", { skip }, async () => {
  const Page = await LoginPage();
  for (const device of ["desktop", "mobile"]) {
    for (const locale of LOCALES) {
      resetRequest();
      request.locale = locale;
      request.cookies = { "gml-device": device };
      const html = await show(await Page({}), locale);
      const name = fields(html).find((f) => f.name === "email");
      assert.deepEqual([name?.type, name?.autocomplete], ["text", "username"], "a username has no @, so the browser must not ask for one");
      assert.equal(name!.label, msg("login.identifier", {}, locale), `${device}/${locale}`);
      const start = elements(html, "a").find((a) => attr(a.open, "href") === "/login/start");
      assert.equal(start?.text, msg("login.start.link", {}, locale), `${device}/${locale}`);
    }
  }
  resetRequest();
});

test("the forgot page says how to get a new code, with the help number, and without one", { skip }, async () => {
  const { default: Page } = await import("../../apps/web/src/app/login/forgot/page.tsx");
  resetRequest();
  const page = () => Page().then((el) => show(el));
  const html = await withHelpNumber(HELP, page);
  has(html, `${msg("login.forgot.codeBody")} ${HELP}`);
  assert.ok(openingTags(html, "a").some((a) => attr(a, "href") === `tel:${HELP}`) && openingTags(html, "a").some((a) => attr(a, "href") === "/login/start"));
  assert.match(html, /data-testid="forgot-password-smtp-unavailable"/, "and what everybody else is told is still there");
  const none = await withHelpNumber(undefined, page);
  has(none, msg("login.forgot.codeBody"));
  assert.doesNotMatch(none, /href="tel:/);
});

test("the code page: labelled fields, and a sentence of its own for every answer, in three languages", { skip }, async () => {
  const { default: Page } = await import("../../apps/web/src/app/login/start/page.tsx");
  const Form = await StartForm();
  resetRequest();
  assert.deepEqual(fields(await show(await Page())).map((f) => [f.name, f.type, f.autocomplete]), [
    ["username", "text", "username"],
    ["code", "text", "one-time-code"],
    ["password", "password", "new-password"],
    ["confirm", "password", "new-password"],
  ]);
  for (const locale of LOCALES) {
    const said = new Set<string>();
    for (const error of ["missing_fields", "refused", "rate_limited", "unavailable", "weak_password", "changed"]) {
      const html = await show(mount(Form, {}, { intl: locale, actionState: { error } }).tree, locale);
      const [alert, more] = elements(html, "p").filter((p) => attr(p.open, "role") === "alert");
      assert.ok(alert?.text === msg(`login.start.error.${error}`, {}, locale) && !more, `${locale}/${error}`);
      said.add(alert.text);
      assert.equal(fields(html).length, 4, "the form stays");
    }
    assert.equal(said.size, 6);
    // The code has ended: only the new password is asked for, with what is known about it.
    for (const signIn of ["saved", "uncertain"]) {
      const html = await show(mount(Form, {}, { intl: locale, actionState: { signIn } }).tree, locale);
      has(html, msg(`login.start.${signIn}`, {}, locale));
      assert.deepEqual(fields(html).map((f) => [f.name, f.type]), [["email", "text"], ["password", "password"]]);
    }
  }
});

// ── Using the code ────────────────────────────────────────────────────────────

type Typed = { username: string; code: string; password: string; confirm?: string };
/** Send the code page's form from a browser without cookies. */
async function start(typed: Typed, ip = freshIp()): Promise<Outcome> {
  resetRequest({ "x-real-ip": ip });
  w.secrets.add(typed.password);
  const { startAction } = await import("../../apps/web/src/app/login/start/actions.ts");
  return outcome(() => startAction({}, form({ confirm: typed.password, ...typed })));
}
const whoIsIn = async () => (await (await import("../../apps/web/src/auth.ts")).auth())?.user.id ?? null;
async function signIn(name: string, password: string, from = ""): Promise<Outcome> {
  resetRequest({ "x-real-ip": freshIp() });
  const { loginAction } = await import("../../apps/web/src/app/login/actions.ts");
  return outcome(() => loginAction({}, form({ email: name, password, from })));
}

test("a code and a password of one's own: signed in, without choosing a second password", { skip }, async () => {
  const x = await w.person("starts");
  const c = await w.code(x);
  const password = newPassword();
  // What the page can say by itself costs neither a try nor the code.
  for (const [typed, said] of [
    [{ ...c, username: " ", password }, { error: "missing_fields" }],
    [{ ...c, password: "short", confirm: "short" }, { message: msg("password.tooShort", { min: "8" }) }],
    [{ ...c, password, confirm: `${password}x` }, { message: msg("login.reset.mismatch") }],
  ] as const) {
    assert.deepEqual(await start(typed), { kind: "returned", value: said });
  }
  assert.deepEqual(await start({ ...c, code: "WRONG", password }), { kind: "returned", value: { error: "refused" } });

  assert.deepEqual(await start({ ...c, password }), { kind: "redirect", location: "/dashboard" });
  assert.equal(await whoIsIn(), x.user);
  const { auth } = await import("../../apps/web/src/auth.ts");
  assert.ok(!(await auth())!.user.mustChangePassword, "nobody else knows it");
  const { rows } = await w.p.pg.query("SELECT last_seen_at FROM users WHERE id = $1", [x.user]);
  assert.ok(rows[0].last_seen_at, "a sign-in like any other");
});

test("nobody is told that a password was changed when that is not certain, and nobody chooses twice when it was", { skip }, async () => {
  const lost = await w.person("lost");
  const password = newPassword();
  w.p.fake.setFault((r) => (r.method === "PUT" ? { status: 500, acted: true } : null));
  const said = await start({ ...(await w.code(lost)), password });
  w.p.fake.setFault(null);
  assert.deepEqual([said, await whoIsIn()], [{ kind: "returned", value: { signIn: "uncertain" } }, null]);
  assert.deepEqual(await signIn(lost.login.email, password), { kind: "redirect", location: "/dashboard" }, "the new password is tried, and works");

  const busy = await w.person("busy");
  w.p.fake.setFault((r) => (r.path === "/token" ? { status: 429, code: "over_request_rate_limit" } : null));
  assert.deepEqual(await start({ ...(await w.code(busy)), password }), { kind: "returned", value: { signIn: "saved" } });
  w.p.fake.setFault(null);
  assert.equal(await w.opens(busy.login.email, password), true);
});

// ── A participant's page ──────────────────────────────────────────────────────

type Admin = { id: string; role: "programme_admin" | "super_admin"; cookies: Record<string, string> };
async function admin(role: Admin["role"], name: string): Promise<Admin> {
  const a = await w.administrator(role, name);
  const login = await w.p.account(a.id);
  assert.equal((await signIn(login.email, login.password)).kind, "redirect");
  return { ...a, cookies: { ...request.cookies } };
}
const as = (who: Admin) => {
  resetRequest({ "x-real-ip": freshIp() });
  request.cookies = { ...who.cookies };
};
async function page(who: Admin, x: { participant: string }): Promise<string> {
  as(who);
  const { default: Page } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/participants/[id]/page.tsx");
  const html = await show(await Page({ params: Promise.resolve({ id: x.participant }), searchParams: Promise.resolve({}) }));
  return html.slice(html.indexOf('data-section="login"'), html.indexOf('data-section="enrolments"'));
}
type Given = { given?: { username: string; code: string; until: string }; cancelled?: true; error?: string };
async function press(who: Admin, what: "first" | "renewal" | "cancel", x: { participant: string }): Promise<Given> {
  as(who);
  const { signInCodeAction } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/participants/[id]/actions.ts");
  const r = await signInCodeAction({}, form({ participantId: x.participant, what }));
  if (r.given) for (const s of [r.given.code, r.given.code.replace("-", ""), r.given.username]) w.secrets.add(s);
  return r;
}
const buttons = (html: string) => elements(html, "button").map((b) => b.text);
const [GIVE, RENEW, CANCEL] = [code("give.first"), code("give.renewal"), code("cancel")];

test("a participant's page: a first code from both administrators, readable once; after its use only Super Admin goes on", { skip }, async () => {
  const [pa, colleague, sa] = [await admin("programme_admin", "gives"), await admin("programme_admin", "colleague"), await admin("super_admin", "over-both")];
  const x = await w.person("page");
  let html = await page(pa, x);
  has(html, code("usernameLater"));
  has(html, code("help.first"));
  assert.deepEqual(buttons(html), [GIVE]);
  assert.doesNotMatch(html, /href="\/admin\/users"/, "nobody sets a password for a login that a code can open");

  const { given } = await press(pa, "first", x);
  assert.match(given!.code, /^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
  html = await page(pa, x);
  has(html, given!.username);
  has(html, code("state.open", { date: given!.until }));
  assert.ok(!html.includes(given!.code), "the page never shows the code again");
  assert.deepEqual([buttons(html), buttons(await page(colleague, x)), buttons(await page(sa, x))], [[GIVE, CANCEL], [GIVE], [GIVE, CANCEL]], "who gave it, or Super Admin, may cancel it");
  assert.deepEqual(await press(colleague, "cancel", x), { error: "forbidden" });
  assert.deepEqual(await press(pa, "cancel", x), { cancelled: true });
  assert.deepEqual(buttons(await page(pa, x)), [GIVE]);

  const second = (await press(pa, "first", x)).given!;
  assert.equal((await start({ ...second, password: newPassword() })).kind, "redirect");
  html = await page(pa, x);
  has(html, code("why.used"));
  assert.deepEqual([buttons(html), buttons(await page(sa, x))], [[], [RENEW]]);
  assert.deepEqual(await press(pa, "renewal", x), { error: "forbidden" });
  assert.deepEqual(await press(pa, "first", x), { error: "used" });
});

test("a participant's page: a login that gets no code says why, and a teacher's is still handed over on the Users page", { skip }, async () => {
  const pa = await admin("programme_admin", "why");
  const teacher = await w.person("kabir");
  await w.teacher(teacher.user);
  const html = await page(pa, teacher);
  has(html, code("why.not_simple"));
  assert.match(html, /href="\/admin\/users"/);
  assert.deepEqual([buttons(html), await press(pa, "first", teacher)], [[], { error: "not_simple" }]);

  const off = await w.person("off");
  await w.p.pg.query("UPDATE users SET active = false WHERE id = $1", [off.user]);
  has(await page(pa, off), code("why.inactive"));
});

test("the Users page: a password from Super Admin ends the open code, and waits for one that is being used", { skip }, async () => {
  const sa = await admin("super_admin", "sets");
  const x = await w.person("handed");
  const c = await w.code(x);
  const [open] = await w.codesOf(x);
  const { setPasswordAction } = await import("../../apps/web/src/app/(authenticated)/admin/users/actions.ts");
  const set = (password: string) => {
    as(sa);
    w.secrets.add(password);
    return setPasswordAction(undefined, form({ userId: x.user, password }));
  };
  const was = x.login.password;
  const hold = (sql: string) => w.p.pg.query(`UPDATE ascend_sign_in_codes SET ${sql} WHERE id = $1`, [open!.id]);
  await hold("reserved_at = now(), reservation_id = gen_random_uuid()");
  assert.deepEqual(await set(newPassword()), { error: code("why.in_use") });
  assert.equal(x.login.password, was, "the person is choosing one at this moment");
  await hold("reserved_at = NULL, reservation_id = NULL");

  const password = newPassword();
  assert.ok((await set(password)).ok);
  const [ended] = await w.codesOf(x);
  assert.deepEqual([!!ended!.cancelled_at, ended!.cancelled_by_user_id], [true, sa.id]);
  assert.equal(await w.use(c), "refused");
  assert.equal(await w.opens(x.login.email, password), true);
  const { rows } = await w.p.pg.query("SELECT user_id FROM audit_log WHERE entity_id = $1 AND action = 'ascend_sign_in_code.cancelled'", [x.participant]);
  assert.deepEqual(rows, [{ user_id: sa.id }]);
});

test("a login that is linked on the page gets its username at once", { skip }, async () => {
  const sa = await admin("super_admin", "linker");
  const user = await w.f.user("teacher", "dual");
  await w.teacher(user);
  const participant = await w.f.row("ascend_participants", { full_name: `Dual ${w.t}`, institution_kind: "na" });
  as(sa);
  const { linkLoginAction } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/participants/[id]/actions.ts");
  assert.deepEqual(await outcome(() => linkLoginAction(form({ participantId: participant, userId: user }))), { kind: "redirect", location: `/admin/programmes/participants/${participant}?done=linked` });
  const { rows } = await w.p.pg.query("SELECT access_id FROM ascend_participants WHERE id = $1", [participant]);
  assert.match(rows[0].access_id, /^[a-z]{3,10}-\d{3}$/);

  // An RTT teacher in ASCEND keeps the e-mail address and the password; the username opens the same login.
  const login = await w.p.account(user);
  for (const name of [login.email, rows[0].access_id as string]) assert.deepEqual(await signIn(name, login.password), { kind: "redirect", location: "/dashboard" });
});

// ── A renewal ─────────────────────────────────────────────────────────────────

const RenewedPage = async (from?: string) => {
  const { default: Page } = await import("../../apps/web/src/app/login/renewed/page.tsx");
  const r = await withHelpNumber(HELP, () => outcome(async () => show(await Page({ searchParams: Promise.resolve({ from }) }))));
  return r.kind === "returned" ? (r.value as string) : r;
};

test("a renewal ends the old password and every session at once, and its owner is told at the next sign-in, once", { skip }, async () => {
  const sa = await admin("super_admin", "renews");
  const x = await w.person("phone-lost");
  const old = newPassword();
  const first = await w.code(x);
  assert.equal((await start({ ...first, password: old })).kind, "redirect");
  const [web, app] = [{ ...request.cookies }, (await phone.signIn(x.login.email, old)).body.accessToken];
  assert.equal((await phone.bootstrap(app)).status, 200);

  has(await page(sa, x), code("help.renewal"), "it is said before the button is pressed");
  const { given } = await press(sa, "renewal", x);
  assert.equal(given!.username, first.username, "the same username");
  assert.equal(await w.opens(x.login.email, old), false, "a lost phone may know the old password: it ends now, not when the code is used");
  assert.deepEqual(await w.p.fake.sessionsOf(x.user), []);
  resetRequest();
  request.cookies = web;
  assert.deepEqual([await whoIsIn(), (await phone.bootstrap(app)).status], [null, 401], "the next request of each device is refused");

  const own = newPassword();
  assert.deepEqual(await start({ ...given!, password: own }), { kind: "redirect", location: "/login/renewed" });
  const html = (await RenewedPage()) as string;
  has(html, msg("login.renewed.body", { date: new Date().toLocaleDateString(INTL_LOCALE.en, { dateStyle: "long", timeZone: "Asia/Kolkata" }) }));
  has(html, `${msg("login.renewed.notYou")} ${HELP}`);
  assert.deepEqual(await signIn(given!.username, own, "/programmes"), { kind: "redirect", location: "/programmes" }, "told once");

  // The other way round: the code was used, and she signs in later. She is still told first, and goes on to where she wanted.
  assert.equal(await w.use((await press(sa, "renewal", x)).given!, own), "ok");
  assert.deepEqual(await signIn(x.login.email, own, "/programmes"), { kind: "redirect", location: "/login/renewed?from=%2Fprogrammes" });
  assert.match((await RenewedPage("/programmes")) as string, /href="\/programmes"/);
  assert.match((await RenewedPage("https://elsewhere.test")) as string, /href="\/dashboard"/);

  const { rows } = await w.p.pg.query("SELECT action, user_id FROM audit_log WHERE entity_id = $1 AND action LIKE 'ascend_sign_in_code.%' ORDER BY created_at", [x.participant]);
  assert.deepEqual(rows.slice(2, 5).map((r) => [r.action.split(".")[1], r.user_id]), [["renewal_started", sa.id], ["issued", sa.id], ["used", x.user]]);
});

test("a renewal and a password from Super Admin stand in the owner's own list, whoever signs in first and whatever the settings hide", { skip }, async () => {
  const { enabledKindsCondition } = await import("../../apps/web/src/lib/notification-kinds.ts");
  const { notifications } = webRequire("@gml/db/schema") as typeof import("@gml/db/schema");
  const { and, eq } = webRequire("drizzle-orm") as typeof import("drizzle-orm");
  const shown = async (x: { user: string }) => (await w.db.select({ subject: notifications.subject, body: notifications.body }).from(notifications).where(and(eq(notifications.userId, x.user), enabledKindsCondition([]))));
  const sa = await admin("super_admin", "tells");
  const said = [msg("login.renewed.title"), `${msg("login.renewed.body", { date: new Date().toLocaleDateString(INTL_LOCALE.en, { dateStyle: "long", timeZone: "Asia/Kolkata" }) })} ${msg("login.renewed.notYou")}`];

  const x = await w.person("told");
  const own = newPassword();
  assert.equal(await w.use(await w.code(x), own), "ok");
  assert.deepEqual(await shown(x), [], "nothing was renewed yet");
  const { given } = await press(sa, "renewal", x);
  assert.equal(await w.use(given!, own), "ok");
  assert.equal((await phone.signIn(x.login.email, own)).status, 200, "whoever has the code signs in on a phone first");
  assert.deepEqual((await shown(x)).map((n) => [n.subject, n.body]), [said]);

  const { setPasswordAction } = await import("../../apps/web/src/app/(authenticated)/admin/users/actions.ts");
  const set = async (userId: string) => {
    as(sa);
    const password = newPassword();
    w.secrets.add(password);
    assert.ok((await setPasswordAction(undefined, form({ userId, password }))).ok);
  };
  await set(x.user);
  assert.deepEqual((await shown(x)).map((n) => [n.subject, n.body]), [said, said]);
  // A teacher outside ASCEND: as before, no such line.
  const teacher = { user: await w.f.user("teacher", "outside") };
  await w.atService(teacher.user);
  await set(teacher.user);
  assert.deepEqual(await shown(teacher), []);
});

test("nobody without a renewal sees the notice", { skip }, async () => {
  const x = await w.person("plain");
  assert.equal((await start({ ...(await w.code(x)), password: newPassword() })).kind, "redirect");
  assert.deepEqual(await RenewedPage("/programmes"), { kind: "redirect", location: "/programmes" });
  resetRequest();
  assert.deepEqual(await RenewedPage("/programmes"), { kind: "redirect", location: "/programmes" }, "a visitor goes where the sign-in page is");
});

test("a renewal without a clear answer gives no code and says so; pressed again it works; also for somebody who has left", { skip }, async () => {
  const sa = await admin("super_admin", "again");
  for (const [label, fault] of [["before", { status: 500 }], ["after", { status: 0, acted: true }], ["busy", { status: 429, code: "over_request_rate_limit" }]] as const) {
    const x = await w.person("renew");
    assert.equal(await w.use(await w.code(x)), "ok");
    await w.p.pg.query("UPDATE programme_enrolments SET status = 'withdrawn', ended_on = current_date WHERE id = $1", [x.enrolment]);
    w.p.fake.setFault((r) => (r.method === "PUT" ? fault : null));
    assert.deepEqual(await press(sa, "renewal", x), { error: "unfinished" }, label);
    w.p.fake.setFault(null);
    assert.equal((await w.codesOf(x)).length, 1, `${label}: no new code`);
    const { given } = await press(sa, "renewal", x);
    assert.equal(await w.use(given!), "ok", label);
  }
});

test("a renewal waits for a code that is being used, and two at once leave one living code", { skip }, async () => {
  const sa = await admin("super_admin", "two");
  const x = await w.person("held");
  assert.equal(await w.use(await w.code(x)), "ok");
  await press(sa, "renewal", x);
  await w.p.pg.query("UPDATE ascend_sign_in_codes SET reserved_at = now(), reservation_id = gen_random_uuid() WHERE participant_id = $1 AND used_at IS NULL", [x.participant]);
  const password = x.login.password;
  assert.deepEqual([await press(sa, "renewal", x), x.login.password === password], [{ error: "in_use" }, true], "nothing has changed");

  const y = await w.person("double");
  assert.equal(await w.use(await w.code(y)), "ok");
  const both = await Promise.all([w.issue(y, w.superAdmin, "renewal"), w.issue(y, w.superAdmin, "renewal")]);
  const living = (await w.codesOf(y)).filter((c) => !c.used_at && !c.cancelled_at);
  assert.equal(living.length, 1);
  const said = [];
  for (const c of both) said.push(typeof c === "string" ? c : await w.use(c));
  assert.equal(said.filter((s) => s === "ok").length, 1, String(said));
});
