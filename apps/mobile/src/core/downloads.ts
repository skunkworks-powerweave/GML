// Videos and pictures kept on the phone (plan F6, F11). A video is fetched in
// pieces, so that stopping, going on and a new link after the old one has ended
// are the same thing: ask for the bytes that are not there yet. A picture is
// fetched whole with her token: a document is never given a link that works
// without it. Nothing counts as downloaded until the checksum of the whole file
// is the server's. Only what may be kept. What is queued goes one after the other.

import type { DownloadResponse } from "@gml/shared/api-contracts/app/media";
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
/** The whole file of a video and of a picture; a medium that is gone may have either. */
const names = (id: string) => [`${id}.mp4`, `${id}.img`] as const;
/** Broken off by something that passes: it goes on by itself. */
const passing = (error: string | null) => error === null || error === "wifi" || error === "network";

/** The run of one download: whether it was taken away, and what to say when it does not work. */
type Run = { row: MediaFile; gone: () => boolean; fail: (error: string) => void };

export class Downloads {
  /** The run of each download that is under way; stopping or removing takes it away. */
  private runs = new Map<string, symbol>();
  private stopped = false;
  private working = false;
  /** What the queue has tried since it began, so that a failure is not tried again at once. */
  private tried = new Set<string>();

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
    this.changed();
  }

  /** After each contact: what may not be kept any more goes (rights ended, online only, not hers). */
  reconcile(): void {
    for (const f of this.store.files()) if (!this.info(f.mediaId)?.offlineAllowed) this.remove(f.mediaId);
  }

  /** One after the other: what is queued, and what the network or a missing Wi-Fi broke off. */
  async resume(): Promise<void> {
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
      const video = info.kind === "video";
      if (!(await (video ? this.inPieces(run, noRoom) : this.atOnce(run)))) return;
      const sum = await this.files.sha256(part(mediaId));
      if (run.gone()) return;
      if (sum !== row.sha256) {
        this.files.remove(part(mediaId));
        return run.fail("checksum");
      }
      this.files.rename(part(mediaId), names(mediaId)[video ? 0 : 1]);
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
    if (r.status === 404 || (r.status === 403 && (code === "withdrawn" || code === "offline_not_allowed"))) this.remove(run.row.mediaId);
    else run.fail(r.auth || r.status === 429 || r.status >= 500 ? "network" : (code ?? "network"));
  }

  /** A picture, into the half file. False: it did not come, and why is said. */
  private async atOnce(run: Run): Promise<boolean> {
    const { mediaId, bytes } = run.row;
    if (this.files.size(part(mediaId)) === bytes) return true;
    // shortcut: one request with a minute to answer, for pictures of a few hundred KB; in pieces when they are larger.
    const r = await this.api.bytes(`media/${mediaId}/file?keep=1`);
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
      const r = await this.api.call("GET", `media/${mediaId}/download`);
      if (run.gone()) return null;
      const d = r.body as DownloadResponse | null;
      if (r.status === 200 && d?.sha256 === sha256 && typeof d.url === "string") return d.url;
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
