// Videos, pictures and PDFs kept on the phone (plan F6, F11). A video is fetched in
// pieces, so that stopping, going on and a new link after the old one has ended
// are the same thing: ask for the bytes that are not there yet. A picture is
// fetched whole with her token: a document is never given a link that works
// without it. Nothing counts as downloaded until the checksum of the whole file
// is the server's. Only what may be kept. What is queued goes one after the other.
// RTT's media are asked for by their reading or lesson; its list is asked at each
// contact (learn), and what has left it leaves the phone.

import type { DownloadResponse } from "@gml/shared/api-contracts/app/media";
import type { RttDownloadResponse, RttMediaResponse } from "@gml/shared/api-contracts/app/rtt-media";
import { errorOf, type Api, type Reply } from "./api";
import type { MediaFile, MediaInfo, Store } from "./store";

/** The files of one account, by name. */
export type Files = {
  free(): number;
  /** 0 when there is no such file. */
  size(name: string): number;
  append(name: string, bytes: Uint8Array): void;
  sha256(name: string): Promise<string>;
  rename(from: string, to: string): void;
  remove(name: string): void;
};
export type FetchRange = (url: string, from: number, to: number) => Promise<{ status: number; bytes: Uint8Array }>;

/** A download never leaves the phone with less than this free: her writing needs room. */
export const RESERVE_BYTES = 500 * 1024 * 1024;
export const PIECE_BYTES = 1024 * 1024;

export type State =
  | { is: "none" | "done" | "update" | "paused" | "queued" }
  | { is: "downloading"; percent: number }
  | { is: "failed"; error: string };

const part = (id: string) => `${id}.part`;
/** The whole file of a video, of a picture or PDF of the workbook, and of a PDF of RTT; a medium that is gone may have any. */
const names = (id: string) => [`${id}.mp4`, `${id}.img`, `${id}.pdf`] as const;
/** Where the server has it, and what the whole file is called. */
const roads = (m: MediaInfo) => ({
  link: m.item ? `rtt/lessons/${m.itemId}/download` : `media/${m.id}/download`,
  whole: m.item ? `rtt/readings/${m.itemId}/file?keep=1` : `media/${m.id}/file?keep=1`,
  name: `${m.id}.${m.kind === "video" ? "mp4" : m.item ? "pdf" : "img"}`,
});
/** Of an RTT video kept here: what is shown with it, and of which state of its record. */
export type Words = Pick<RttDownloadResponse, "revision" | "captions" | "transcript">;
/** Broken off by something that passes: it goes on by itself. */
const passing = (error: string | null) => error === null || error === "wifi" || error === "network";

/** The run of one download: whether it was taken away, and what to say when it does not work. */
type Run = { row: MediaFile; info: MediaInfo; gone: () => boolean; fail: (error: string) => void };

export class Downloads {
  /** The run of each download that is under way; stopping or removing takes it away. */
  private runs = new Map<string, symbol>();
  private stopped = false;
  private working = false;
  /** What the queue has tried since it began, so that a failure is not tried again at once. */
  private tried = new Set<string>();
  private learning: Promise<void> | null = null;

  constructor(
    private store: Store,
    private api: Api,
    private files: Files,
    private fetchRange: FetchRange,
    private onWifi: () => Promise<boolean>,
    private changed: () => void = () => {},
  ) {}

  stop(): void {
    this.stopped = true;
  }

  private info(mediaId: string): MediaInfo | undefined {
    return this.store.media().find((m) => m.id === mediaId);
  }

  words(mediaId: string): Words | null {
    return this.store.setting<Words | null>(`rtt:words:${mediaId}`) ?? null;
  }
  private keepWords(mediaId: string, d: RttDownloadResponse): void {
    this.store.set(`rtt:words:${mediaId}`, { revision: d.revision, captions: d.captions, transcript: d.transcript } satisfies Words);
  }

  /**
   * RTT's list of what may be kept (GET rtt/media): what is no longer in it leaves the phone at once, and captions that
   * changed are fetched again. Only an answer of the server takes something away. Asked only for somebody with RTT.
   */
  learn(): Promise<void> {
    if (this.stopped || !(this.store.setting("rtt:home") || this.store.rttMedia().length)) return Promise.resolve();
    return (this.learning ??= this.askList()
      .catch(() => {}) // the database closed under it, or no room: the next contact asks again
      .finally(() => (this.learning = null)));
  }

  private async askList(): Promise<void> {
    const r = await this.api.call("GET", "rtt/media");
    if (this.stopped) return;
    const items = (r.body as RttMediaResponse | null)?.items;
    if (r.status === 200 && Array.isArray(items)) this.store.set("rtt:media", items);
    else if (r.status === 403 && errorOf(r.body) === "forbidden") this.store.set("rtt:media", []);
    else return;
    this.reconcile();
    this.changed();
    for (const m of this.store.rttMedia()) {
      if (m.kind !== "video" || !this.store.file(m.id)?.done || this.words(m.id)?.revision === m.revision) continue;
      const w = await this.api.call("GET", `rtt/lessons/${m.itemId}/download`);
      if (this.stopped) return;
      if (w.status === 200) this.keepWords(m.id, w.body as RttDownloadResponse);
      this.changed();
    }
  }

  /** The name of the checked file, or null. An older one serves until the newer one is whole. */
  ready(mediaId: string): string | null {
    return this.store.file(mediaId) ? (names(mediaId).find((name) => this.files.size(name) > 0) ?? null) : null;
  }

  state(mediaId: string): State {
    const f = this.store.file(mediaId);
    if (!f) return { is: "none" };
    if (this.runs.has(mediaId)) return { is: "downloading", percent: Math.floor((100 * this.files.size(part(mediaId))) / f.bytes) };
    const now = this.info(mediaId)?.download;
    if (f.done) return { is: now && now.sha256 !== f.sha256 ? "update" : "done" };
    if (f.error) return { is: "failed", error: f.error };
    return { is: f.paused ? "paused" : "queued" };
  }

  /** Of these, what may be kept and is not here as the server has it now, and the bytes still to fetch. */
  missing(mediaIds: readonly string[]): { ids: string[]; bytes: number } {
    const ids: string[] = [];
    let bytes = 0;
    for (const id of mediaIds) {
      const info = this.info(id);
      if (!info?.offlineAllowed || !info.download) continue;
      const f = this.store.file(id);
      const same = f?.sha256 === info.download.sha256;
      if (same && f.done) continue;
      ids.push(id);
      bytes += info.download.bytes - (same ? this.files.size(part(id)) : 0);
    }
    return { ids, bytes };
  }

  /** Whether any of these is being fetched or waits its turn. */
  waiting(mediaIds: readonly string[]): boolean {
    return this.missing(mediaIds).ids.some((id) => ["downloading", "queued"].includes(this.state(id).is));
  }

  /** These, one after the other, after what is already queued. Also after a stop or a failure: go on. */
  async all(mediaIds: readonly string[]): Promise<void> {
    for (const id of this.missing(mediaIds).ids) {
      if (this.runs.has(id)) continue;
      this.want(this.info(id)!);
      this.tried.delete(id);
    }
    this.changed();
    await this.resume();
  }

  /** What she stops does not go on by itself. */
  halt(mediaIds: readonly string[]): void {
    for (const id of mediaIds) this.pause(id);
  }

  pause(mediaId: string): void {
    this.runs.delete(mediaId);
    const f = this.store.file(mediaId);
    if (f && !f.done) this.store.putFile({ ...f, paused: true, error: null });
    this.changed();
  }

  remove(mediaId: string): void {
    this.runs.delete(mediaId);
    for (const name of [part(mediaId), ...names(mediaId)]) this.files.remove(name);
    this.store.dropFile(mediaId);
    if (this.words(mediaId)) this.store.set(`rtt:words:${mediaId}`, null);
    this.changed();
  }

  /** After each contact: what may not be kept any more goes (rights ended, online only, not hers). */
  reconcile(): void {
    for (const f of this.store.files()) if (!this.info(f.mediaId)?.offlineAllowed) this.remove(f.mediaId);
  }

  /** One after the other: what is queued, and what the network or a missing Wi-Fi broke off. */
  async resume(): Promise<void> {
    // Called after each contact. Beside the queue, which the server refuses file by file in any case.
    void this.learn();
    if (this.working) return;
    this.working = true;
    this.tried.clear();
    const waits = (f: MediaFile) => !f.done && !f.paused && passing(f.error) && !this.runs.has(f.mediaId);
    try {
      for (;;) {
        const next = this.store.files().find((f) => waits(f) && !this.tried.has(f.mediaId));
        if (!next) return;
        this.tried.add(next.mediaId);
        await this.start(next.mediaId);
        if (this.stopped) return;
        // A full phone takes nothing more, also not what would still fit: the rest says so, and waits for her.
        if (this.store.file(next.mediaId)?.error === "no_space") {
          for (const f of this.store.files().filter(waits)) this.store.putFile({ ...f, error: "no_space" });
          this.changed();
          return;
        }
      }
    } finally {
      this.working = false;
    }
  }

  /** The row of a file to fetch as the server has it now; a half file of another one goes. */
  private want(m: MediaInfo): MediaFile {
    const { bytes, sha256 } = m.download!;
    const was = this.store.file(m.id);
    if (was && was.sha256 !== sha256) this.files.remove(part(m.id));
    const row = { mediaId: m.id, bytes, sha256, done: false, paused: false, error: null };
    this.store.putFile(row);
    return row;
  }

  async start(mediaId: string): Promise<void> {
    if (this.runs.has(mediaId) || this.stopped) return;
    const info = this.info(mediaId);
    if (!info?.offlineAllowed) return this.remove(mediaId);
    if (!info.download) return;
    const mine = Symbol();
    this.runs.set(mediaId, mine);
    const row = this.want(info);
    this.changed();
    const run: Run = {
      row,
      info,
      /** Stopped, removed or signed out while something was awaited: touch nothing. */
      gone: () => this.stopped || this.runs.get(mediaId) !== mine,
      fail: (error) => this.store.putFile({ ...row, error }),
    };
    const noRoom = () => this.files.free() - (row.bytes - this.files.size(part(mediaId))) < RESERVE_BYTES;
    try {
      if (this.files.size(part(mediaId)) > row.bytes) this.files.remove(part(mediaId));
      if (noRoom()) return run.fail("no_space");
      if ((this.store.setting<boolean>("wifiOnly") ?? true) && !(await this.onWifi())) return run.gone() ? undefined : run.fail("wifi");
      if (run.gone()) return;
      if (!(await (info.kind === "video" ? this.inPieces(run, noRoom) : this.atOnce(run)))) return;
      const sum = await this.files.sha256(part(mediaId));
      if (run.gone()) return;
      if (sum !== row.sha256) {
        this.files.remove(part(mediaId));
        return run.fail("checksum");
      }
      this.files.rename(part(mediaId), roads(info).name);
      this.store.putFile({ ...row, done: true });
    } catch {
      if (!run.gone()) run.fail(noRoom() ? "no_space" : "network");
    } finally {
      if (this.runs.get(mediaId) === mine) this.runs.delete(mediaId);
      this.changed();
    }
  }

  /**
   * The contract: rights ended, online only or no longer hers, so the copy goes. A server that is busy for a moment, or
   * a sign-in that is needed, is like a network that broke off.
   */
  private refused(r: Reply, run: Run): void {
    const code = errorOf(r.body);
    if (r.status === 404 || (r.status === 403 && (code === "withdrawn" || code === "offline_not_allowed" || code === "not_approved"))) this.remove(run.row.mediaId);
    else run.fail(r.auth || r.status === 429 || r.status >= 500 ? "network" : (code ?? "network"));
  }

  /** A picture or a PDF, into the half file. False: it did not come, and why is said. */
  private async atOnce(run: Run): Promise<boolean> {
    const { mediaId, bytes } = run.row;
    if (this.files.size(part(mediaId)) === bytes) return true;
    // shortcut: one request with a minute to answer. A PDF may have 9 MB, which needs 150 kB a second; in pieces, as a
    // video, when phones show that it often does not arrive.
    const r = await this.api.bytes(roads(run.info).whole);
    if (run.gone()) return false;
    if (r.status !== 200) {
      this.refused(r, run);
      return false;
    }
    this.files.remove(part(mediaId));
    this.files.append(part(mediaId), r.body as Uint8Array);
    return true;
  }

  /** A video, piece by piece into the half file. */
  private async inPieces(run: Run, noRoom: () => boolean): Promise<boolean> {
    const { mediaId, bytes, sha256 } = run.row;
    const link = async (): Promise<string | null> => {
      const r = await this.api.call("GET", roads(run.info).link);
      if (run.gone()) return null;
      const d = r.body as DownloadResponse | null;
      if (r.status === 200 && d?.sha256 === sha256 && typeof d.url === "string") {
        if (run.info.item) this.keepWords(mediaId, d as RttDownloadResponse);
        return d.url;
      }
      if (r.status === 200) run.fail("changed");
      else this.refused(r, run);
      return null;
    };

    let url = await link();
    let renewed = false;
    while (url) {
      const have = this.files.size(part(mediaId));
      if (have >= bytes) break;
      if (noRoom()) {
        run.fail("no_space");
        return false;
      }
      const r = await this.fetchRange(url, have, Math.min(have + PIECE_BYTES, bytes) - 1);
      if (run.gone()) return false;
      if (r.status === 206 && r.bytes.length) {
        this.files.append(part(mediaId), r.bytes.subarray(0, bytes - have));
        renewed = false;
      } else if (r.status === 200 && r.bytes.length === bytes) {
        this.files.remove(part(mediaId));
        this.files.append(part(mediaId), r.bytes);
      } else if (r.status >= 400 && r.status < 500 && !renewed) {
        renewed = true;
        url = await link();
      } else {
        run.fail("network");
        return false;
      }
      this.changed();
    }
    return url !== null;
  }
}

/** What holds a PDF only while its screen is open: the app's cache (native/files.ts), emptied at each start too. */
export type Cache = { write(name: string, bytes: Uint8Array): string; clear(): void };

/**
 * A PDF to read now, when it is not kept: fetched whole and written to the cache only. `path`: where the server has it.
 * `open`: the screen that asked is still there; an answer that comes after it has gone writes nothing. `gone`: not hers
 * to read, or erased.
 */
export async function readPdf(api: Pick<Api, "bytes">, path: string, cache: Cache, open: () => boolean): Promise<{ uri: string } | { why: "gone" | "offline" | "later" }> {
  const r = await api.bytes(path);
  if (!open()) return { why: "later" };
  if (r.status === 200) {
    try {
      return { uri: cache.write(`${/[0-9a-f-]{36}/.exec(path)?.[0] ?? "file"}.pdf`, r.body as Uint8Array) };
    } catch {
      return { why: "later" };
    }
  }
  if (r.status === 404 || r.status === 410 || (r.status === 403 && ["withdrawn", "forbidden"].includes(errorOf(r.body) ?? ""))) return { why: "gone" };
  return { why: r.status === 0 ? "offline" : "later" };
}
