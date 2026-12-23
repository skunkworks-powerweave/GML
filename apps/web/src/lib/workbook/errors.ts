// What a workbook write can answer (CONTRACT.md), and how a database error is
// stripped before anything else sees it (plan E6).
//
// A Postgres error carries row text: a NOT NULL, CHECK or unique failure on
// workbook_notes, workbook_saved_copies or assignment_submissions puts the
// participant's words in `detail`, and some put a value in `message`. So a write
// never passes such an error on, logs it or keeps it as a cause.

export type WorkbookError =
  | "not_found"
  | "not_open"
  | "closed"
  | "enrolment_closed"
  | "no_consent"
  | "revision_conflict"
  | "already_submitted"
  | "not_a_draft"
  | "invalid_answers"
  | "version_unknown"
  | "too_large"
  | "forbidden"
  /** A newer version has no upload box for the files on her draft. */
  | "has_files";

export type Refused = { ok: false; error: WorkbookError };
export const refused = (error: WorkbookError): Refused => ({ ok: false, error });

/** Rules we know, and what each means to the person. Anything else is a fault. */
const KNOWN: Record<string, WorkbookError> = {
  // Another request wrote the same row first.
  assignment_submissions_attempt_uq: "revision_conflict",
  assignment_submissions_open_uq: "revision_conflict",
  workbook_notes_pkey: "revision_conflict",
  workbook_notes_current_uq: "revision_conflict",
  workbook_progress_enrolment_activity_uq: "revision_conflict",
  // The database's own rules (_post/021, 022, 030). The code checks the same facts under lock first.
  assignment_submission_rules: "closed",
  workbook_submission_rules: "closed",
  workbook_progress_rules: "closed",
  workbook_private_rules: "closed",
};

/** An unexpected failure of a write, with nothing of the row in it. */
export class WorkbookFault extends Error {
  constructor(
    readonly code: string,
    readonly constraint: string | null,
  ) {
    // i18n-ignore: an exception's message, read by developers in the logs, never shown
    super(`workbook write failed (${code}${constraint ? ` ${constraint}` : ""})`);
    this.name = "WorkbookFault";
  }
}

type Raw = { name?: unknown; code?: unknown; constraint?: unknown; message?: unknown; stack?: unknown; cause?: { code?: unknown; constraint?: unknown } };
const word = (v: unknown) => (typeof v === "string" ? v : null);

/**
 * Where an error happened: the "at" lines after the end of its message, so that no line of the message (which may
 * repeat what she wrote) passes for one. Nothing when the message is not in the stack.
 */
function framesOf({ message, stack }: Raw): string[] {
  if (typeof message !== "string" || typeof stack !== "string") return [];
  const found = stack.indexOf(message);
  return found < 0 || !message ? [] : stack.slice(found + message.length).split("\n").filter((line) => /^\s+at /.test(line));
}

/** Runs a write. An error leaves as a known code, or as a fault holding only its code, its constraint and its place. */
export async function safely<T>(write: () => Promise<T>): Promise<T | Refused> {
  try {
    return await write();
  } catch (err) {
    const e = (err ?? {}) as Raw;
    const constraint = word(e.constraint ?? e.cause?.constraint);
    if (constraint && Object.hasOwn(KNOWN, constraint)) return refused(KNOWN[constraint]!);
    const fault = new WorkbookFault(word(e.code ?? e.cause?.code) ?? word(e.name) ?? "unknown", constraint);
    fault.stack = [`${fault.name}: ${fault.message}`, ...framesOf(e)].join("\n");
    throw fault;
  }
}
