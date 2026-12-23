// Videos kept on the phone (plan F6, F11). Fetched in pieces, so that stopping,
// going on and a new link after the old one has ended are the same thing: ask
// for the bytes that are not there yet. Nothing counts as downloaded until the
// checksum of the whole file is the server's. Only what may be kept.

import type { DownloadResponse } from "@gml/shared/api-contracts/app/media";
import { errorOf, type Api } from "./api";
import type { Store } from "./store";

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
  | { is: "none" | "done" | "update" | "paused" }
  | { is: "downloading"; percent: number }
  | { is: "failed"; error: string };

const part = (id: string) => `${id}.part`;
const whole = (id: string) => `${id}.mp4`;

export class Downloads {
  /** The run of each download that is under way; stopping or removing takes it away. */
  private runs = new Map<string, symbol>();
  private stopped = false;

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

  /** The name of the checked file, or null. An older one serves until the newer one is whole. */
  ready(mediaId: string): string | null {
    return this.store.file(mediaId) && this.files.size(whole(mediaId)) > 0 ? whole(mediaId) : null;
  }

  state(mediaId: string): State {
    const f = this.store.file(mediaId);
    if (!f) return { is: "none" };
    if (this.runs.has(mediaId)) return { is: "downloading", percent: Math.floor((100 * this.files.size(part(mediaId))) / f.bytes) };
    const now = this.store.media().find((m) => m.id === mediaId)?.download;
    if (f.done) return { is: now && now.sha256 !== f.sha256 ? "update" : "done" };
    return f.error ? { is: "failed", error: f.error } : { is: "paused" };
  }

  pause(mediaId: string): void {
    this.runs.delete(mediaId);
    const f = this.store.file(mediaId);
    if (f && !f.done) this.store.putFile({ ...f, paused: true, error: null });
    this.changed();
  }

  remove(mediaId: string): void {
    this.runs.delete(mediaId);
    this.files.remove(part(mediaId));
    this.files.remove(whole(mediaId));
    this.store.dropFile(mediaId);
    this.changed();
  }

  /** After each contact: what may not be kept any more goes (rights ended, online only, not hers). */
  reconcile(): void {
    const media = this.store.media();
    for (const f of this.store.files()) if (!media.find((m) => m.id === f.mediaId)?.offlineAllowed) this.remove(f.mediaId);
  }

  /** What the network or a missing Wi-Fi broke off goes on; what she paused or what went wrong otherwise waits for her. */
  async resume(): Promise<void> {
    for (const f of this.store.files()) if (!f.done && !f.paused && (f.error === null || f.error === "wifi" || f.error === "network")) await this.start(f.mediaId);
  }

  async start(mediaId: string): Promise<void> {
    if (this.runs.has(mediaId) || this.stopped) return;
    const info = this.store.media().find((m) => m.id === mediaId);
    if (!info?.offlineAllowed) return this.remove(mediaId);
    if (!info.download) return;
    const { bytes, sha256 } = info.download;
    const run = Symbol();
    this.runs.set(mediaId, run);
    /** Stopped, removed or signed out while something was awaited: touch nothing. */
    const gone = () => this.stopped || this.runs.get(mediaId) !== run;
    const was = this.store.file(mediaId);
    if (was && was.sha256 !== sha256) this.files.remove(part(mediaId));
    const row = { mediaId, bytes, sha256, done: false, paused: false, error: null as string | null };
    this.store.putFile(row);
    this.changed();
    const fail = (error: string) => this.store.putFile({ ...row, error });
    try {
      if (this.files.size(part(mediaId)) > bytes) this.files.remove(part(mediaId));
      const noRoom = () => this.files.free() - (bytes - this.files.size(part(mediaId))) < RESERVE_BYTES;
      if (noRoom()) return fail("no_space");
      if ((this.store.setting<boolean>("wifiOnly") ?? true) && !(await this.onWifi())) return gone() ? undefined : fail("wifi");

      const link = async (): Promise<string | null> => {
        const r = await this.api.call("GET", `media/${mediaId}/download`);
        if (gone()) return null;
        const d = r.body as DownloadResponse | null;
        if (r.status === 200 && d?.sha256 === sha256 && typeof d.url === "string") return d.url;
        const code = errorOf(r.body);
        // The contract: rights ended, online only or no longer hers, so the copy goes.
        if (r.status === 404 || (r.status === 403 && (code === "withdrawn" || code === "offline_not_allowed"))) this.remove(mediaId);
        else fail(r.status === 200 ? "changed" : (code ?? "network"));
        return null;
      };

      let url = gone() ? null : await link();
      let renewed = false;
      while (url) {
        const have = this.files.size(part(mediaId));
        if (have >= bytes) break;
        if (noRoom()) return fail("no_space");
        const r = await this.fetchRange(url, have, Math.min(have + PIECE_BYTES, bytes) - 1);
        if (gone()) return;
        if (r.status === 206 && r.bytes.length) {
          this.files.append(part(mediaId), r.bytes.subarray(0, bytes - have));
          renewed = false;
        } else if (r.status === 200 && r.bytes.length === bytes) {
          this.files.remove(part(mediaId));
          this.files.append(part(mediaId), r.bytes);
        } else if (r.status >= 400 && r.status < 500 && !renewed) {
          renewed = true;
          url = await link();
        } else return fail("network");
        this.changed();
      }
      if (!url) return;
      const sum = await this.files.sha256(part(mediaId));
      if (gone()) return;
      if (sum !== sha256) {
        this.files.remove(part(mediaId));
        return fail("checksum");
      }
      this.files.rename(part(mediaId), whole(mediaId));
      this.store.putFile({ ...row, done: true });
    } catch {
      if (!gone()) fail("network");
    } finally {
      if (this.runs.get(mediaId) === run) this.runs.delete(mediaId);
      this.changed();
    }
  }
}
