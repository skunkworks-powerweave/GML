// The phone's side of opening an interactive module (WP 7.5; src/core/scorm.ts):
// what it asks the server, what it hands to the browser window, and what it says
// when that does not work. The server and the windows are stand-ins; no device.
// All text is invented.

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Reply } from "../../apps/mobile/src/core/api.ts";
import { openScorm, scormState, type Windows } from "../../apps/mobile/src/core/scorm.ts";
import bo from "../../apps/mobile/src/i18n/bo.json";
import en from "../../apps/mobile/src/i18n/en.json";
import hi from "../../apps/mobile/src/i18n/hi.json";

const SERVER = "https://lms.example.org";
const PATH = `/api/scorm/open?ticket=${"a".repeat(43)}`;

/** A phone: what was asked of the server, what was opened, and how often the module was closed. */
function phone(reply: Reply, how: { inApp?: "cancel" | "opened" | "none"; browser?: "none" } = {}) {
  const seen = { asked: [] as string[], inApp: [] as string[], browser: [] as string[], closed: 0, waiting: new Set<() => void>() };
  const api = {
    call: async (method: string, path: string) => {
      seen.asked.push(`${method} ${path}`);
      return reply;
    },
  };
  const windows: Windows = {
    inApp: async (url) => {
      seen.inApp.push(url);
      if (how.inApp === "none") throw new Error("no window here");
      return { type: how.inApp ?? "cancel" };
    },
    browser: async (url) => {
      seen.browser.push(url);
      if (how.browser === "none") throw new Error("no browser");
    },
    onReturn: (back) => {
      const once = () => {
        seen.waiting.delete(once);
        back();
      };
      seen.waiting.add(once);
      return () => void seen.waiting.delete(once);
    },
  };
  return {
    seen,
    open: () => openScorm(api, SERVER, "m-1", windows, () => seen.closed++),
    /** The app is in front again. */
    comeBack: () => [...seen.waiting].forEach((f) => f()),
  };
}
const ticket: Reply = { status: 200, body: { path: PATH } };

test("iOS: the window answers when she closes it, and the subject is fetched again then, once", async () => {
  const p = phone(ticket, { inApp: "cancel" });
  assert.equal(await p.open(), "window");
  assert.deepEqual(p.seen.asked, ["POST scorm/m-1/ticket"]);
  assert.deepEqual(p.seen.inApp, [SERVER + PATH]);
  assert.deepEqual(p.seen.browser, []);
  assert.equal(p.seen.closed, 1);
  p.comeBack();
  assert.equal(p.seen.closed, 1, "nothing is waited for any more");
});

test("Android: the window answers at once, so the fetch waits until she is back", async () => {
  const p = phone(ticket, { inApp: "opened" });
  assert.equal(await p.open(), "window");
  assert.equal(p.seen.closed, 0);
  p.comeBack();
  p.comeBack();
  assert.equal(p.seen.closed, 1);
});

test("no window on this phone: its browser, and the screen is told", async () => {
  const p = phone(ticket, { inApp: "none" });
  assert.equal(await p.open(), "browser");
  assert.deepEqual(p.seen.browser, [SERVER + PATH]);
  p.comeBack();
  assert.equal(p.seen.closed, 1);
});

test("neither opens: she is told, and nothing waits", async () => {
  const p = phone(ticket, { inApp: "none", browser: "none" });
  assert.equal(await p.open(), "rtt.scormFailed");
  assert.equal(p.seen.waiting.size, 0);
  assert.equal(p.seen.closed, 0);
});

test("a refusal is said in words, and nothing is opened", async () => {
  const cases: [Reply, string][] = [
    [{ status: 0, body: null }, "error.offline"],
    [{ status: 404, body: { error: "not_found" } }, "rtt.lessonGone"],
    [{ status: 429, body: { error: "rate_limited" } }, "error.rate_limited"],
    [{ status: 500, body: null }, "error.unavailable"],
    [{ status: 401, body: null, auth: "signin" }, "signIn.ended"],
    [{ status: 403, body: null, auth: "locked" }, "error.inactive"],
    [{ status: 403, body: null, auth: "password" }, "error.password_change_required"],
    [{ status: 426, body: null, auth: "update" }, "error.update_required"],
  ];
  for (const [reply, words] of cases) {
    const p = phone(reply);
    assert.equal(await p.open(), words, `${reply.status} ${reply.auth ?? ""}`);
    assert.deepEqual([p.seen.inApp, p.seen.browser, p.seen.waiting.size, p.seen.closed], [[], [], 0, 0]);
  }
});

test("only a ticket address of our own server is handed to the phone", async () => {
  for (const path of [undefined, 7, "https://elsewhere.example/api/scorm/open?ticket=a", "@elsewhere.example/", "//elsewhere.example", "/api/scorm/open?ticket=a&next=//x", "/admin"]) {
    const p = phone({ status: 200, body: { path } });
    assert.equal(await p.open(), "error.unavailable", String(path));
    assert.deepEqual([p.seen.inApp, p.seen.browser, p.seen.waiting.size], [[], [], 0]);
  }
});

test("what a module reports of itself has words in every language", () => {
  const all = { "not attempted": "word.not_started", incomplete: "word.in_progress", completed: "word.completed", passed: "rtt.passed", failed: "word.failed", browsed: "word.browsed" };
  for (const [status, key] of Object.entries(all)) {
    assert.equal(scormState(status), key);
    assert.ok(key in en && key in hi, key);
  }
  for (const key of ["rtt.openScorm", "rtt.scormBrowser", "rtt.scormFailed", "word.failed", "word.browsed"]) {
    for (const texts of [en, hi, bo]) assert.ok((texts as Record<string, string>)[key], key);
  }
});
