// The upload tray ends at the server's status -- executed.
//
// ── THE DEFECT (DF-02, spec 172 TR-10) ───────────────────────────────────────
//
// UploadProgress set a confirmed upload's row to "transcoding" once and nothing
// ever set "ready" or "failed". RefreshWhileProcessing re-renders server
// components only and keeps client state, so the tray kept saying "transcoding"
// for a video the worker had finished (or failed) a minute after the upload,
// until the page was reloaded.
//
// ── HOW ──────────────────────────────────────────────────────────────────────
//
//   * GET /api/videos/[id]/status: the REAL route handler, signed in through the
//     auth stub, against Postgres -- the owner gets the stored status, someone
//     who may not see the video gets a 404.
//   * WatchTranscode: the real component under mount() with effects, timers and
//     fetch mocked -- cadence, visibility, the cap, and what it reports.
//   * UploadProgress: the real tray; a confirmed upload's row watches, and what
//     the watcher reports is what the row ends at.

import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { signIn, outcome, closeAppDb } from "./_server-actions.js";
import { mount, hostElements, textOf, withAppRouter } from "./_ui.js";
import { needsDatabase } from "./_harness.js";
import { observationWorld } from "./_observation-world.js";
import { uploadScript } from "./_stubs/upload-actions.ts";

// The tray's two server actions and the tus transfer are its boundaries (see
// upload-confirm.test.ts); the status route is not imported by the tray.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    const url = resolved.url.replace(/\\/g, "/");
    const fromTray = /\/components\/video\/UploadProgress\.tsx$/.test((context.parentURL ?? "").replace(/\\/g, "/"));
    if (fromTray && /\/app\/\(authenticated\)\/uploads\/actions\.ts$/.test(decodeURIComponent(url))) {
      return { url: new URL("./_stubs/upload-actions.ts", import.meta.url).href, shortCircuit: true };
    }
    if (fromTray && /\/lib\/video\/tus-upload\.ts$/.test(url)) {
      return { url: new URL("./_stubs/tus-upload.ts", import.meta.url).href, shortCircuit: true };
    }
    return resolved;
  },
});

const skip = needsDatabase();
after(closeAppDb);

// ── The route ────────────────────────────────────────────────────────────────

async function statusOf(user: Parameters<typeof signIn>[0], id: string) {
  signIn(user);
  const { GET } = await import("../../apps/web/src/app/api/videos/[id]/status/route.ts");
  return outcome(async () => {
    const res = await GET(new Request(`http://x/api/videos/${id}/status`), { params: Promise.resolve({ id }) });
    return { status: res.status, body: await res.json() };
  });
}

test("the owner reads the stored status of her video; someone who may not see it gets a 404", { skip }, async () => {
  const w = await observationWorld("trst");
  let fileId: string | undefined;
  try {
    fileId = (
      await w.c.query(
        `INSERT INTO files (bucket, object_key, mime_type, kind, status) VALUES ('videos-original', $1, 'video/mp4', 'video_original', 'stored') RETURNING id`,
        [`test/${w.T}/status`],
      )
    ).rows[0].id as string;
    const id = (
      await w.c.query(
        `INSERT INTO video_submissions (file_id, source, status, context_type, submitted_by_user_id)
         VALUES ($1, 'direct', 'queued', 'generic', $2) RETURNING id`,
        [fileId, w.teacher.id],
      )
    ).rows[0].id as string;

    for (const status of ["queued", "transcoding", "ready", "failed"]) {
      // 'ready' is only storable with its playlist and verification (a CHECK).
      await w.c.query(
        `UPDATE video_submissions
            SET status = $2::video_status,
                hls_master_key = CASE WHEN $2 = 'ready' THEN 'hls/test/index.m3u8' END,
                verified_at = CASE WHEN $2 = 'ready' THEN now() END
          WHERE id = $1`,
        [id, status],
      );
      assert.deepEqual(
        await statusOf(w.teacher, id),
        { kind: "returned", value: { status: 200, body: { status } } },
        `the owner sees '${status}' as the server has it`,
      );
    }
    assert.deepEqual(
      await statusOf(w.admin, id),
      { kind: "returned", value: { status: 200, body: { status: "failed" } } },
      "an administrator may see any video's status",
    );

    // A generic video is its uploader's and the administrators'. Another signed-in
    // user is answered as if it did not exist, as are a malformed id and no session.
    assert.deepEqual(await statusOf(w.observer, id), { kind: "notFound" });
    assert.deepEqual(await statusOf(w.teacher, "not-a-uuid"), { kind: "notFound" });
    assert.deepEqual(await statusOf(w.teacher, "00000000-0000-4000-8000-000000000000"), { kind: "notFound" });
    assert.deepEqual(await statusOf(null, id), { kind: "returned", value: { status: 401, body: { error: "unauthenticated" } } });
  } finally {
    await w.c.query(`DELETE FROM video_submissions WHERE file_id = $1`, [fileId ?? null]);
    await w.c.query(`DELETE FROM files WHERE id = $1`, [fileId ?? null]);
    await w.cleanup();
  }
});

// ── The watcher ──────────────────────────────────────────────────────────────

const SUBMISSION = "0f30f424-1654-4fd7-81ae-cb9925662052";
const EVERY = 15_000;
const settleAsync = () => new Promise((r) => setImmediate(r));

/** Run `body` with a fake clock, fetch and document; the tab starts visible. */
async function watching(
  answers: (call: number) => { status: number; body?: unknown } | "offline",
  body: (w: {
    tick: (ms?: number) => Promise<void>;
    fetched: string[];
    settled: Array<[string, boolean]>;
    hide: (hidden: boolean) => void;
  }) => Promise<void>,
) {
  const g = globalThis as Record<string, unknown>;
  const { fetch: realFetch } = globalThis;
  const hadDocument = "document" in g;
  const doc = { visibilityState: "visible" };
  const fetched: string[] = [];
  g.fetch = async (url: string) => {
    fetched.push(url);
    const a = answers(fetched.length);
    if (a === "offline") throw new TypeError("Failed to fetch");
    return { ok: a.status < 400, status: a.status, json: async () => a.body };
  };
  g.document = doc;
  mock.timers.reset();
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  const settled: Array<[string, boolean]> = [];
  const { WatchTranscode } = await import("../../apps/web/src/components/video/UploadProgress.tsx");
  const m = mount(
    WatchTranscode as (p: unknown) => unknown,
    { id: "row-1", submissionId: SUBMISSION, onSettled: (id: string, failed: boolean) => void settled.push([id, failed]) },
    { effects: true },
  );
  try {
    await body({
      tick: async (ms = EVERY) => {
        mock.timers.tick(ms);
        await settleAsync();
      },
      fetched,
      settled,
      hide: (hidden) => void (doc.visibilityState = hidden ? "hidden" : "visible"),
    });
  } finally {
    m.unmount();
    mock.timers.reset();
    g.fetch = realFetch;
    if (!hadDocument) delete g.document;
  }
}

test("the watcher asks every 15 s, only while the tab is visible, and reports when the worker is done", async () => {
  const sequence = ["queued", "transcoding", "ready"];
  await watching((n) => ({ status: 200, body: { status: sequence[n - 1] } }), async ({ tick, fetched, settled, hide }) => {
    await tick(EVERY - 1);
    assert.deepEqual(fetched, [], "not before the first 15 s");

    hide(true);
    await tick(1);
    assert.deepEqual(fetched, [], "a hidden tab is not asked on a metered connection");
    hide(false);

    await tick();
    assert.deepEqual(fetched, [`/api/videos/${SUBMISSION}/status`]);
    await tick();
    assert.equal(fetched.length, 2);
    assert.deepEqual(settled, [], "queued and transcoding: still on its way");

    await tick();
    assert.deepEqual(settled, [["row-1", false]], "ready: reported, not failed");
  });
});

test("the watcher reports failed, and the review states count as done", async () => {
  await watching(() => ({ status: 200, body: { status: "failed" } }), async ({ tick, settled }) => {
    await tick();
    assert.deepEqual(settled, [["row-1", true]]);
  });
  await watching(() => ({ status: 200, body: { status: "review_pending" } }), async ({ tick, settled }) => {
    await tick();
    assert.deepEqual(settled, [["row-1", false]]);
  });
});

test("the watcher rides out a dropped connection or a 5xx, and stops for good on a 4xx", async () => {
  await watching((n) => (n === 1 ? "offline" : n === 2 ? { status: 503 } : { status: 200, body: { status: "ready" } }), async ({ tick, fetched, settled }) => {
    await tick();
    await tick();
    assert.deepEqual(settled, [], "offline and 503 settle nothing");
    await tick();
    assert.equal(fetched.length, 3, "and it kept asking");
    assert.deepEqual(settled, [["row-1", false]]);
  });
  for (const status of [401, 403, 404]) {
    await watching(() => ({ status, body: { error: "x" } }), async ({ tick, fetched, settled }) => {
      await tick();
      await tick(10 * EVERY);
      assert.equal(fetched.length, 1, `${status}: asking again will not change the answer`);
      assert.deepEqual(settled, []);
    });
  }
});

test("the watcher gives up after 20 minutes", async () => {
  await watching(() => ({ status: 200, body: { status: "transcoding" } }), async ({ tick, fetched, settled }) => {
    for (let i = 0; i < 100; i++) await tick();
    assert.equal(fetched.length, 80, "every 15 s for 20 minutes, then no more");
    assert.deepEqual(settled, []);
  });
});

// ── The tray ─────────────────────────────────────────────────────────────────

type El = { type: unknown; props: Record<string, unknown> };
function findAll(node: unknown, type: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) for (const n of node) findAll(n, type, out);
  else if (node && typeof node === "object" && "props" in (node as object)) {
    const el = node as El;
    if (el.type === type) out.push(el);
    findAll(el.props.children, type, out);
  }
  return out;
}

async function confirmedTray(body: (t: { row: () => string; watchers: () => El[] }) => Promise<void>) {
  const ctx = (
    createRequire(new URL("../../apps/web/package.json", import.meta.url))(
      "next/dist/shared/lib/app-router-context.shared-runtime",
    ) as { AppRouterContext: { _currentValue: unknown } }
  ).AppRouterContext;
  const previous = ctx._currentValue;
  const routerCalls: string[] = [];
  ctx._currentValue = (withAppRouter(null, routerCalls) as { props: { value: unknown } }).props.value;
  const script = uploadScript();
  script.calls = [];
  script.begin = async () => ({
    ok: true,
    submissionId: SUBMISSION,
    bucket: "videos-original",
    objectKey: "u/0f30f424.mp4",
    chunkBytes: 6 * 1024 * 1024,
    supabase: { url: "http://storage.test", anonKey: "publishable-key" },
  });
  script.complete = async () => ({ ok: true });
  try {
    const { UploadProgress, WatchTranscode } = await import("../../apps/web/src/components/video/UploadProgress.tsx");
    const m = mount(UploadProgress as (p: unknown) => unknown, { contextType: "generic" }, { intl: "en" });
    const input = hostElements(m.rerender()).find((el) => el.type === "input")!;
    await (input.props.onChange as (e: unknown) => Promise<void>)({
      target: { files: [{ name: "lesson.mp4", size: 1234, type: "video/mp4" }], value: "x" },
    });
    for (let i = 0; i < 5; i++) await settleAsync();
    await body({
      row: () => textOf(hostElements(m.rerender()).find((el) => el.type === "li") ?? null),
      watchers: () => findAll(m.rerender(), WatchTranscode),
    });
  } finally {
    ctx._currentValue = previous;
  }
}

test("tray: a confirmed upload watches its video, and the row ends where the server says", async () => {
  for (const failed of [false, true]) {
    await confirmedTray(async ({ row, watchers }) => {
      assert.match(row(), /transcoding/i, row());
      const [w] = watchers();
      assert.ok(w, "the confirmed row watches its video");
      assert.equal(w.props.submissionId, SUBMISSION, "THAT upload's submission, not another");

      (w.props.onSettled as (id: string, failed: boolean) => void)(w.props.id as string, failed);
      if (failed) {
        assert.match(row(), /failed/i, row());
        assert.match(row(), /Transcode failed/, "and says what to do");
      } else {
        assert.match(row(), /ready/i, row());
        assert.doesNotMatch(row(), /transcoding|failed/i, row());
      }
      assert.deepEqual(watchers(), [], "a settled row stops watching");
    });
  }
});
