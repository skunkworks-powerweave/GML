// Committed fixtures for the ASCEND workbook (spec 174), on top of the MEL world:
// a module of the ASCEND programme, its activities, versions, media, a cohort's
// release (with its task), and what a participant leaves behind.
//
// Straight SQL, each row as the application would write it: the libraries that
// make the real ones have tests of their own. All text is INVENTED; no workbook,
// poster or article text may appear here (the repository is public).
//
// Cleanup is melWorld's: `finish` runs with the triggers off, because a
// published version, a submitted attempt and withdrawn rights refuse a delete.

import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { ASCEND, melWorld, type Person } from "./_mel-world.js";

export { ASCEND };
export type { Person };
export type DonePolicy = "confirm" | "submit" | "approve";
export type Workbook = { activity: string; version: string; release: string; assignment: string | null; cohort: string; policy: DonePolicy };

const DAY = 86_400_000;
export const daysFromNow = (n: number) => new Date(Date.now() + n * DAY).toISOString();

/** An invented definition (schema 1): two parts, one block of each answered type, a private note, and a video for `media`. */
export function definition(media: string[] = [], title = "Invented activity") {
  return {
    schema: 1,
    title: { en: title },
    purpose: { en: "Invented purpose for a test." },
    parts: [
      {
        id: "start",
        title: { en: "Start" },
        blocks: [
          { id: "intro", type: "text", body: { en: "Invented introduction." } },
          ...media.map((mediaId, i) => ({ id: `video-${i + 1}`, type: "video", mediaId, title: { en: `Invented video ${i + 1}` } })),
          { id: "seen", type: "acknowledge", label: { en: "I have read this" }, required: true },
        ],
      },
      {
        id: "think",
        title: { en: "Think" },
        blocks: [
          { id: "pick", type: "choice", label: { en: "Pick one" }, multiple: false, required: true, options: [{ id: "yes", label: { en: "Yes" } }, { id: "no", label: { en: "No" } }] },
          { id: "why", type: "longText", label: { en: "Say why" }, required: true },
          { id: "own-note", type: "note", label: { en: "For yourself" } },
        ],
      },
    ],
  };
}

/**
 * Data from before the database refused a change (decision D2; _post/033, ascend_login_fixed): written with the
 * triggers off, on this connection only.
 */
export async function beforeTheRule(c: Client, sql: string, params: unknown[] = []) {
  await c.query("SET session_replication_role = replica");
  try {
    await c.query(sql, params);
  } finally {
    await c.query("SET session_replication_role = origin");
  }
}

/** Answers that fit `definition`. */
export const answersOf = (why = "Invented answer", pick = "yes") => ({ pick: [pick], why });

export async function workbookWorld(c: Client, label: string) {
  const m = await melWorld(c, label);
  const { f, t } = m;
  const module = randomUUID();

  // Last registered runs first: what people wrote, then the releases and their tasks, then the content.
  const activities = `(SELECT id FROM workbook_activities WHERE module_id = $1)`;
  const attempts = `(SELECT s.id FROM assignment_submissions s JOIN workbook_releases r ON r.assignment_id = s.assignment_id WHERE r.activity_id IN ${activities})`;
  for (const sql of [
    `DELETE FROM workbook_modules WHERE id = $1`,
    `DELETE FROM workbook_activities WHERE module_id = $1`,
    `DELETE FROM workbook_activity_versions WHERE activity_id IN ${activities}`,
    `DELETE FROM workbook_version_media WHERE version_id IN (SELECT id FROM workbook_activity_versions WHERE activity_id IN ${activities})`,
    `WITH gone AS (DELETE FROM workbook_releases WHERE activity_id IN ${activities} RETURNING assignment_id) DELETE FROM assignments WHERE id IN (SELECT assignment_id FROM gone)`,
    `DELETE FROM workbook_saved_copies WHERE activity_id IN ${activities}`,
    `DELETE FROM workbook_notes WHERE activity_id IN ${activities}`,
    `DELETE FROM workbook_progress WHERE activity_id IN ${activities}`,
    `DELETE FROM assignment_submissions WHERE id IN ${attempts}`,
    `DELETE FROM workbook_reviews WHERE activity_id IN ${activities}`,
    `DELETE FROM assignment_submission_files WHERE submission_id IN ${attempts}`,
    `DELETE FROM approvals WHERE item_type = 'assignment_submission' AND item_id IN ${attempts}`,
    `DELETE FROM notifications WHERE entity_id IN (SELECT a.id::text FROM approvals a WHERE a.item_type = 'assignment_submission' AND a.item_id IN ${attempts})`,
  ]) {
    f.defer(sql, [module]);
  }

  const insert = async (table: string, values: Record<string, unknown>): Promise<string> => {
    const keys = Object.keys(values);
    const { rows } = await c.query(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`, Object.values(values));
    return rows[0].id as string;
  };
  await insert("workbook_modules", { id: module, programme_id: ASCEND, code: `M${t.slice(-8)}`, position: 1, content: { title: { en: `Invented module ${t}` }, outcomes: [] } });
  /** Publishes, releases and exempts. */
  const admin = await f.user("programme_admin", "wbadmin");

  let n = 0;
  const activity = (policy: DonePolicy = "submit", values: Record<string, unknown> = {}) =>
    insert("workbook_activities", { programme_id: ASCEND, module_id: module, code: `A${++n}`, position: n, done_policy: policy, ...values });

  /** A rights record; approved text unless `values` say otherwise. */
  const media = (values: Record<string, unknown> = {}) => f.row("learning_media", { kind: "text", title: `Invented text ${t}`, rights_status: "approved", ...values });

  /** The next version of `activityId`: a draft, its media list, and (unless `publish` is false) published. */
  const version = async (activityId: string, opts: { media?: string[]; definition?: unknown; publish?: boolean } = {}) => {
    const body = JSON.stringify(opts.definition ?? definition(opts.media));
    const { rows } = await c.query(
      `INSERT INTO workbook_activity_versions (activity_id, version_no, definition)
       SELECT $1, coalesce(max(version_no), 0) + 1, $2::jsonb FROM workbook_activity_versions WHERE activity_id = $1 RETURNING id`,
      [activityId, body],
    );
    const id = rows[0].id as string;
    for (const mediaId of opts.media ?? []) await c.query(`INSERT INTO workbook_version_media (version_id, media_id) VALUES ($1, $2)`, [id, mediaId]);
    if (opts.publish !== false) await publish(id, body);
    return id;
  };
  const publish = (versionId: string, body = versionId) =>
    c.query(`UPDATE workbook_activity_versions SET published_at = now(), published_by_user_id = $2, content_sha256 = $3 WHERE id = $1`, [versionId, admin, createHash("sha256").update(body).digest("hex")]);

  /** Release `versionId` to a cohort: the task (submit and approve) and the release, in one transaction. Open since yesterday. */
  const release = async (activityId: string, versionId: string, policy: DonePolicy, opts: { cohort?: string; opensAt?: string; dueOn?: string | null; stopped?: boolean; required?: boolean } = {}) => {
    const cohort = opts.cohort ?? m.cohort;
    const dueOn = opts.dueOn ?? null;
    await c.query("BEGIN");
    try {
      const assignment =
        policy === "confirm"
          ? null
          : await insert("assignments", { programme_id: ASCEND, cohort_id: cohort, title: `Invented workbook task ${t}`, requires_review: policy === "approve", due_on: dueOn, active: !opts.stopped });
      const id = await insert("workbook_releases", {
        programme_id: ASCEND, activity_id: activityId, cohort_id: cohort, version_id: versionId, done_policy: policy, assignment_id: assignment,
        opens_at: opts.opensAt ?? daysFromNow(-1), due_on: dueOn, stopped_at: opts.stopped ? daysFromNow(0) : null, required: opts.required ?? true,
      });
      await c.query("COMMIT");
      return { release: id, assignment };
    } catch (err) {
      await c.query("ROLLBACK");
      throw err;
    }
  };

  /** An activity with one published version, released to a cohort. */
  const workbook = async (policy: DonePolicy = "submit", opts: Parameters<typeof release>[3] & { media?: string[] } = {}): Promise<Workbook> => {
    const activityId = await activity(policy);
    const versionId = await version(activityId, { media: opts.media });
    return { activity: activityId, version: versionId, cohort: opts.cohort ?? m.cohort, policy, ...(await release(activityId, versionId, policy, opts)) };
  };

  /** Close a release and its task together, the task first (the lock order of _post/030). `on`: another connection, inside its own transaction. */
  const stop = async (w: Workbook, on?: Client) => {
    const q = on ?? c;
    if (!on) await q.query("BEGIN");
    if (w.assignment) await q.query(`UPDATE assignments SET active = false WHERE id = $1`, [w.assignment]);
    await q.query(`UPDATE workbook_releases SET stopped_at = now() WHERE id = $1`, [w.release]);
    if (!on) await q.query("COMMIT");
  };

  /** `p` starts the activity: her progress row. */
  const start = (p: Person, w: Workbook, values: Record<string, unknown> = {}) =>
    insert("workbook_progress", { programme_id: ASCEND, enrolment_id: p.enrolment, activity_id: w.activity, version_id: w.version, started_at: daysFromNow(0), ...values });

  /** Her attempt at the activity's task, as a draft. */
  const draft = (p: Person, w: Workbook, answers: unknown = answersOf(), values: Record<string, unknown> = {}) =>
    insert("assignment_submissions", { assignment_id: w.assignment, programme_id: ASCEND, enrolment_id: p.enrolment, activity_version_id: w.version, answers: JSON.stringify(answers), ...values });

  /** One saved change of a draft. */
  const saveDraft = (submission: string, answers: unknown, on: Client = c) =>
    on.query(`UPDATE assignment_submissions SET answers = $2, revision = revision + 1, updated_at = now() WHERE id = $1`, [submission, JSON.stringify(answers)]);

  /** Submit a draft as the application does: the key and the state in one statement. (With review on, the approvals queue is not involved.) */
  const submit = (p: Person, submission: string, on: Client = c, key: string = randomUUID()) =>
    on.query(`UPDATE assignment_submissions SET status = 'submitted', submitted_at = now(), submitted_by_user_id = $2, submit_key = $3 WHERE id = $1`, [submission, p.user, key]);

  const own = (p: Person, w: Workbook) => ({ id: randomUUID(), user_id: p.user, programme_id: ASCEND, enrolment_id: p.enrolment, activity_id: w.activity, version_id: w.version });
  /** Her private note on a question. */
  const note = (p: Person, w: Workbook, body = "Invented private note", values: Record<string, unknown> = {}) => insert("workbook_notes", { ...own(p, w), block_id: "own-note", body, ...values });
  /** Her private saved copy of answers that lost a conflict. */
  const savedCopy = (p: Person, w: Workbook, payload: unknown = { why: "Invented older answer" }, values: Record<string, unknown> = {}) =>
    insert("workbook_saved_copies", { ...own(p, w), kind: "answers", reason: "draft_conflict", payload: JSON.stringify(payload), ...values });

  const setStatus = (p: Person, status: string, on: Client = c) =>
    on.query(`UPDATE programme_enrolments SET status = $2::text, ended_on = CASE WHEN $2::text IN ('active', 'paused') THEN NULL ELSE current_date END WHERE id = $1`, [p.enrolment, status]);

  return { ...m, module, admin, insert, activity, media, version, publish, release, workbook, stop, start, draft, saveDraft, submit, note, savedCopy, setStatus };
}
