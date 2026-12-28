// The ASCEND journey a participant sees on /programmes: where she is between
// enrolment and completion, derived only from records that already exist (her
// MEL tasks, her phases, her enrolment's status). Pure; nothing here reads or
// writes, so the page and the test share the one definition.
//
// Steps, in order: enrolled, consent, baseline, sessions and phases, endline,
// completion. A step is DONE when its own record says so, never when a later one
// does. The first step still to do is the ACTIVE one, shown only while the
// enrolment is open. Questionnaire steps carry the task's own state as their
// hint and never a score or a percentage (MEL: no score text anywhere).
//
// Test: tests/behaviour/programme-journey.test.ts.

import type { StepState } from "@/components/ui/Stepper";

export type JourneyKey = "enrolled" | "consent" | "baseline" | "sessions" | "endline" | "completion";
export type JourneyHint = { task: string } | { phases: { done: number; total: number } } | { status: string };
export type JourneyStep = { key: JourneyKey; state: StepState; hint?: JourneyHint };

export type JourneyInput = {
  enrolmentStatus: "active" | "paused" | "completed" | "not_completed" | "withdrawn";
  /** Her MEL tasks, as participantTasks returns them. */
  tasks: ReadonlyArray<{ key: string; state: string }>;
  /** The status of each of her phases in this enrolment. */
  phaseStatuses: readonly string[];
};

export function ascendJourney(input: JourneyInput): JourneyStep[] {
  const ended = input.enrolmentStatus === "completed" || input.enrolmentStatus === "not_completed" || input.enrolmentStatus === "withdrawn";
  const task = (key: string) => input.tasks.find((t) => t.key === key);

  const consent = task("consent");
  const survey = (key: "baseline" | "endline"): JourneyStep => {
    const t = task(key);
    if (t?.state === "submitted") return { key, state: "done", hint: { task: "submitted" } };
    if (!t) return { key, state: ended ? "skipped" : "todo" };
    return { key, state: ended ? "skipped" : "todo", hint: { task: t.state } };
  };

  const closed = input.phaseStatuses.filter((s) => s === "completed" || s === "exempt").length;
  const phases = { done: closed, total: input.phaseStatuses.length };
  const sessionsDone = input.enrolmentStatus === "completed" || (phases.total > 0 && closed === phases.total);

  const steps: JourneyStep[] = [
    { key: "enrolled", state: "done" },
    consent?.state === "verified"
      ? { key: "consent", state: "done", hint: { task: "verified" } }
      : { key: "consent", state: ended ? "skipped" : "todo", ...(consent ? { hint: { task: consent.state } } : {}) },
    survey("baseline"),
    { key: "sessions", state: sessionsDone ? "done" : ended ? "skipped" : "todo", ...(phases.total > 0 ? { hint: { phases } } : {}) },
    survey("endline"),
    input.enrolmentStatus === "completed"
      ? { key: "completion", state: "done" }
      : { key: "completion", state: ended ? "skipped" : "todo", ...(ended ? { hint: { status: input.enrolmentStatus } } : {}) },
  ];

  if (!ended) {
    const first = steps.find((s) => s.state === "todo");
    if (first) first.state = "active";
  }
  return steps;
}
