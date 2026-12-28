// What happens to what she types (spec 174; plan F8, the web side). One Saver
// holds the questions and note boxes of one activity and gets them to the
// server:
//   - after a short pause, at most one save every 5 seconds while she types,
//     and at once when flush() is called (leaving a part, leaving the page);
//   - one request at a time; after a lost reply the same request again, before
//     newer text;
//   - every save names what she saw (`base`). A question somebody else changed
//     is a conflict: it is not sent again until she has chosen;
//   - until the server has it, her text is also kept on the device, keyed by
//     her login, and survives a refresh or an expired sign-in.
//
// The device keys start with draft-resilience's "gml-form-draft:", so signing
// out asks about them and removes them like any other unsent answer.

import { MAX_ANSWER_CHARS, type Answer, type Answers } from "@gml/shared/workbook";
import { COPIES_CLEARED, retryDelayMs } from "@/components/forms/draft-resilience";
import type { Practice, SaveInput, SaveResult } from "@/lib/workbook/draft";
import type { WorkbookError } from "@/lib/workbook/errors";
import type { NoteInput, NoteResult } from "@/lib/workbook/notes";

export const PAUSE_MS = 2000;
export const GAP_MS = 5000;

export type SignedOut = { ok: false; error: "signed_out" };
export type Send = {
  answers(input: SaveInput): Promise<SaveResult | SignedOut>;
  note(input: NoteInput): Promise<NoteResult | SignedOut>;
};

export type SaverSetup = {
  userId: string;
  activityId: string;
  enrolmentId: string;
  versionId: string;
  /** The latest attempt's number and the draft's revision. */
  attempt: number;
  revision: number;
  answers: Answers;
  parts: string[];
  part?: string;
  /** Where she got to in each video, in seconds, by media id. */
  video?: Record<string, number>;
  /** The ids of the choice and longText blocks. */
  fields: string[];
  /** Every note box, with the note that is in it now (no `id` when empty). */
  notes: { block: string; id?: string; body: string; revision: number }[];
  /** The longest text for a field that is shorter than the common limit. */
  max?: Record<string, number>;
  /** The fields typed on one line: "keep both" joins their two texts with a space. */
  oneLine?: string[];
  /** Her practice picks. Not an answer: they travel in `resume`, and there is no device copy of them. */
  practice?: Practice;
  /** Fields she cannot change here: device text for them is listed in `left`, never sent. */
  locked?: string[];
};

export type SaveStatus = "saved" | "saving" | "waiting" | "conflict" | "fix" | "stopped";
type Request = { kind: "answers"; input: SaveInput } | { kind: "note"; block: string; input: NoteInput };
type Kept = { v: Answer | null; base: Answer | null; c: boolean };

/** Refusals that sending the same text again cannot change. */
const STOPS: string[] = ["closed", "enrolment_closed", "already_submitted", "not_found", "not_open", "version_unknown", "forbidden", "no_consent", "invalid_answers", "too_large"];

/** A v4 id. (randomUUID is missing outside https and localhost.) */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 15) | 64;
  b[8] = (b[8]! & 63) | 128;
  const x = [...b].map((n) => n.toString(16).padStart(2, "0")).join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const sorted = (v: Answer) => (Array.isArray(v) ? JSON.stringify([...v].sort()) : v);
/** Own properties only: `constructor` is a legal id. */
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);
/** `over` on top of `under`, pick by pick: the last one made wins, as on the server. */
const picksOver = (under: Practice, over: Practice): Practice =>
  Object.fromEntries([...new Set([...Object.keys(under), ...Object.keys(over)])].map((b) => [b, { ...own(under, b), ...own(over, b) }]));
const put = (o: Answers, k: string, v: Answer | undefined) => {
  if (v === undefined) delete o[k];
  else o[k] = v;
};

/** localStorage, or null where it is absent or refuses. */
function device(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

export class Saver {
  /** What is on the screen. */
  values: Answers;
  /** What the server had when she last saw it. */
  private saved: Answers;
  private noteIds = new Map<string, { id: string; revision: number }>();
  private parts: Set<string>;
  private savedParts: Set<string>;
  private part?: string;
  private savedPart?: string;
  private video: Record<string, number>;
  private savedVideo: Record<string, number>;
  private practice: Practice;
  private savedPractice: Practice;
  private leaving = false;
  attempt: number;
  revision: number;
  /** The other text, for each field changed in two places. */
  conflicts = new Map<string, Answer | undefined>();
  /** The fields the server would not take, by name. */
  problems: string[] = [];
  /** Why the last save did not land. */
  trouble: WorkbookError | "signed_out" | "signed_out_elsewhere" | "retry" | null = null;
  /** Device text for locked fields. */
  left: { block: string; value: Answer }[] = [];
  private inflight: Request | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sentAt = -GAP_MS;
  private failures = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private gone = false;
  /** Signed out: nothing more goes on the device. */
  private wiped = false;
  /** Signed out in another tab: nothing more is sent either. */
  private over = false;

  constructor(
    private setup: SaverSetup,
    private send: Send,
    private changed: () => void,
  ) {
    this.values = { ...setup.answers };
    this.saved = { ...setup.answers };
    for (const n of setup.notes) {
      this.values[n.block] = this.saved[n.block] = n.body;
      this.noteIds.set(n.block, { id: n.id ?? newId(), revision: n.revision });
    }
    this.parts = new Set(setup.parts);
    this.savedParts = new Set(setup.parts);
    this.part = this.savedPart = setup.part;
    this.video = { ...setup.video };
    this.savedVideo = { ...setup.video };
    this.practice = picksOver({}, setup.practice ?? {});
    this.savedPractice = picksOver({}, setup.practice ?? {});
    this.attempt = setup.attempt;
    this.revision = setup.revision;
  }

  // ── reading it ───────────────────────────────────────────────────────────

  private blank(k: string, v: Answer | undefined): boolean {
    if (v === undefined) return true;
    if (Array.isArray(v)) return v.length === 0;
    return this.noteIds.has(k) ? v === "" : v.trim() === "";
  }
  private same(k: string, a: Answer | undefined, b: Answer | undefined): boolean {
    if (this.blank(k, a) || this.blank(k, b)) return this.blank(k, a) && this.blank(k, b);
    return sorted(a!) === sorted(b!);
  }
  private dirty(k: string): boolean {
    return !this.same(k, this.values[k], this.saved[k]);
  }
  private keys(): string[] {
    return [...new Set([...Object.keys(this.values), ...Object.keys(this.saved)])];
  }
  /** Longer than the field takes: never sent, never cut. */
  tooLong(k: string): boolean {
    const v = this.values[k];
    return typeof v === "string" && Array.from(v).length > (this.setup.max?.[k] ?? MAX_ANSWER_CHARS);
  }
  private sendable = (k: string) => this.dirty(k) && !this.conflicts.has(k) && !this.tooLong(k);

  /** What is on the screen for the questions, without the note boxes. */
  answers(): Answers {
    return Object.fromEntries(Object.entries(this.values).filter(([k]) => !this.noteIds.has(k)));
  }
  has(partOrTick: string): boolean {
    return this.parts.has(partOrTick);
  }
  get passed(): string[] {
    return [...this.parts];
  }
  /** The note in a note box, as the server last had it. */
  noteOf(block: string) {
    return this.noteIds.get(block);
  }
  get stopped(): boolean {
    return this.over || (this.trouble !== null && STOPS.includes(this.trouble));
  }
  /** Her text that the server does not have. */
  unsent(): { block: string; value: Answer }[] {
    return this.keys()
      .filter((k) => this.dirty(k) || this.conflicts.has(k))
      .map((k) => ({ block: k, value: this.values[k] ?? "" }));
  }
  state(): SaveStatus {
    if (this.conflicts.size) return "conflict";
    if (this.stopped) return "stopped";
    if (this.keys().some((k) => this.tooLong(k))) return "fix";
    if (this.trouble) return "waiting";
    return this.inflight || this.next() ? "saving" : "saved";
  }

  position(mediaId: string): number | undefined {
    return this.video[mediaId];
  }

  /** Her pick on a practice item. */
  picked(block: string, item: string): string | undefined {
    return own(own(this.practice, block) ?? {}, item);
  }
  private newPicks(): Practice {
    return Object.fromEntries(
      Object.entries(this.practice).flatMap(([block, items]) => {
        const fresh = Object.entries(items).filter(([item, option]) => own(own(this.savedPractice, block) ?? {}, item) !== option);
        return fresh.length ? [[block, Object.fromEntries(fresh)]] : [];
      }),
    );
  }

  // ── changing it ──────────────────────────────────────────────────────────

  pick(block: string, item: string, option: string): void {
    this.practice = picksOver(this.practice, { [block]: { [item]: option } });
    this.changed();
    this.schedule();
  }
  /** "Try again": the screen forgets the pick; the server keeps the last one made. */
  unpick(block: string, item: string): void {
    this.practice = { ...this.practice, [block]: Object.fromEntries(Object.entries(own(this.practice, block) ?? {}).filter(([i]) => i !== item)) };
    this.changed();
  }

  /** How far she is in a video: the furthest point. It asks for no request: it goes with the next one. */
  seen(mediaId: string, seconds: number): void {
    if (Math.floor(seconds) > (this.video[mediaId] ?? 0)) this.video[mediaId] = Math.floor(seconds);
  }

  change(block: string, value: Answer): void {
    put(this.values, block, value);
    this.problems = this.problems.filter((b) => b !== block);
    // Different text may be accepted: try again.
    if (this.trouble === "too_large" || this.trouble === "invalid_answers") this.trouble = null;
    this.keep(block);
    this.changed();
    this.schedule();
  }
  /** A part passed with Next, or a ticked confirmation. The set only grows. */
  pass(id: string): void {
    if (this.parts.has(id)) return;
    this.parts.add(id);
    this.changed();
    this.schedule();
  }
  at(part: string): void {
    this.part = part;
    this.schedule();
  }
  choose(block: string, which: "mine" | "theirs" | "both"): Promise<boolean> {
    const theirs = this.conflicts.get(block);
    const mine = this.values[block];
    this.conflicts.delete(block);
    if (which === "theirs") put(this.values, block, theirs);
    if (which === "both") {
      if (Array.isArray(mine) || Array.isArray(theirs)) put(this.values, block, [...new Set([...((theirs ?? []) as string[]), ...((mine ?? []) as string[])])]);
      else put(this.values, block, [theirs, mine].filter((v) => !this.blank(block, v)).join(this.setup.oneLine?.includes(block) ? " " : "\n\n"));
    }
    this.keep(block);
    this.changed();
    return this.flush();
  }

  // ── sending it ───────────────────────────────────────────────────────────

  private next(): Request | null {
    const { activityId, enrolmentId, versionId } = this.setup;
    const fields = this.keys().filter((k) => !this.noteIds.has(k) && this.sendable(k));
    const parts = [...this.parts].filter((p) => !this.savedParts.has(p));
    const video = Object.fromEntries(Object.entries(this.video).filter(([id, at]) => at > (this.savedVideo[id] ?? 0)));
    const watched = Object.keys(video).length > 0;
    const practice = this.newPicks();
    const picked = Object.keys(practice).length > 0;
    if (fields.length || parts.length || this.part !== this.savedPart || picked || (this.leaving && watched)) {
      return {
        kind: "answers",
        input: {
          activityId,
          enrolmentId,
          versionId,
          baseRevision: this.revision,
          answers: Object.fromEntries(fields.map((k) => [k, this.values[k] ?? ""])),
          base: Object.fromEntries(fields.filter((k) => !this.blank(k, this.saved[k])).map((k) => [k, this.saved[k]!])),
          parts,
          ...(this.part || watched || picked ? { resume: { ...(this.part ? { part: this.part } : {}), ...(watched ? { video } : {}), ...(picked ? { practice } : {}) } } : {}),
        },
      };
    }
    const block = [...this.noteIds.keys()].find(this.sendable);
    if (!block) return null;
    const { id, revision } = this.noteIds.get(block)!;
    const body = (this.values[block] ?? "") as string;
    return { kind: "note", block, input: { id, activityId, enrolmentId, versionId, blockId: block, body, baseRevision: revision } };
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule() {
    if (this.gone || this.timer || this.stopped || !this.next()) return;
    const wait = Math.max(PAUSE_MS, this.sentAt + GAP_MS - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.round();
    }, wait);
  }

  private later(trouble: "retry" | "signed_out"): false {
    this.trouble = trouble;
    this.clearTimer();
    if (!this.gone) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.round();
      }, retryDelayMs(this.failures++));
    }
    this.changed();
    return false;
  }

  /** One request. False when it did not get through. */
  private async step(): Promise<boolean> {
    const request = this.inflight ?? this.next();
    if (!request) return true;
    this.inflight = request;
    this.sentAt = Date.now();
    this.changed();
    let result: SaveResult | NoteResult | SignedOut;
    try {
      result = request.kind === "answers" ? await this.send.answers(request.input) : await this.send.note(request.input);
    } catch {
      return this.over ? false : this.later("retry");
    }
    if (this.over) return false;
    if (!result.ok && result.error === "signed_out") return this.later("signed_out");
    // Another request wrote the same row first and nothing was said about ours: send it again.
    if (!result.ok && result.error === "revision_conflict" && request.kind === "answers" && !("conflicts" in result && result.conflicts)) return this.later("retry");
    this.inflight = null;
    this.failures = 0;
    this.trouble = null;
    if (request.kind === "answers") this.answered(request.input, result as SaveResult);
    else this.noted(request.block, request.input, result as NoteResult);
    for (const k of this.keys()) this.keep(k);
    this.changed();
    return result.ok || result.error === "revision_conflict";
  }

  private answered(input: SaveInput, r: SaveResult) {
    this.problems = [];
    if (!r.ok && r.error !== "revision_conflict") {
      this.trouble = r.error;
      this.problems = r.problems?.map((p) => p.block) ?? [];
      return;
    }
    const sent = Object.keys(input.answers as Answers);
    const server = r.answers!;
    for (const k of new Set([...Object.keys(server), ...this.keys()])) {
      if (this.noteIds.has(k)) continue;
      if (sent.includes(k)) put(this.saved, k, server[k]);
      // A field she is changing keeps what she saw, so the server tells of the other.
      else if (!this.dirty(k)) {
        put(this.saved, k, server[k]);
        put(this.values, k, server[k]);
      }
    }
    for (const k of (!r.ok && r.conflicts) || []) if (!this.same(k, this.values[k], server[k])) this.conflicts.set(k, server[k]);
    this.attempt = r.attempt!;
    this.revision = r.revision!;
    this.savedParts = new Set([...r.parts!, ...(input.parts as string[])]);
    for (const p of r.parts!) this.parts.add(p);
    const resume = input.resume as { part?: string; video?: Record<string, number>; practice?: Practice } | undefined;
    this.savedPart = resume?.part ?? this.savedPart;
    if (r.ok) Object.assign(this.savedVideo, resume?.video);
    if (r.ok && resume?.practice) this.savedPractice = picksOver(this.savedPractice, resume.practice);
  }

  private noted(block: string, input: NoteInput, r: NoteResult) {
    if (r.ok) {
      this.saved[block] = input.body;
      this.noteIds.get(block)!.revision = r.revision;
      return;
    }
    if (r.error !== "revision_conflict") {
      this.trouble = r.error as WorkbookError;
      return;
    }
    const theirs = r.note?.body ?? "";
    this.saved[block] = theirs;
    // Written first somewhere else, or deleted there: later writes go to that note, or to a new one.
    this.noteIds.set(block, r.note ? { id: r.note.id, revision: r.note.revision } : { id: newId(), revision: 0 });
    if (!this.same(block, this.values[block], theirs)) this.conflicts.set(block, theirs);
  }

  /** `all`: until nothing is left. Requests never overlap: each run waits for the one before. */
  private run(most: number): Promise<boolean> {
    const done = this.queue.then(async () => {
      for (let i = 0; i < most && !this.stopped; i++) {
        if (!this.inflight && !this.next()) break;
        if (!(await this.step())) return false;
      }
      this.schedule();
      return !this.stopped && !this.inflight && !this.conflicts.size && !this.keys().some((k) => this.dirty(k));
    });
    this.queue = done.catch(() => undefined);
    return done;
  }

  /** What a timer sends: the questions are one request, each private box that waits is one of its own. */
  private round(): Promise<boolean> {
    return this.run(1 + [...this.noteIds.keys()].filter(this.sendable).length);
  }

  /** Send everything now. True when the server has all of it. */
  flush(): Promise<boolean> {
    this.clearTimer();
    // shortcut: a bound, so that an answer the server keeps changing cannot loop for ever.
    return this.run(100);
  }

  /** "Save and leave": everything, and where she got to even when nothing else changed. */
  async savePlace(): Promise<boolean> {
    this.leaving = true;
    try {
      return await this.flush();
    } finally {
      this.leaving = false;
    }
  }

  /** Read the server's current answers, without writing any. */
  async sync(): Promise<void> {
    // A request already out may be answered from before what the caller wants to learn: that one first.
    await this.queue;
    const { activityId, enrolmentId, versionId } = this.setup;
    this.inflight ??= { kind: "answers", input: { activityId, enrolmentId, versionId, baseRevision: this.revision, answers: {}, base: {}, parts: [] } };
    await this.run(1);
  }

  // ── the device copy ──────────────────────────────────────────────────────

  private key(block: string) {
    const { userId, enrolmentId, activityId } = this.setup;
    return `gml-form-draft:${userId}:wb:${enrolmentId}:${activityId}:${block}`;
  }

  private keep(block: string) {
    if (this.wiped || this.over || this.setup.locked?.includes(block)) return;
    try {
      if (!this.dirty(block) && !this.conflicts.has(block)) device()?.removeItem(this.key(block));
      else {
        const copy: Kept = { v: this.values[block] ?? null, base: this.saved[block] ?? null, c: this.conflicts.has(block) };
        device()?.setItem(this.key(block), JSON.stringify(copy));
      }
    } catch {
      // Quota or a disabled store: the server is still being tried.
    }
  }

  private restore() {
    for (const block of [...this.setup.fields, ...this.noteIds.keys()]) {
      let copy: Kept | null = null;
      try {
        copy = JSON.parse(device()?.getItem(this.key(block)) ?? "null") as Kept | null;
      } catch {
        // Not ours to read.
      }
      if (!copy) continue;
      const mine = copy.v ?? undefined;
      const server = this.saved[block];
      if (this.same(block, server, mine)) this.forget(block);
      else if (this.setup.locked?.includes(block)) {
        if (!this.left.some((l) => l.block === block)) this.left.push({ block, value: mine ?? "" });
      } else {
        put(this.values, block, mine);
        if (copy.c || !this.same(block, copy.base ?? undefined, server)) this.conflicts.set(block, server);
      }
    }
  }

  /** Drop the device copy of one field. */
  forget(block: string): void {
    try {
      device()?.removeItem(this.key(block));
    } catch {
      // Nothing to remove from a store that refuses.
    }
    this.left = this.left.filter((l) => l.block !== block);
    this.changed();
  }

  /** In the browser: bring back the device copy and watch the connection. Returns what to run when the page is left. */
  start(): () => void {
    this.gone = false;
    this.restore();
    this.changed();
    this.schedule();
    const now = () => void this.flush();
    const win = typeof window === "undefined" ? null : window;
    const wipe = () => {
      this.wiped = true;
      // shortcut: a page still open after this was not signed out (the request failed); a sign-out that says so would need no time.
      setTimeout(() => (this.wiped = false), 30_000);
    };
    const elsewhere = (e: StorageEvent) => {
      if (e.key !== COPIES_CLEARED || !e.newValue) return;
      this.over = true;
      this.clearTimer();
      this.trouble = "signed_out_elsewhere";
      this.changed();
      // Whoever comes back to this tab sees what their own sign-in shows, not her text.
      const back = () => {
        if (win!.document.hidden) return;
        win!.removeEventListener("focus", back);
        win!.document.removeEventListener("visibilitychange", back);
        win!.location.reload();
      };
      win!.addEventListener("focus", back);
      win!.document.addEventListener("visibilitychange", back);
    };
    win?.addEventListener("online", now);
    win?.addEventListener("pagehide", now);
    win?.addEventListener(COPIES_CLEARED, wipe);
    win?.addEventListener("storage", elsewhere);
    return () => {
      win?.removeEventListener(COPIES_CLEARED, wipe);
      win?.removeEventListener("storage", elsewhere);
      win?.removeEventListener("online", now);
      win?.removeEventListener("pagehide", now);
      this.gone = true;
      this.clearTimer();
      void this.flush();
    };
  }
}
