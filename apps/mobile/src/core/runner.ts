// When the queue is sent: at once when asked or when the network comes back,
// a little after she writes, now and then while the app is open, and after a
// failure only when its wait is over. A wait is not shortened by writing: each
// try fixes what is in its message, so trying often would make one change of
// every few words.

import type { Blocked } from "./api";
import { nextDelay, type Engine, type Outcome } from "./engine";

export const EDIT_DELAY_MS = 10_000;
export const IDLE_MS = 5 * 60_000;

type Marks = { setting<T>(name: string): T | undefined; set(name: string, value: unknown): void };
const BLOCKED = new Set<Outcome>(["signin", "locked", "password", "update"]);

export class Runner {
  blocked: Blocked | null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private due = Infinity;
  private notBefore = 0;
  private stopped = false;

  constructor(
    private engine: Pick<Engine, "sync" | "failures" | "retryAfterMs">,
    private marks: Marks,
    private online: () => boolean,
    private changed: () => void = () => {},
    private done: () => void = () => {},
  ) {
    this.blocked = marks.setting<Blocked>("blocked") ?? null;
  }

  private at(ms: number): void {
    const due = Date.now() + ms;
    if (this.stopped || due >= this.due) return;
    clearTimeout(this.timer);
    this.due = due;
    this.timer = setTimeout(() => void this.now(), ms);
  }

  /** She wrote something. */
  edited(): void {
    if (!this.blocked) this.at(Math.max(EDIT_DELAY_MS, this.notBefore - Date.now()));
  }

  async now(): Promise<Outcome> {
    clearTimeout(this.timer);
    this.due = Infinity;
    if (this.stopped) return "later";
    // With no network nothing is put into a message; the network coming back calls this again.
    if (!this.online()) return "offline";
    const out = await this.engine.sync();
    if (this.stopped) return out;
    this.blocked = BLOCKED.has(out) ? (out as Blocked) : null;
    this.marks.set("blocked", this.blocked);
    const wait = out === "done" || this.blocked ? 0 : nextDelay(this.engine.failures, this.engine.retryAfterMs);
    this.notBefore = Date.now() + wait;
    if (out === "done") {
      this.done();
      this.at(IDLE_MS);
    } else if (!this.blocked) this.at(wait);
    this.changed();
    return out;
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }
}
