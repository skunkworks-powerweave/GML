// Gets the queue to the server and what is new back (plan F7). One exchange at a
// time. A lost answer changes nothing on the phone, so the same changes go again
// with the same ids. When the account on the phone changes, `stop` makes every
// answer still on its way be thrown away.

import type { SyncResponse } from "@gml/shared/api-contracts/app/sync";
import type { VersionResponse } from "@gml/shared/api-contracts/app/versions";
import { errorOf, type Api, type Blocked } from "./api";
import type { Moment } from "./offline";
import { MAX_CHANGES, type Place, type Store } from "./store";

/** done: the server answered. offline: it did not. later: it answered that it cannot now. */
export type Outcome = "done" | "offline" | "later" | Blocked;

export const BACKOFF_MS = [5_000, 15_000, 60_000, 300_000, 1_800_000] as const;
/** How long to wait after so many failures in a row, a little more or less each time. */
export const nextDelay = (failures: number, retryAfterMs = 0, random = Math.random): number =>
  Math.max(retryAfterMs, BACKOFF_MS[Math.min(Math.max(failures, 1), BACKOFF_MS.length) - 1]! * (0.8 + random() * 0.4));

/** As much of the contract as tells an answer of ours from anything else. */
const isSync = (b: unknown): b is SyncResponse => {
  const s = b as SyncResponse | null;
  return Boolean(
    s &&
      typeof s.cursor === "string" &&
      typeof s.serverTime === "string" &&
      typeof s.offlineUntil === "string" &&
      typeof s.full === "boolean" &&
      Array.isArray(s.results) &&
      Array.isArray(s.activities) &&
      Array.isArray(s.notes) &&
      Array.isArray(s.copies),
  );
};
const isVersion = (b: unknown): b is VersionResponse => {
  const v = b as VersionResponse | null;
  return Boolean(v && typeof v.id === "string" && typeof v.hash === "string" && Array.isArray(v.definition?.parts) && Array.isArray(v.media));
};

/** Exchanges after one another when more is waiting than one message takes. */
const ROUNDS = 20;

export class Engine {
  private running: Promise<Outcome> | null = null;
  private again = false;
  private stopped = false;
  private limit = MAX_CHANGES;
  sending = false;
  failures = 0;
  retryAfterMs = 0;

  constructor(
    private store: Store,
    private api: Api,
    private moment: () => Moment,
    private changed: () => void = () => {},
  ) {}

  stop(): void {
    this.stopped = true;
  }

  /** Called while one is under way, it is done once more when that one ends. */
  sync(): Promise<Outcome> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      let out: Outcome;
      do {
        this.again = false;
        out = await this.exchange();
      } while (this.again && out === "done" && !this.stopped);
      return out;
    })().finally(() => (this.running = null));
    return this.running;
  }

  private async exchange(): Promise<Outcome> {
    /** Tried in a round in which nothing was decided: behind the rest until the next run. */
    const held = new Set<string>();
    for (let round = 0; round < ROUNDS; round++) {
      if (this.stopped) return "later";
      const message = this.store.message(new Date(this.moment().wall), this.limit, held);
      this.sending = true;
      this.changed();
      const r = await this.api.call("POST", "sync", message);
      this.sending = false;
      if (this.stopped) return "later";
      if (r.auth) return this.end(r.auth);
      // Too much at once: fewer changes, also from now on until one gets through.
      if (r.status === 413 && errorOf(r.body) === "too_large" && this.limit > 1) {
        this.limit = Math.floor(Math.min(this.limit, message.changes.length) / 2) || 1;
        continue;
      }
      if (r.status !== 200 || !isSync(r.body)) {
        this.failures++;
        this.retryAfterMs = (r.body as { retryAfterMs?: number } | null)?.retryAfterMs ?? 0;
        return this.end(r.status === 0 ? "offline" : "later");
      }
      const before = this.store.waiting().length;
      this.store.take(r.body, this.moment());
      this.failures = this.retryAfterMs = 0;
      this.limit = MAX_CHANGES;
      this.changed();
      const moved = this.store.waiting().length < before || r.body.results.some((x) => x.error === "too_old");
      // A change the server cannot carry out answers `wait` every time: it must not stand in the way of the others.
      // `not_tried`: the server's time was up before it looked. While something is decided the order stays as it is.
      if (!moved) for (const x of r.body.results) if (x.result === "wait" && x.error !== "not_tried") held.add(x.id);
      if (!this.store.free(held).length) break;
    }
    return this.end(await this.fetchContent());
  }

  private end<T extends Outcome>(out: T): T {
    this.changed();
    return out;
  }

  /** The activities that are new or changed, one after the other. */
  private async fetchContent(): Promise<Outcome> {
    const asked = new Set<string>();
    for (const { versionId, enrolmentId } of this.store.missingContent()) {
      if (asked.has(`${versionId}/${enrolmentId}`)) continue;
      asked.add(`${versionId}/${enrolmentId}`);
      const r = await this.api.call("GET", `versions/${versionId}?enrolment=${enrolmentId}`);
      if (this.stopped) return "later";
      if (r.auth) return r.auth;
      if (r.status === 200 && isVersion(r.body)) {
        this.store.putContent(r.body);
        this.changed();
      } else if (r.status !== 404) break; // next time
    }
    return "done";
  }

  /** An activity as it is now, for her screen only: what may not be kept is in it and nothing of it is written down. */
  async live(p: Place): Promise<VersionResponse | null> {
    const version = this.store.versionFor(p);
    if (!version) return null;
    const r = await this.api.call("GET", `versions/${version}?enrolment=${p.enrolment}`);
    return !this.stopped && r.status === 200 && isVersion(r.body) ? r.body : null;
  }
}
