// What is wrong with a quiz before it can be approved, and what was edited since
// its last approved version (spec 174, D9). Pure, and safe in the browser: the
// question form says the same things as the approval screen.

type Asked = {
  id?: string | null;
  prompt: string;
  options: string[];
  correctIndex: number;
  correctIndexes?: number[] | null;
  marks?: number;
  explanation?: string | null;
};

export type ProblemCode =
  | "no_questions"
  | "few_options"
  | "empty_prompt"
  | "empty_option"
  | "equal_options"
  | "no_answer"
  | "too_large"
  | "practice_limited"
  | "practice_rtt"
  | "not_tracking"
  | "needs_approval";
/** `question` counts from 1. */
export type Problem = { code: ProblemCode; question?: number };

type Checked = {
  practice: boolean;
  maxAttempts: number | null;
  timeLimitSeconds: number | null;
  rttSubjectId: string | null;
  programmeId: string | null;
  /** The programme's workflow. */
  workflow: string | null;
  approved: boolean;
};

/** The size of `v` as PostgreSQL writes jsonb, which quiz_versions limits to 1 MB. */
function storedBytes(v: unknown): number {
  const text = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
  if (!v || typeof v !== "object") return text(v ?? null);
  const items = Array.isArray(v) ? v.map(storedBytes) : Object.entries(v).map(([k, x]) => text(k) + 2 + storedBytes(x));
  return items.reduce((a, b) => a + b, 2 + 2 * Math.max(0, items.length - 1));
}

export function quizProblems(quiz: Checked, questions: Asked[]): Problem[] {
  const found: Problem[] = [];
  if (questions.length === 0) found.push({ code: "no_questions" });
  questions.forEach((q, i) => {
    const question = i + 1;
    const add = (code: ProblemCode) => found.push({ code, question });
    const options = q.options.map((o) => o.trim());
    if (!q.prompt.trim()) add("empty_prompt");
    if (options.length < 2) add("few_options");
    if (options.some((o) => !o)) add("empty_option");
    else if (new Set(options).size < options.length) add("equal_options");
    const right = q.correctIndexes ?? [q.correctIndex];
    if (right.length < (q.correctIndexes ? 2 : 1) || right.some((r) => r < 0 || r >= options.length)) add("no_answer");
  });
  if (storedBytes(questions) > 1_048_576) found.push({ code: "too_large" });
  if (quiz.practice && (quiz.maxAttempts != null || quiz.timeLimitSeconds != null)) found.push({ code: "practice_limited" });
  if (quiz.practice && quiz.rttSubjectId) found.push({ code: "practice_rtt" });
  if (quiz.programmeId && quiz.workflow !== "tracking") found.push({ code: "not_tracking" });
  else if (quiz.programmeId && !quiz.approved) found.push({ code: "needs_approval" });
  return found;
}

/** Those that stop an approval: an approval is what `needs_approval` asks for. */
export const blocking = (problems: Problem[]) => problems.filter((p) => p.code !== "needs_approval");

/** Question numbers are those of the quiz as it stands. */
export type Changes = { added: number[]; removed: number; changed: number[]; moved: boolean; passMark: boolean };

export function changesSince(version: { questions: Asked[]; passThreshold: number }, passThreshold: number, questions: Asked[]): Changes {
  const said = (q: Asked) => JSON.stringify([q.prompt, q.options, q.correctIndex, q.correctIndexes ?? null, q.marks ?? 1, q.explanation || null]);
  const before = new Map(version.questions.map((q) => [q.id, said(q)]));
  const kept = questions.filter((q) => before.has(q.id));
  const still = new Set(kept.map((q) => q.id));
  return {
    added: questions.flatMap((q, i) => (before.has(q.id) ? [] : [i + 1])),
    removed: version.questions.length - kept.length,
    changed: questions.flatMap((q, i) => (before.has(q.id) && before.get(q.id) !== said(q) ? [i + 1] : [])),
    moved: version.questions.filter((q) => still.has(q.id)).some((q, i) => q.id !== kept[i]!.id),
    passMark: passThreshold !== version.passThreshold,
  };
}

export const isChanged = (c: Changes) => c.added.length + c.removed + c.changed.length > 0 || c.moved || c.passMark;
