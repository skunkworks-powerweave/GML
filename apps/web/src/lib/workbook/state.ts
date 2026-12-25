// Where she stands, worked out from the rows and stored nowhere (plan E3). The
// workbook home and an activity's page use this one calculation. There is no
// combined percentage: each module says "x of y required done".

import "server-only";
import { inArray } from "drizzle-orm";
import { workbookActivityVersions } from "@gml/db/schema";
import { checkAnswers, partsProgress, readyToFinish, type Activity, type Answers, type Text } from "@gml/shared/workbook";
import { toIstDate } from "@/admin/dates";
import { isUuid } from "@/lib/ids";
import type { Db } from "../visibility";
import { accessList, activityHref, definitionsOf, isOpenStatus, modeOf, participantWork, type WorkRow } from "./access";
import { withLastPart, type Resume } from "./draft";
import { paperDone } from "./paper";

export type ActivityStateName =
  | "not_open"
  | "not_started"
  | "in_progress"
  | "ready"
  | "submitted"
  | "waiting"
  | "changes_requested"
  | "done"
  | "exempt"
  | "rejected"
  | "closed";

export type Facts = {
  policy: string;
  exempt: boolean;
  opened: boolean;
  /** The release is stopped, or her enrolment has ended. */
  closed: boolean;
  started: boolean;
  confirmed: boolean;
  /** The latest attempt's status. */
  attempt: string | null;
  /** A draft that would be accepted as it is. */
  ready: boolean;
  /** It was done before she was exempted, so it stays done. */
  doneFirst?: boolean;
  /** An administrator saw the finished work on paper. Never together with `exempt`. */
  paper?: boolean;
};

/** The E3 table, first match wins: what she has handed in outlasts a closing. */
export function stateOf(f: Facts): { state: ActivityStateName; done: boolean } {
  const is = (state: ActivityStateName, done = false) => ({ state, done });
  if (f.exempt && !f.doneFirst) return is("exempt");
  if (f.policy === "confirm" && f.confirmed) return is("done", true);
  if (f.policy === "submit" && (f.attempt === "submitted" || f.attempt === "approved")) return is("submitted", true);
  if (f.attempt === "approved") return is("done", true);
  if (f.attempt === "submitted") return is("waiting", f.paper);
  if (f.attempt === "rejected") return is("rejected", f.paper);
  // Done on paper. She may still do it digitally, and what was sent back still asks for her.
  if (f.paper) return is(f.attempt === "changes_requested" && !f.closed ? "changes_requested" : "done", true);
  if (f.closed) return is("closed");
  if (!f.opened) return is("not_open");
  if (f.attempt === "changes_requested") return is("changes_requested");
  if (f.ready) return is("ready");
  return is(f.started || f.attempt === "draft" ? "in_progress" : "not_started");
}

export type ReportState = "exempt" | "completed" | "pending_review" | "changes_requested" | "rejected" | "started" | "scheduled" | "not_started";

export type ReportFacts = {
  policy: string;
  exemptAt: Date | null;
  opened: boolean;
  /** Progress or any attempt, a draft too. */
  started: boolean;
  confirmedAt: Date | null;
  /** An administrator saw the finished work on paper; `exemptAt` is then null. */
  paperAt?: Date | null;
  /** The latest attempt that was handed in; a newer draft does not count here. */
  sent: { status: string; submittedAt: Date | null; decidedAt: Date | null } | null;
};

/**
 * The state a report gives one person and activity (plan E7), in its order. Unlike
 * `stateOf`, work sent back stays "changes requested" until something new is handed in.
 */
export function reportStateOf(f: ReportFacts): ReportState {
  const done = f.policy === "confirm" ? Boolean(f.confirmedAt) : f.policy === "submit" ? Boolean(f.sent) : f.sent?.status === "approved";
  const doneAt = f.policy === "confirm" ? f.confirmedAt : f.policy === "submit" ? f.sent?.submittedAt : f.sent?.decidedAt;
  if (f.exemptAt && !(done && doneAt && doneAt <= f.exemptAt)) return "exempt";
  if (done || f.paperAt) return "completed";
  if (f.policy === "approve" && f.sent) return f.sent.status === "submitted" ? "pending_review" : (f.sent.status as "changes_requested" | "rejected");
  if (f.started) return "started";
  return f.opened ? "not_started" : "scheduled";
}

function standing(r: WorkRow, def: Activity) {
  const latest = r.attempts.at(-1);
  const answers = (latest?.answers ?? {}) as Answers;
  const parts = (r.progress?.parts ?? []) as string[];
  const paperAt = paperDone(r.progress);
  const facts: Facts = {
    policy: r.release.donePolicy,
    exempt: Boolean(r.progress?.exemptAt) && !paperAt,
    paper: Boolean(paperAt),
    opened: r.opened,
    closed: Boolean(r.release.stoppedAt) || !isOpenStatus(r.enrolment.status),
    started: Boolean(r.progress?.startedAt),
    confirmed: Boolean(r.progress?.doneAt),
    attempt: latest?.status ?? null,
    ready: latest?.status === "draft" && checkAnswers(def, answers, "submit").ok,
  };
  // When it was done, if it is: the tap, the hand-in, or the approval.
  const exemptAt = r.progress?.exemptAt;
  const doneAt =
    facts.policy === "confirm" ? r.progress?.doneAt : facts.policy === "submit" ? latest?.submittedAt : latest?.status === "approved" ? latest.decidedAt : null;
  facts.doneFirst = Boolean(exemptAt && doneAt && doneAt <= exemptAt && stateOf({ ...facts, exempt: false }).done);
  // Set only while paper is the way it is done: once she does it digitally, that is what counts.
  const paperOn = paperAt && !stateOf({ ...facts, paper: false }).done ? paperAt : null;
  return {
    latest,
    answers,
    parts,
    doneAt: paperOn ?? doneAt,
    paperOn,
    exemptReason: paperAt ? null : (r.progress?.exemptReason ?? null),
    ...stateOf(facts),
  };
}

export type HomeActivity = {
  activityId: string;
  /** For its address, under its module's code. */
  code: string;
  /** Where her cohort's release puts it: before, in or after the session, or nowhere. */
  sessionPhase: string | null;
  /** What a write from a page showing this has to name. */
  versionId: string;
  title: Text;
  reviewed?: string[];
  state: ActivityStateName;
  done: boolean;
  required: boolean;
  donePolicy: string;
  minutes: number | null;
  dueOn: string | null;
  /** Only while it has not opened. */
  opensAt: Date | null;
  /** The day it was added to a cohort that was already under way. */
  addedOn: string | null;
  exemptReason: string | null;
  /** When the finished work was confirmed on paper, while that is the way it is done. */
  paperOn: Date | null;
  /** Parts finished of the parts shown to her, once started. */
  progress: { finished: number; total: number } | null;
};
export type Counts = { done: number; required: number; exempt: number };
export type HomeModule = { moduleId: string; code: string; title: Text; reviewed?: string[]; outcomes: Text[]; activities: HomeActivity[]; counts: Counts | null };
export type HomeEnrolment = {
  enrolmentId: string;
  cohortId: string;
  cohortLabel: string;
  status: string;
  /** False once withdrawn or "not completed": her own work only, outside the figures. */
  current: boolean;
  modules: HomeModule[];
  added: { date: string; count: number }[];
  next: string | null;
};

const ACTIONABLE: ActivityStateName[] = ["changes_requested", "ready", "in_progress", "not_started"];
/** Codes in reading order: 1.2 before 1.10. */
const byCode = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** The day each release joined a cohort whose workbook was already showing. */
function additions(rows: WorkRow[]) {
  const shown = rows
    .filter((r) => !r.release.stoppedAt || r.release.stoppedAt > r.release.opensAt)
    .map((r) => Math.max(r.release.createdAt.getTime(), r.release.opensAt.getTime()));
  const first = shown.length ? toIstDate(new Date(Math.min(...shown))) : null;
  return (r: WorkRow) => {
    const day = toIstDate(r.release.createdAt);
    return first && day > first ? day : null;
  };
}

/** Everything on her workbook home, each of her enrolments on its own, the open one first. */
export async function workbookHome(db: Db, userId: string): Promise<{ enrolments: HomeEnrolment[] }> {
  if (!isUuid(userId)) return { enrolments: [] };
  const rows = await participantWork(db, userId);
  const visible = rows.filter((r) => {
    // Not yet open: its title and date only.
    return modeOf(r) !== null || (isOpenStatus(r.enrolment.status) && !r.opened && !r.release.stoppedAt);
  });
  const definitions = await definitionsOf(db, visible.map((r) => r.versionId), { skipUnreadable: true });
  // One version that cannot be read leaves its activity out, not the whole home.
  const listed = visible.filter((r) => definitions.has(r.versionId));
  listed.sort(
    (a, b) =>
      Number(isOpenStatus(b.enrolment.status)) - Number(isOpenStatus(a.enrolment.status)) ||
      b.enrolment.enrolledOn.localeCompare(a.enrolment.enrolledOn) ||
      a.enrolment.id.localeCompare(b.enrolment.id) ||
      a.module.position - b.module.position ||
      byCode(a.module.code, b.module.code) ||
      a.release.position - b.release.position ||
      byCode(a.activity.code, b.activity.code),
  );

  const enrolments: HomeEnrolment[] = [];
  for (const enrolmentId of new Set(listed.map((r) => r.enrolment.id))) {
    const mine = listed.filter((r) => r.enrolment.id === enrolmentId);
    const { cohortId, cohortLabel, status } = mine[0]!.enrolment;
    const current = isOpenStatus(status) || status === "completed";
    const addedOn = additions(rows.filter((r) => r.enrolment.id === enrolmentId));
    const entries = mine.map((r) => {
      const def = definitions.get(r.versionId)!;
      const { state, done, answers, parts, paperOn, exemptReason } = standing(r, def);
      const progress = r.progress?.startedAt ? partsProgress(def, answers, parts) : null;
      const activity: HomeActivity = {
        activityId: r.activity.id,
        code: r.activity.code,
        sessionPhase: r.release.sessionPhase,
        versionId: r.versionId,
        title: def.title,
        reviewed: def.reviewed,
        state,
        done,
        required: r.release.required,
        donePolicy: r.release.donePolicy,
        minutes: r.activity.minutes,
        dueOn: r.release.dueOn,
        opensAt: state === "not_open" ? r.release.opensAt : null,
        addedOn: addedOn(r),
        exemptReason,
        paperOn,
        progress: progress && { finished: progress.finished, total: progress.total },
      };
      return { r, activity };
    });

    const modules: HomeModule[] = [];
    for (const moduleId of new Set(mine.map((r) => r.module.id))) {
      const inModule = entries.filter((e) => e.r.module.id === moduleId);
      const { code, content } = inModule[0]!.r.module;
      const { title, reviewed, outcomes = [] } = content as { title: Text; reviewed?: string[]; outcomes?: Text[] };
      // A stopped activity she never finished can no longer be asked of her, unless her work still waits for a decision.
      const asked = inModule.filter((e) => e.activity.required && e.activity.state !== "exempt" && (!e.r.release.stoppedAt || e.activity.done || e.activity.state === "waiting"));
      modules.push({
        moduleId,
        code,
        title,
        reviewed,
        outcomes,
        activities: inModule.map((e) => e.activity),
        counts: current
          ? {
              done: asked.filter((e) => e.activity.done).length,
              required: asked.length,
              exempt: inModule.filter((e) => e.activity.required && e.activity.state === "exempt").length,
            }
          : null,
      });
    }

    const added = entries.flatMap((e) => e.activity.addedOn ?? []);
    enrolments.push({
      enrolmentId,
      cohortId,
      cohortLabel,
      status,
      current,
      modules,
      added: [...new Set(added)].sort().map((date) => ({ date, count: added.filter((d) => d === date).length })),
      next: entries.find((e) => modeOf(e.r) === "work" && ACTIONABLE.includes(e.activity.state))?.activity.activityId ?? null,
    });
  }
  return { enrolments };
}

export type FinishedActivity = { activityId: string; enrolmentId: string; title: Text; reviewed?: string[]; versionNo: number; date: Date; href: string };

/** What she has finished, newest first, each with the version she did it on (My record). Titles only, never an answer. */
export async function finishedActivities(db: Db, userId: string): Promise<FinishedActivity[]> {
  if (!isUuid(userId)) return [];
  const rows = (await participantWork(db, userId)).filter((r) => modeOf(r) !== null);
  const definitions = await definitionsOf(db, rows.map((r) => r.versionId), { skipUnreadable: true });
  const done = rows.flatMap((r) => {
    const def = definitions.get(r.versionId);
    if (!def) return [];
    const s = standing(r, def);
    return s.done && s.doneAt ? [{ r, def, date: s.doneAt }] : [];
  });
  if (!done.length) return [];
  const versions = await db
    .select({ id: workbookActivityVersions.id, versionNo: workbookActivityVersions.versionNo })
    .from(workbookActivityVersions)
    .where(inArray(workbookActivityVersions.id, done.map((d) => d.r.versionId)));
  return done
    .map(({ r, def, date }) => ({
      activityId: r.activity.id,
      enrolmentId: r.enrolment.id,
      title: def.title,
      reviewed: def.reviewed,
      versionNo: versions.find((v) => v.id === r.versionId)!.versionNo,
      date,
      href: activityHref(r.module.code, r.activity.code, r.enrolment.id),
    }))
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** One activity for its page: the access, where she stands, and her own work on it. null: not found. Writes nothing. */
export async function activityState(db: Db, userId: string, activityId: string, opts: { enrolmentId?: string } = {}) {
  const [a] = await accessList(db, userId, activityId, opts);
  if (!a) return null;
  const def = a.version.definition;
  const { state, done, latest, answers, parts, paperOn, exemptReason } = standing(a.work, def);
  return {
    enrolment: a.enrolment,
    release: a.release,
    activity: a.activity,
    version: a.version,
    mode: a.mode,
    state,
    done,
    /** The latest attempt's, 0 when there is none; the revision is counted within it. */
    attempt: latest?.attempt ?? 0,
    /** The draft's; 0 when there is none. Send it back with the next save. */
    revision: latest?.status === "draft" ? latest.revision : 0,
    answers,
    parts,
    resume: (a.work.progress?.resume ?? {}) as Resume,
    progress: partsProgress(def, answers, parts),
    canFinish: a.mode === "work" && a.release.donePolicy === "confirm" && (!done || Boolean(paperOn)) && readyToFinish(def, {}, withLastPart(def, parts)),
    paperOn,
    submittedAt: latest?.submittedAt ?? null,
    feedback: [...a.work.attempts].reverse().find((x) => x.feedback)?.feedback ?? null,
    exemptReason,
  };
}
