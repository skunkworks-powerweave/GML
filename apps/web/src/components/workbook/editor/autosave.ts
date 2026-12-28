// What happens to what an administrator writes (spec 174, WP 4.3). One Autosave holds one draft and gets it to the server:
//   - after a short pause, at most one save every 5 seconds while typing (the player's own timing), and at once on `flush`;
//   - one request at a time; a lost reply is repeated, which changes nothing twice;
//   - every save names the draft it was made from. Somebody else's change is a conflict: nothing is sent until the
//     person has chosen, item by item.

import { canonicalJson, type Problem } from "@gml/shared/workbook";
import { retryDelayMs } from "@/components/forms/draft-resilience";
import { merge, type Side } from "./merge";
import type { Json } from "./model";

export const PAUSE_MS = 2000;
export const GAP_MS = 5000;
/** Next takes a request of 1 MB at most. */
export const MAX_SENT_BYTES = 900_000;

export type SaveInput = { activityId: string; definition: Json; base: string | null; reviewers?: { hi?: string; bo?: string } };
export type SaveReply = { ok: true; hash: string; versionNo: number; changed: boolean; problems: Problem[] } | { ok: false; error: string };
export type LoadReply = { ok: true; definition: unknown; hash: string; by: string | null; at: string } | { ok: false; error: string };
export type Send = { save(input: SaveInput): Promise<SaveReply>; load(activityId: string): Promise<LoadReply> };

export type Conflict = { base: Json; theirs: Json; hash: string; by: string | null; at: string };
export type State = "saved" | "saving" | "conflict" | "stopped";

export class Autosave {
  draft: Json;
  /** The server's draft as last seen: what a change is compared with, and where a merge starts. */
  private saved: Json;
  hash: string | null;
  problems: Problem[];
  /** Why the last save did not land: a server code, "retry" or "signed_out". */
  trouble: string | null = null;
  conflict: Conflict | null = null;
  reviewers: { hi?: string; bo?: string } = {};
  /** Every state of the server's draft this page has had: a page drawn before the last save is not somebody else's change. */
  private had: Set<string | null>;
  /** Sent and not yet answered for: the server may have any of them. */
  private sent: string[] = [];
  private sending = false;
  private failures = 0;
  private sentAt = -GAP_MS;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private gone = false;

  constructor(
    private activityId: string,
    draft: Json,
    hash: string | null,
    problems: Problem[],
    private send: Send,
    private changed: () => void,
    private stored: () => void = () => undefined,
  ) {
    this.draft = this.saved = draft;
    this.hash = hash;
    this.problems = problems;
    this.had = new Set([hash]);
  }

  private get dirty(): boolean {
    return canonicalJson(this.draft) !== canonicalJson(this.saved);
  }
  /** Is there anything that leaving the page would lose? */
  get unsaved(): boolean {
    return this.dirty || this.conflict !== null;
  }
  knows(hash: string | null): boolean {
    return this.had.has(hash);
  }
  state(): State {
    if (this.conflict) return "conflict";
    if (!this.dirty && !this.sending) return "saved";
    return this.trouble ? "stopped" : "saving";
  }

  change(draft: Json): void {
    this.draft = draft;
    // What was refused may be accepted now.
    if (this.trouble !== "retry") this.trouble = null;
    this.changed();
    this.schedule();
  }

  /** What a page read again says about publishing; a save that is still to come says it better. */
  take(problems: Problem[]): void {
    if (!this.unsaved) this.problems = problems;
  }

  /** Somebody else's draft, taken while nothing here is unsaved. */
  adopt(draft: Json, hash: string): void {
    if (this.unsaved) return;
    this.draft = this.saved = draft;
    this.hash = hash;
    this.had.add(hash);
    this.changed();
  }

  /** The draft chosen item by item, saved on top of theirs. */
  resolve(choice: Record<string, Side>): Promise<boolean> {
    const c = this.conflict;
    if (!c) return Promise.resolve(false);
    this.draft = merge(this.draft, c.theirs, choice);
    this.saved = c.theirs;
    this.hash = c.hash;
    this.had.add(c.hash);
    this.conflict = null;
    this.changed();
    return this.flush();
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(wait = Math.max(PAUSE_MS, this.sentAt + GAP_MS - Date.now())) {
    if (this.gone || this.timer || this.conflict || !this.dirty) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run(false);
    }, wait);
  }

  private stop(trouble: string): false {
    this.trouble = trouble;
    this.clearTimer();
    if (trouble === "retry") this.schedule(retryDelayMs(this.failures++));
    this.changed();
    return false;
  }

  /** One request. False when the server does not have the draft after it. */
  private async step(): Promise<boolean> {
    const definition = this.draft;
    const sent = canonicalJson(definition);
    if (new TextEncoder().encode(sent).length > MAX_SENT_BYTES) return this.stop("too_large");
    this.sent.push(sent);
    this.sentAt = Date.now();
    this.sending = true;
    this.changed();
    try {
      const reply = await this.send.save({ activityId: this.activityId, definition, base: this.hash, reviewers: this.reviewers });
      if (!reply.ok) return reply.error === "conflict" ? await this.compare() : this.stop(reply.error);
      this.sent = [];
      this.saved = definition;
      this.hash = reply.hash;
      this.had.add(reply.hash);
      this.problems = reply.problems;
      this.trouble = null;
      this.failures = 0;
      if (reply.changed) this.stored();
      return true;
    } catch {
      return this.stop("retry");
    } finally {
      this.sending = false;
      this.changed();
    }
  }

  /** The server's draft is not the one this was made from. */
  private async compare(): Promise<boolean> {
    const theirs = await this.send.load(this.activityId);
    if (!theirs.ok) return this.stop(theirs.error);
    const has = canonicalJson(theirs.definition);
    const definition = theirs.definition as Json;
    this.trouble = null;
    this.had.add(theirs.hash);
    // A save of this page whose reply was lost, or the same text: nothing to ask.
    if (this.sent.includes(has) || has === canonicalJson(this.draft)) {
      this.sent = [];
      this.saved = definition;
      this.hash = theirs.hash;
      return true;
    }
    this.conflict = { base: this.saved, theirs: definition, hash: theirs.hash, by: theirs.by, at: theirs.at };
    this.clearTimer();
    return false;
  }

  /** `all`: until nothing is left. Requests never overlap: each run waits for the one before. */
  private run(all: boolean): Promise<boolean> {
    const done = this.queue.then(async () => {
      // shortcut: a bound, so that two things that keep changing each other cannot loop for ever.
      for (let i = 0; i < 5 && this.dirty && !this.conflict; i++) {
        if (!(await this.step())) return false;
        if (!all) break;
      }
      this.schedule();
      return !this.unsaved;
    });
    this.queue = done.catch(() => undefined);
    return done;
  }

  /** Send everything now. True when the server has all of it. */
  flush(): Promise<boolean> {
    this.clearTimer();
    return this.run(true);
  }

  /** In the browser: ask before the tab closes with unsaved text, and send what is left when the page goes. */
  start(): () => void {
    this.gone = false;
    this.schedule();
    const win = typeof window === "undefined" ? null : window;
    const ask = (e: Event) => {
      if (this.unsaved) e.preventDefault();
    };
    const now = () => void this.flush();
    win?.addEventListener("beforeunload", ask);
    win?.addEventListener("online", now);
    return () => {
      win?.removeEventListener("beforeunload", ask);
      win?.removeEventListener("online", now);
      this.gone = true;
      this.clearTimer();
      void this.flush();
    };
  }
}
