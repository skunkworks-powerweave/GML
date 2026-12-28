// A quiz that counts, on the phone (spec 174, F16 R7; the phone's rules are in
// packages/shared/src/api-contracts/app/quizzes.ts). GML keeps the time, marks
// and decides. The phone keeps only what she picked, under the attempt, in her
// encrypted database: nothing about which answers are right, and nothing in the
// outbox. A quiz is sent while she is online, by the same request as often as
// it takes.

import type { QuizStartResponse, QuizSubmitRequest, QuizSubmitResponse } from "@gml/shared/api-contracts/app/quizzes";
import type { Api } from "./api";
import { online } from "./ascend";
import type { Moment } from "./offline";
import type { Fetched } from "./rtt";
import type { KeptQuiz, Store } from "./store";

export type Question = QuizStartResponse["questions"][number];
/** GML has ended the attempt: her picks for it go. */
export type Ended = "attempt_closed" | "time_expired" | "attempts_exhausted";
/** `time_up`: no time for questions, but what she chose may still be sent. */
export type Started = "ready" | Ended | "time_up" | "on_website" | Exclude<Fetched, "done">;
/** `unsure`: no answer, or not one that settles it. GML may have what was sent. */
export type Sent = { result: QuizSubmitResponse } | { refused: Ended } | { unsure: Exclude<Fetched, "done"> };

/** A wall clock that ran on by more than this beyond the other: the phone slept. GML allows the same 30 seconds over. */
const SLEPT_MS = 30_000;
/** Longer after a timed attempt than GML takes answers for. */
const LATE_SECONDS = 60;

/** Whether a pick still says something about this question: an edit may have taken it away. */
const fits = (question: Question | undefined, pick: number | number[]) => !!question && Array.isArray(pick) === !!question.multiple && [pick].flat().every((i) => i < question.options.length);

const ended = (error: string | undefined): error is Ended => error === "attempt_closed" || error === "time_expired" || error === "attempts_exhausted";

export class QuizRun {
  /** The attempt this screen asks the questions of. Never written down. */
  private asked: { attemptId: string; title: string; questions: Question[] } | null = null;
  /** Her picks, only while the phone has no room to write them down. */
  private loose: KeptQuiz | null = null;
  /** Her picks were for another attempt than the one Start has given: they are gone, and she is told. */
  lost = false;
  /** The phone's own clock has taken time away: the phone slept, or somebody set the clock. */
  private slept = false;
  private time: { left: number; wall: number; mono: number } | null = null;
  private sending: Promise<Sent> | null = null;
  private tried = false;

  constructor(
    private api: Pick<Api, "call">,
    private store: Store,
    readonly slug: string,
    private now: () => Moment,
    /** Of an RTT quiz: kept with her picks, so that the list of unsent work opens it where its rules are. */
    private subject?: string,
  ) {}

  /** Read each time: another screen may show the same quiz. */
  get kept(): KeptQuiz | null {
    return this.loose ?? this.store.quiz(this.slug);
  }
  /** Null until Start has answered, and when the attempt is over or another screen has a newer one. */
  get running() {
    return this.asked && this.asked.attemptId === this.kept?.attemptId ? this.asked : null;
  }

  /** Start, or go on with the attempt GML has open: the same request. */
  async start(): Promise<Started> {
    // GML may have her answers already: a new start could open a new attempt over them.
    const before = this.kept;
    if (before?.sent) return "later";
    const sent = this.now();
    const got = await online<QuizStartResponse>(this.api, `quizzes/${this.slug}/start?multiple=1`, "questions", {});
    if ("out" in got) {
      if (ended(got.error)) {
        if (before) this.forget(before.attemptId);
        return got.error;
      }
      return got.error === "time_up" || got.error === "on_website" ? got.error : got.out;
    }
    const b = got.body;
    const held = this.kept;
    const had = [held, before].find((k) => k?.attemptId === b.attemptId);
    this.lost = !had && Object.keys(held?.picks ?? {}).length > 0;
    const picks = Object.fromEntries(Object.entries(had?.picks ?? {}).filter(([id, pick]) => fits(b.questions.find((q) => q.id === id), pick)));
    const until = b.remainingSeconds === null ? undefined : sent.wall + (b.remainingSeconds + LATE_SECONDS) * 1000;
    this.time = b.remainingSeconds === null ? null : { left: b.remainingSeconds * 1000, wall: sent.wall, mono: sent.mono };
    this.asked = { attemptId: b.attemptId, title: b.title, questions: b.questions };
    this.tried = false;
    this.slept = false;
    this.keep({ attemptId: b.attemptId, title: b.title, picks, until, subject: this.subject });
    return "ready";
  }

  /**
   * Seconds left, or null without a limit. Counted from when Start was SENT, on the clock that cannot be set; the
   * phone's own clock is believed only where it has run far ahead of that one, which stands still while the phone sleeps.
   * shortcut: a sleep of under 30 seconds is not seen, so several of them show her more than GML counts. GML has the
   * last word; count them up if teachers are refused as late.
   */
  left(): number | null {
    if (!this.time || !this.running) return null;
    const at = this.now();
    const byMono = at.mono - this.time.mono;
    const byWall = at.wall - this.time.wall;
    const slept = byWall - byMono > SLEPT_MS;
    this.slept ||= slept;
    this.time = { left: this.time.left - (slept ? byWall : byMono), wall: at.wall, mono: at.mono };
    return Math.max(0, Math.ceil(this.time.left / 1000));
  }

  /** One right answer replaces her pick; several are switched on and off. Nothing changes once sent, or after the time. */
  choose(question: Question, index: number): void {
    const kept = this.kept;
    if (!kept || !this.running || kept.sent || this.left() === 0) return;
    const picks = { ...kept.picks };
    if (!question.multiple) picks[question.id] = index;
    else {
      const had = picks[question.id];
      const on = Array.isArray(had) ? had : [];
      const next = on.includes(index) ? on.filter((i) => i !== index) : [...on, index].sort((a, b) => a - b);
      if (next.length) picks[question.id] = next;
      else delete picks[question.id];
    }
    this.keep({ ...kept, picks });
  }

  /** The time is up and there is something of hers: it goes by itself (timeUp), once. A blank is never sent for her. */
  due = (connected: boolean): boolean => connected && !this.tried && !this.kept?.sent && this.left() === 0 && Object.keys(this.kept?.picks ?? {}).length > 0;

  /**
   * Where the phone's own clock had a part in it, GML is asked first: Start gives the same attempt with its true time.
   * null: there is time left after all, or GML could not say. Then nothing was sent.
   */
  async timeUp(): Promise<Sent | null> {
    this.tried = true;
    if (this.slept) {
      const out = await this.start();
      if (out !== "time_up") return out !== "ready" && ended(out) ? { refused: out } : null;
    }
    return this.send();
  }

  /** The same request again is safe: GML gives back the result it recorded. */
  send(): Promise<Sent> {
    this.sending ??= this.post().finally(() => (this.sending = null));
    return this.sending;
  }

  private async post(): Promise<Sent> {
    const kept = this.kept;
    if (!kept || (this.asked && !this.running)) return { refused: "attempt_closed" };
    this.tried = true;
    // Written before it leaves: after a lost answer, or with the app killed, the phone knows GML may have it.
    this.keep({ ...kept, sent: true });
    const body: QuizSubmitRequest = {
      attemptId: kept.attemptId,
      answers: Object.entries(kept.picks).map(([questionId, p]) => (Array.isArray(p) ? { questionId, selectedIndexes: p } : { questionId, selectedIndex: p })),
    };
    const got = await online<QuizSubmitResponse>(this.api, `quizzes/${this.slug}/submit`, "submissionId", body);
    if ("out" in got && !ended(got.error)) return { unsure: got.out };
    this.forget(kept.attemptId);
    return "out" in got ? { refused: got.error as Ended } : { result: got.body };
  }

  /** Her picks leave this phone. */
  discard(): void {
    if (this.kept) this.forget(this.kept.attemptId);
  }

  private forget(attemptId: string): void {
    this.store.dropQuiz(this.slug, attemptId);
    if (this.loose?.attemptId === attemptId) this.loose = null;
  }

  private keep(kept: KeptQuiz): void {
    this.store.keepQuiz(this.slug, kept);
    this.loose = this.store.full ? kept : null;
  }
}
