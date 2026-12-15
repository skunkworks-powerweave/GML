// A transcode, END TO END: the real worker process claims a real job, downloads
// a real source from (a fake of) Supabase Storage, runs the real ffmpeg, uploads
// what it made, and writes the rows -- and then the output is read back the way
// a viewer's player would get it.
//
// Needs a database AND ffmpeg/ffprobe on PATH; skips, saying so, without them.
// CI's behaviour job installs ffmpeg and sets GML_REQUIRE_FFMPEG=1, which
// turns a missing ffmpeg into a failure instead. Storage is the in-process
// fake in _storage.ts; the database is an isolated schema (see _worker.ts).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsDatabase } from "./_harness.js";
import { withWorkerWorld, waitFor, seedJob, seedSubmission, sourceKeyFor, type WorkerWorld } from "./_worker.js";
import { startFakeStorage, type FakeStorage } from "./_storage.js";

const tools = ["ffmpeg", "ffprobe"].every((bin) => spawnSync(bin, ["-version"]).status === 0);
if (!tools && process.env.GML_REQUIRE_FFMPEG === "1") {
  throw new Error("GML_REQUIRE_FFMPEG=1 but ffmpeg/ffprobe are not on PATH");
}
const skip = needsDatabase() || (tools ? false : "ffmpeg/ffprobe not on PATH -- this runs a real transcode");

let storage: FakeStorage;
const dir = tools ? mkdtempSync(join(tmpdir(), "gml-e2e-")) : "";
before(async () => {
  if (!skip) storage = await startFakeStorage();
});
after(async () => {
  await storage?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** A short synthetic phone clip with sound, `size` WxH. */
function makeSource(name: string, size = "640x360"): Buffer {
  const out = join(dir, name);
  const r = spawnSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=25`,
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
    "-t", "2", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-shortest", out,
  ]);
  if (r.status !== 0) throw new Error(`could not make a source: ${r.stderr}`);
  return readFileSync(out);
}

type Video = { status: string; processing_log: string | null; hls_master_key: string | null; width: number | null; height: number | null };
const video = async (w: WorkerWorld, id: string) =>
  (await w.q<Video>(
    `SELECT status, processing_log, hls_master_key, width, height FROM ${w.schema}.video_submissions WHERE id = $1`,
    [id],
  ))[0]!;

/**
 * Seed a submission whose source is in Storage, run the worker, and wait for
 * the video to settle ('ready' or 'failed').
 */
async function runOnce(
  w: WorkerWorld,
  opts: { source: Buffer; processingLog?: string; attempts?: number },
): Promise<{ id: string; jobId: string; v: Video; output: string }> {
  const id = await seedSubmission(w, "queued", { processingLog: opts.processingLog });
  storage.put("videos-original", sourceKeyFor(id), opts.source, "video/mp4");
  const jobId = await seedJob(w, id, { status: "queued", attempts: opts.attempts ?? 0, maxAttempts: 3 });
  const worker = w.spawnWorker({ NEXT_PUBLIC_SUPABASE_URL: storage.url });
  const settled = await waitFor(async () => {
    const v = await video(w, id);
    return v.status === "ready" || v.status === "failed" ? v : null;
  }, 120_000, 500);
  assert.ok(settled, `the transcode never finished: ${JSON.stringify(await video(w, id))}\n${worker.output()}`);
  // Let the job's own outcome write land before anyone reads it.
  await new Promise((r) => setTimeout(r, 1000));
  await worker.kill();
  return { id, jobId, v: settled, output: worker.output() };
}

/** runOnce, and the video must have become ready. */
async function transcodeOnce(
  w: WorkerWorld,
  opts: { source: Buffer; processingLog?: string; attempts?: number },
): Promise<{ id: string; v: Video; output: string }> {
  const r = await runOnce(w, opts);
  assert.equal(r.v.status, "ready", `the transcode failed: ${r.v.processing_log}\n${r.output}`);
  return r;
}

test(
  "F09: a transcode that succeeds clears the failure note an earlier attempt left",
  { skip, timeout: 180_000 },
  async () => {
    await withWorkerWorld(async (w) => {
      // Attempt 2 of 3, after attempt 1 left its note.
      const { v } = await transcodeOnce(w, {
        source: makeSource("retried.mp4"),
        processingLog: "attempt failed, retrying: Error: sign videos-original/x.mp4: fetch failed",
        attempts: 1,
      });
      assert.equal(v.processing_log, null, `a ready video still carries an old failure: ${v.processing_log}`);
    });
  },
);

test(
  "F144: the worker uploads the whole ladder and points the video at its master playlist",
  { skip, timeout: 180_000 },
  async () => {
    await withWorkerWorld(async (w) => {
      const { id, v } = await transcodeOnce(w, { source: makeSource("ladder.mp4", "1280x720") });
      const prefix = `hls/${id}/`;
      const keys = storage.keys("videos-hls", prefix).map((k) => k.slice(prefix.length));
      for (const name of ["master.m3u8", "v0.m3u8", "v1.m3u8", "v2.m3u8", "v0_00000.ts", "v1_00000.ts", "v2_00000.ts"]) {
        assert.ok(keys.includes(name), `${name} was not uploaded (got ${keys.join(", ")})`);
      }
      assert.equal(v.hls_master_key, `${prefix}master.m3u8`, "the video must point at the master, or the player sees one rendition");
      const master = storage.get("videos-hls", `${prefix}master.m3u8`)!.body.toString();
      assert.equal((master.match(/#EXT-X-STREAM-INF/g) ?? []).length, 3);
      const [row] = await w.q<{ kind: string }>(`SELECT kind FROM ${w.schema}.files WHERE object_key = $1`, [`${prefix}master.m3u8`]);
      assert.equal(row?.kind, "hls_master");
    });
  },
);

// ── F15 ──────────────────────────────────────────────────────────────────────

const jobState = async (w: WorkerWorld, jobId: string) =>
  (await w.q<{ status: string; attempts: number }>(`SELECT status, attempts FROM ${w.schema}.jobs WHERE id = $1`, [jobId]))[0]!;
const ledgerErrors = async (w: WorkerWorld, id: string) =>
  (await w.q<{ error: string | null }>(`SELECT error FROM ${w.schema}.transcode_jobs WHERE video_submission_id = $1`, [id])).map(
    (r) => r.error ?? "",
  );

test(
  "F15: a corrupt source fails ONCE, with its reason first, instead of three identical attempts",
  { skip, timeout: 180_000 },
  async () => {
    await withWorkerWorld(async (w) => {
      // What a broken phone export looks like: bytes, not media.
      const garbage = Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 7919) % 251));
      const { id, jobId, v, output } = await runOnce(w, { source: garbage });
      assert.equal(v.status, "failed");
      const job = await jobState(w, jobId);
      assert.deepEqual(job, { status: "dead", attempts: 1 }, `a source no retry can fix was retried:\n${output}`);
      // The DLQ shows the first 60 characters of the attempt's error. They
      // used to be "Error: ffmpeg exited 183 ffmpeg version 7.1 Copyright".
      const [err] = await ledgerErrors(w, id);
      assert.doesNotMatch(err!.slice(0, 120), /ffmpeg version|Copyright/, `the error starts with the banner: ${err!.slice(0, 120)}`);
      assert.match(err!.slice(0, 120), /could not be read as a video|Invalid data|moov atom/i);
    });
  },
);

test(
  "F15: an audio-only file is refused, not published as a 'video' with no picture",
  { skip, timeout: 180_000 },
  async () => {
    await withWorkerWorld(async (w) => {
      const out = join(dir, "audio-only.mp4");
      const r = spawnSync("ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", "2", "-c:a", "aac", out,
      ]);
      assert.equal(r.status, 0, String(r.stderr));
      const { jobId, v, output } = await runOnce(w, { source: readFileSync(out) });
      assert.equal(v.status, "failed", `an audio-only file became '${v.status}':\n${output}`);
      assert.match(v.processing_log ?? "", /no picture/i, "the teacher is not told why");
      assert.deepEqual(await jobState(w, jobId), { status: "dead", attempts: 1 });
    });
  },
);

// ── The uploader is told ─────────────────────────────────────────────────────────

const bellFor = (w: WorkerWorld, videoId: string) =>
  w.q<{ user_id: string; kind: string; subject: string; body: string | null; entity_type: string; entity_id: string }>(
    `SELECT user_id, kind, subject, body, entity_type, entity_id FROM ${w.schema}.notifications WHERE entity_id = $1 ORDER BY created_at`,
    [videoId],
  );

/** A source that becomes ready, credited to `userId` (or nobody), with whatever else `before` seeds. */
async function readyFor(w: WorkerWorld, userId: string | null, before?: (id: string) => Promise<void>) {
  const id = await seedSubmission(w, "queued");
  if (userId) await w.q(`UPDATE ${w.schema}.video_submissions SET submitted_by_user_id = $2, caption_raw = 'a private caption' WHERE id = $1`, [id, userId]);
  await before?.(id);
  storage.put("videos-original", sourceKeyFor(id), makeSource(`bell-${id}.mp4`), "video/mp4");
  await seedJob(w, id, { status: "queued", attempts: 0, maxAttempts: 3 });
  const worker = w.spawnWorker({ NEXT_PUBLIC_SUPABASE_URL: storage.url });
  const settled = await waitFor(async () => {
    const v = await video(w, id);
    return v.status === "ready" || v.status === "failed" ? v : null;
  }, 120_000, 500);
  assert.equal(settled?.status, "ready", `the transcode did not finish ready: ${JSON.stringify(settled)}\n${worker.output()}`);
  await new Promise((r) => setTimeout(r, 1000));
  await worker.kill();
  return id;
}

test(
  "a transcode that succeeds tells its uploader once, in words that name nothing about the video; nobody else, and nothing for a clip with no uploader",
  { skip, timeout: 240_000 },
  async () => {
    await withWorkerWorld(async (w) => {
      const uploader = "aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb";
      const id = await readyFor(w, uploader);
      const rows = await bellFor(w, id);
      assert.equal(rows.length, 1, JSON.stringify(rows));
      assert.deepEqual({ user: rows[0]!.user_id, kind: rows[0]!.kind, type: rows[0]!.entity_type }, { user: uploader, kind: "video.transcoded", type: "video_submission" });
      assert.equal(rows[0]!.subject, "Your video is ready to watch");
      assert.ok(!JSON.stringify(rows).includes("private caption"), "a caption is never copied into a notification");

      // Credited to nobody: no row at all.
      const anonymous = await readyFor(w, null);
      assert.equal((await bellFor(w, anonymous)).length, 0);

      // Already told (a re-run of the same video): still exactly one row.
      const told = await readyFor(w, uploader, async (vid) => {
        await w.q(
          `INSERT INTO ${w.schema}.notifications (user_id, kind, subject, entity_type, entity_id) VALUES ($1, 'video.transcoded', 'earlier', 'video_submission', $2)`,
          [uploader, vid],
        );
      });
      const again = await bellFor(w, told);
      assert.deepEqual(again.map((r) => r.subject), ["earlier"], "a video already announced is not announced twice");
    });
  },
);

test("a failed transcode writes no 'ready' notification", { skip, timeout: 180_000 }, async () => {
  await withWorkerWorld(async (w) => {
    const id = await seedSubmission(w, "queued");
    await w.q(`UPDATE ${w.schema}.video_submissions SET submitted_by_user_id = $2 WHERE id = $1`, [id, "aaaaaaaa-1111-4222-8333-cccccccccccc"]);
    storage.put("videos-original", sourceKeyFor(id), Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 7919) % 251)), "video/mp4");
    await seedJob(w, id, { status: "queued", attempts: 0, maxAttempts: 3 });
    const worker = w.spawnWorker({ NEXT_PUBLIC_SUPABASE_URL: storage.url });
    const settled = await waitFor(async () => {
      const v = await video(w, id);
      return v.status === "ready" || v.status === "failed" ? v : null;
    }, 120_000, 500);
    assert.equal(settled?.status, "failed");
    await new Promise((r) => setTimeout(r, 1000));
    await worker.kill();
    assert.equal((await bellFor(w, id)).length, 0);
  });
});
