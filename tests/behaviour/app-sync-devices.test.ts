// The phones a person gets notifications on (spec 174, F13), over the real
// route. Nothing is sent to one before Phase 6. The tokens are invented.

import { appProvider, closeAppDb, consoleOf, phone, type AppProvider } from "./_app-api.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { needsDatabase } from "./_harness.js";
import { workbookWorld } from "./_workbook-world.js";

const skip = needsDatabase();
let p: AppProvider;
let x: Awaited<ReturnType<typeof workbookWorld>>;

before(async () => {
  if (skip) return;
  p = await appProvider();
  x = await workbookWorld(p.pg, "appdev");
});
after(async () => {
  if (skip) return;
  await x.finish();
  await p.close();
  await closeAppDb();
});

const rows = async (...users: string[]) =>
  (await p.pg.query(`SELECT user_id AS who, device_id AS device, platform, app_version AS version, push_token AS token, revoked_at IS NOT NULL AS ended FROM app_devices WHERE user_id = ANY($1::uuid[]) ORDER BY created_at`, [users])).rows;

test("a phone is registered, brought up to date, changes hands, and is ended", { skip }, async () => {
  const [a, b] = [await x.person("a"), await x.person("b")];
  const [hers, his] = [(await p.signedIn(a.user)).accessToken, (await p.signedIn(b.user)).accessToken];
  const [one, two] = [`one-${x.t}`, `two-${x.t}`];
  const device = { deviceId: randomUUID(), platform: "android", appVersion: "1.0.0" };
  const row = (who: string, values: Record<string, unknown> = {}) => ({ who, device: device.deviceId, platform: "android", version: "1.0.0", token: null, ended: false, ...values });
  const said = await consoleOf(async () => {
    const made = await phone.device(hers, { ...device, pushToken: null });
    assert.deepEqual([made.status, made.raw], [204, ""]);
    assert.deepEqual(await rows(a.user), [row(a.user)]);
    await phone.device(hers, { ...device, appVersion: "1.1.0", pushToken: one });
    await phone.device(hers, { ...device, appVersion: "1.1.0", pushToken: one });
    assert.deepEqual(await rows(a.user), [row(a.user, { version: "1.1.0", token: one })]);
    // Somebody else signs in on the same phone: its token goes with him.
    assert.equal((await phone.device(his, { ...device, pushToken: one })).status, 204);
    assert.deepEqual(await rows(a.user, b.user), [row(a.user, { version: "1.1.0", ended: true }), row(b.user, { token: one })]);
    // He cannot end hers, and is not told that there is one.
    await phone.device(hers, { ...device, pushToken: two });
    const other = { deviceId: randomUUID() };
    assert.equal((await phone.deviceGone(his, other)).status, 204);
    assert.equal((await phone.deviceGone(his, { deviceId: device.deviceId })).status, 204);
    assert.deepEqual(await rows(a.user, b.user), [row(a.user, { token: two }), row(b.user, { ended: true })]);
    assert.equal((await phone.deviceGone(his, { deviceId: device.deviceId })).status, 204, "a second time");
  });
  assert.equal(said, "", "a token is never in the log");
});

test("her second phone gets the token the first one had, and only the phone she names is ended", { skip }, async () => {
  const me = await x.person("twophones");
  const token = (await p.signedIn(me.user)).accessToken;
  const [first, second] = [randomUUID(), randomUUID()];
  const register = (deviceId: string, pushToken: string) => phone.device(token, { deviceId, platform: "android", appVersion: "1.0.0", pushToken });
  const now = async () => (await rows(me.user)).map((r) => [r.device, r.token, r.ended]);
  await register(first, `move-${x.t}`);
  await register(second, `move-${x.t}`);
  assert.deepEqual(await now(), [[first, null, true], [second, `move-${x.t}`, false]]);
  await register(first, `new-${x.t}`);
  assert.equal((await phone.deviceGone(token, { deviceId: first })).status, 204);
  assert.deepEqual(await now(), [[first, null, true], [second, `move-${x.t}`, false]]);
});

test("one person cannot register without end", { skip }, async () => {
  const token = (await p.signedIn((await x.person("endless")).user)).accessToken;
  const status = [];
  for (let i = 0; i < 31; i++) status.push((await phone.device(token, { deviceId: randomUUID(), platform: "android", appVersion: "1.0.0", pushToken: null })).status);
  assert.deepEqual([new Set(status.slice(0, 30)), status[30]], [new Set([204]), 429]);
});

test("anything else is refused", { skip }, async () => {
  const token = (await p.signedIn((await x.person("refused")).user)).accessToken;
  const good = { deviceId: randomUUID(), platform: "ios", appVersion: "1.0.0", pushToken: null };
  for (const bad of [{}, { ...good, platform: "web" }, { ...good, deviceId: "x" }, { ...good, pushToken: "x".repeat(256) }, { ...good, pushToken: undefined }, { ...good, appVersion: "" }, { ...good, userId: randomUUID() }]) {
    const r = await phone.device(token, bad);
    assert.deepEqual([r.status, r.error], [400, "invalid_request"], JSON.stringify(bad).slice(0, 80));
  }
  assert.equal((await phone.device(token, "{")).error, "invalid_json");
  assert.equal((await phone.device(token, { ...good, appVersion: "x".repeat(17 * 1024) })).error, "too_large");
  assert.equal((await phone.deviceGone(token, {})).error, "invalid_request");
  assert.equal((await phone.device(token, good)).status, 204);
});
