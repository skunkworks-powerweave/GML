// Notifications on the phone (plan F12): apps/mobile/src/core/notify.ts with a
// real SQLite; the phone's system and the server are the test's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sqlite } from "./_mobile.ts";
import type { Api, Reply } from "../../apps/mobile/src/core/api.ts";
import { Notify, remindAt, type Notices } from "../../apps/mobile/src/core/notify.ts";
import { migrate } from "../../apps/mobile/src/core/sql.ts";
import { Store } from "../../apps/mobile/src/core/store.ts";
import { deviceGone, deviceRequest } from "../../packages/shared/src/api-contracts/app/devices.ts";

/** Indian time in December 2026. */
const ist = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 11, day, hour, minute) - 330 * 60_000);

function hers(over: { token?: Notices["token"]; allowed?: boolean; status?: number } = {}) {
  const db = sqlite();
  migrate(db);
  const store = new Store(db, randomUUID);
  const phone = { allowed: over.allowed ?? true, status: over.status ?? 204, asked: [] as boolean[], reminder: null as Date | null, sent: [] as { method: string; path: string; body: unknown }[] };
  const notices: Notices = {
    allowed: async (ask) => (phone.asked.push(ask), phone.allowed),
    token: over.token ?? null,
    remind: async (at) => void (phone.reminder = at),
    platform: "android",
    appVersion: "0.1.0",
  };
  const api = { call: async (method: string, path: string, body: unknown): Promise<Reply> => (phone.sent.push({ method, path, body }), { status: phone.status, body: null }) } as unknown as Api;
  return { store, phone, notify: new Notify(store, api, notices), again: () => new Notify(store, api, notices) };
}
const waits = (s: Store, id = "l1") => s.tickRtt("lesson", id, true, "Invented lesson");
const sent = (s: Store) => s.waiting().forEach((r) => s.take({ serverTime: ist(1, 9).toISOString(), offlineUntil: ist(15, 9).toISOString(), results: [{ id: r.change.id, result: "accepted" }], cursor: "c", full: false, enrolments: null, noteIds: null, copyIds: null, media: null, activities: [], notes: [], copies: [] } as never, { wall: 0, mono: 0, run: "one" }));

test("the reminder: three days after work began to wait, then every three days, never at night; gone when nothing waits", () => {
  const { store } = hers();
  assert.equal(remindAt(store, ist(1, 9)), null);
  waits(store);
  assert.deepEqual(remindAt(store, ist(1, 9)), ist(4, 9));
  waits(store, "l2");
  assert.deepEqual(remindAt(store, ist(2, 12)), ist(4, 9), "more work does not put it off");
  assert.deepEqual(remindAt(store, ist(4, 9)), ist(7, 9), "it has just been shown");
  assert.deepEqual(remindAt(store, ist(12, 8)), ist(13, 9));
  sent(store);
  assert.equal(store.unsent(), 0);
  assert.equal(remindAt(store, ist(12, 9)), null);
  waits(store, "l3");
  assert.deepEqual(remindAt(store, ist(12, 23, 30)), ist(16, 7), "half past eleven at night becomes seven in the morning");
  assert.deepEqual(remindAt(store, ist(10, 9)), ist(13, 9), "the clock was turned back");
});

test("nothing is asked, planned or sent before she switches it on; refused by the phone it stays off", async () => {
  const token = async () => assert.fail("nobody may ask for an address");
  const k = hers({ token, allowed: false });
  waits(k.store);
  await k.notify.plan(ist(1, 9));
  await k.notify.tell();
  assert.deepEqual([k.notify.on, k.phone.asked, k.phone.reminder, k.phone.sent], [false, [], null, []]);
  assert.equal(await k.notify.switchOn(ist(1, 9)), false);
  assert.deepEqual([k.notify.on, k.phone.asked, k.phone.reminder, k.phone.sent], [false, [true], null, []]);
});

test("a build that GML cannot reach reminds her of waiting work and sends nothing anywhere", async () => {
  const k = hers();
  waits(k.store);
  assert.equal(await k.notify.switchOn(ist(1, 9)), true);
  assert.deepEqual([k.notify.reachable, k.notify.on, k.phone.reminder, k.phone.sent], [false, true, ist(4, 9), []]);
  await k.notify.switchOff();
  assert.deepEqual([k.notify.on, k.phone.reminder, k.phone.sent], [false, null, []]);
});

test("a build with a project: the address goes to GML at every start, and is taken back also when the first try is lost", async () => {
  let n = 0;
  const k = hers({ token: async () => `ExponentPushToken[invented-${++n}]` });
  assert.equal(await k.notify.switchOn(ist(1, 9)), true);
  await k.again().tell();
  assert.deepEqual(k.phone.sent.map((s) => `${s.method} ${s.path}`), ["POST devices", "POST devices"]);
  const [first, second] = k.phone.sent.map((s) => deviceRequest.parse(s.body));
  assert.deepEqual([first!.deviceId, second!.pushToken], [k.store.deviceId(), "ExponentPushToken[invented-2]"]);
  k.phone.sent.length = 0;
  k.phone.status = 0;
  await k.notify.switchOff();
  k.phone.status = 204;
  await k.again().tell();
  await k.again().tell();
  assert.deepEqual(k.phone.sent.map((s) => `${s.method} ${s.path}`), ["DELETE devices", "DELETE devices"], "repeated once, then no more");
  assert.equal(deviceGone.parse(k.phone.sent[1]!.body).deviceId, k.store.deviceId());
});

test("forbidden in the phone's settings: GML is told, and hears again when it is allowed", async () => {
  const k = hers({ token: async () => "ExponentPushToken[invented]" });
  await k.notify.switchOn(ist(1, 9));
  k.phone.allowed = false;
  await k.again().tell();
  k.phone.allowed = true;
  await k.again().tell();
  assert.deepEqual(k.phone.sent.map((s) => s.method), ["POST", "DELETE", "POST"]);
  assert.deepEqual(k.phone.asked, [true, false, false, false], "only her own touch may bring up the system's question");
});

test("a service that does not answer, or a sign-out meanwhile, stops nothing", async () => {
  const lost = hers({ token: async () => Promise.reject(new Error("no answer")) });
  assert.equal(await lost.notify.switchOn(ist(1, 9)), true);
  const k = hers({ token: async () => (k.store.set("notify", false), "ExponentPushToken[late]") });
  await k.notify.switchOn(ist(1, 9));
  assert.deepEqual([lost.phone.sent, k.phone.sent], [[], []]);
});
