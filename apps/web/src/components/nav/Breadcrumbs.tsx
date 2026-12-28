"use client";

// The breadcrumb trail in the topbar.
//
// ── WHY IT WAS ALWAYS AN EM-DASH ─────────────────────────────────────────────
//
// Topbar has accepted a `breadcrumbs: string[]` prop since it was written, and
// renders `—` when the array is empty. It was empty on every page of the
// application, because the only thing that renders a Topbar is DesktopShell,
// the only thing that renders DesktopShell is the authenticated layout, and the
// layout never passed the prop. So a whole trail component, styled down to the
// separator colour and the weight of the final crumb, had never once drawn a
// crumb. The em-dash was not a placeholder for missing data; it WAS the feature.
//
// ── WHY THIS IS A CLIENT COMPONENT ───────────────────────────────────────────
//
// The obvious fix -- have each page pass its own crumbs -- cannot work through
// a layout: a layout renders around its children and cannot read anything from
// them, and it never receives the pathname either. Threading the trail down
// from every page would mean touching ~40 pages and would rot the first time
// someone adds one. `usePathname()` derives it from the URL instead, so a new
// route gets a trail without anyone remembering to wire one.
//
// An explicit `breadcrumbs` prop still wins where it is passed, so a page that
// wants to name the thing being looked at ("Tsering Dolma" rather than
// "Teacher") can still do so.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

/**
 * Segment → `crumb.*` key, for every static segment of a page under
 * app/(authenticated) (tests/behaviour/ui-chrome-i18n.test.ts walks the tree).
 * The labels live in the bundles: this was an English SEGMENT_LABEL map, so
 * the trail stayed English in Hindi and Bhoti beside a translated sidebar. A
 * segment not listed -- a [slug] or [entity] value, which is content -- is
 * title-cased as before.
 */
const CRUMB_KEY: Record<string, string> = {
  dashboard: "dashboard",
  observation: "observation",
  mentorship: "mentorship",
  rtt: "rtt",
  videos: "videos",
  forms: "forms",
  quizzes: "quizzes",
  approve: "approve",
  report: "report",
  results: "results",
  assessments: "assessments",
  scorm: "scorm",
  inbox: "inbox",
  menu: "menu",
  uploads: "uploads",
  settings: "settings",
  repo: "repo",
  admin: "admin",

  // admin/*
  audit: "audit",
  data: "data",
  gates: "gates",
  users: "users",
  "system-settings": "systemSettings",
  "transcode-jobs": "transcodeJobs",
  "whatsapp-log": "whatsappLog",
  // The one table whose name is not its address: it holds the days of ASCEND too.
  "rtt-sessions": "trainingSessions",

  // repo/* and rtt/*
  class: "class",
  mentor: "mentor",
  mentors: "mentors",
  outline: "outline",
  outlines: "outlines",
  resource: "resource",
  resources: "resources",
  school: "school",
  schools: "schools",
  session: "session",
  sessions: "sessions",
  students: "students",
  subject: "subject",
  lesson: "lesson",
  reading: "reading",
  subjects: "subjects",
  teacher: "teacher",
  teachers: "teachers",
  postings: "postings",
  certifications: "certifications",
  revoke: "revoke",
  "programme-staff": "programmeStaff",
  online: "online",
  synchronous: "synchronous",
  asynchronous: "asynchronous",
  progress: "progress",
  "teach-back": "teachBack",

  // teaching records: a teacher's own records, the approvals queue, RTT
  // attendance and the grade scales and rubrics
  approvals: "approvals",
  attendance: "attendance",
  // the staff workspace (spec 172)
  training: "training",
  material: "material",
  consent: "consent",
  retention: "retention",
  // ASCEND monitoring, evaluation and learning (MEL): the dashboard, the participant's questionnaire
  mel: "mel",
  survey: "survey",
  baseline: "baseline",
  endline: "endline",
  onboarding: "onboarding",
  cohorts: "cohorts",
  participants: "participants",
  reports: "reports",
  // the administrator's curriculum tree and its module completion report
  curriculum: "curriculum",
  attention: "attention",
  record: "record",
  completion: "completion",
  submissions: "submissions",
  programmes: "programmes",
  // a participant's own view (spec 172, AS-08)
  profile: "profile",
  // a participant's own tasks and attempts (spec 172, AS-11)
  assignments: "assignments",
  // her ASCEND workbook (spec 174)
  workbook: "workbook",
  media: "media",
  "cohort-workbook": "cohortWorkbook",
  // a trainer's review list
  review: "review",
  module: "module",
  learn: "learn",
  notes: "notes",
  observe: "observe",
  teaching: "teaching",
  classes: "classes",
  plans: "plans",
  marks: "marks",
  grading: "grading",
  rubrics: "rubrics",
  scales: "scales",

  // the rest: forms, observation, quizzes, mentorship and repo sub-pages
  new: "new",
  history: "history",
  result: "result",
  thanks: "thanks",
  responses: "responses",
  learners: "learners",
  view: "view",
};

/**
 * Every page under app/(authenticated), dynamic segments as [param]: a crumb
 * links only when its path matches one. tests/behaviour/breadcrumbs.test.ts
 * compares this list with the directory tree, so a route added without it
 * fails there rather than rendering a crumb that 404s or hides a real page.
 *
 * It replaces a guess from the shape of the NEXT segment ("a uuid follows, so
 * this is not a page"), which was wrong both ways: /admin/data, /quizzes and
 * /rtt/online were linked and have no page, while /videos, /observation,
 * /mentorship, /admin/forms, /admin/quizzes and the /repo/class/<id> and
 * /repo/resource/<id> "Details" crumbs are pages and were plain text.
 */
export const ROUTABLE: readonly string[] = [
  "/admin",
  "/admin/audit",
  // A certification's revoke form (spec 172, RT-15); /admin/certifications itself is not a page.
  "/admin/certifications/[id]/revoke",
  "/admin/programme-staff/[id]/revoke",
  // The curriculum tree and its module completion report.
  "/admin/curriculum",
  "/admin/curriculum/completion",
  "/admin/data/[entity]",
  "/admin/forms",
  "/admin/forms/[id]",
  "/admin/gates",
  // Grade scales and rubrics (teaching-records design).
  "/admin/grading",
  "/admin/grading/rubrics/[id]",
  "/admin/grading/scales/[id]",
  "/admin/quizzes",
  "/admin/quizzes/[id]",
  // Approval, question report and results by person (spec 174, D9).
  "/admin/quizzes/[id]/approve",
  "/admin/quizzes/[id]/report",
  "/admin/quizzes/[id]/results",
  "/admin/scorm",
  "/admin/scorm/[id]",
  "/admin/system-settings",
  // A teacher's posting history (spec 172, RT-04); /admin/teachers itself is not a page.
  "/admin/teachers/[id]/postings",
  "/admin/transcode-jobs",
  "/admin/users",
  "/admin/whatsapp-log",
  // The approvals queue and one request (teaching-records design).
  "/approvals",
  "/approvals/[id]",
  // Admins marking teachers' RTT attendance (teaching-records design).
  "/attendance",
  "/attendance/[rttSessionId]",
  // The staff workspace and a training observer's form (spec 172, RT-18/RT-20).
  "/training",
  "/training/observe/[sessionId]",
  // A trainer's read-only view of her RTT session's material (spec 172, RT-21).
  "/training/material/[sessionId]",
  "/admin/programmes",
  "/admin/programmes/consent",
  // When each original consent form is due for deletion (spec 172, AP-G).
  "/admin/programmes/consent/retention",
  // One digital consent, read by an administrator (MEL).
  "/admin/programmes/consent/[id]",
  // ASCEND monitoring, evaluation and learning dashboard (MEL).
  "/admin/programmes/mel",
  "/admin/programmes/mel/quizzes",
  // Participants onboarded from a CSV (spec 172, AP-I).
  "/admin/programmes/onboarding",
  "/admin/programmes/cohorts/[id]",
  "/admin/programmes/participants/[id]",
  "/admin/programmes/reports",
  "/admin/programmes/submissions/[id]",
  // The ASCEND workbook for its administrators (spec 174).
  "/admin/programmes/workbook",
  "/admin/programmes/workbook/[activityId]",
  "/admin/programmes/workbook/media",
  "/admin/programmes/workbook/module/[moduleId]",
  "/admin/programmes/workbook/progress",
  // An ASCEND participant's own progress and profile (spec 172, AS-08).
  "/programmes",
  "/programmes/profile",
  // Her digital consent form and her baseline / endline questionnaire (MEL).
  "/programmes/consent",
  "/programmes/survey/[kind]",
  // Her programme's quizzes (spec 174, D9).
  "/programmes/assessments",
  "/programmes/assessments/[slug]",
  "/programmes/assessments/[slug]/history",
  "/programmes/assessments/[slug]/result/[submissionId]",
  // Her tasks and one attempt at a task (spec 172, AS-11).
  "/programmes/assignments",
  "/programmes/assignments/[submissionId]",
  // Her workbook activities and private notes (spec 174).
  // The activities a trainer may read; answers "not found" unless the switch is on (spec 174, approval C).
  "/programmes/cohort-workbook",
  "/programmes/learn",
  "/programmes/learn/[module]",
  "/programmes/learn/[module]/[activity]",
  "/programmes/notes",
  // A trainer's review of her cohort's work and one person's task (cycle 1).
  "/programmes/review",
  "/programmes/review/[enrolment]/[activity]",
  "/dashboard",
  "/forms",
  "/forms/[slug]",
  "/forms/[slug]/thanks",
  "/inbox",
  "/menu",
  "/mentorship",
  // A mentor's mentees needing attention (learning activity, her own mentees only).
  "/mentorship/attention",
  // My record: the signed-in person's own learning, mentoring and observation.
  "/record",
  "/mentorship/[pairingId]",
  "/mentorship/[pairingId]/responses",
  "/observation",
  "/observation/[cycleId]",
  "/observation/new",
  // Student progress, for programme and super admins.
  "/progress/students",
  "/progress/students/[classId]",
  "/quizzes/[slug]",
  "/quizzes/[slug]/history",
  "/quizzes/[slug]/result/[submissionId]",
  "/repo",
  "/repo/class/[id]",
  "/repo/class/[id]/learners",
  "/repo/mentor/[id]",
  "/repo/mentors",
  "/repo/outline/[id]",
  "/repo/outlines",
  "/repo/resource/[id]",
  "/repo/resource/[id]/view",
  "/repo/resources",
  "/repo/school/[id]",
  "/repo/schools",
  "/repo/session/[id]",
  "/repo/sessions",
  "/repo/students",
  "/repo/subject/[id]",
  "/repo/subjects",
  "/repo/teacher/[id]",
  "/repo/teachers",
  "/rtt",
  "/rtt/online/asynchronous",
  "/rtt/online/synchronous",
  "/rtt/progress",
  "/rtt/subject/[id]",
  "/rtt/subject/[id]/lesson/[lessonId]",
  "/rtt/subject/[id]/reading/[readingId]",
  "/rtt/teach-back",
  "/scorm/[id]",
  "/settings",
  // A teacher's own records (teaching-records design).
  "/teaching",
  "/teaching/classes",
  "/teaching/marks",
  "/teaching/marks/[id]",
  "/teaching/plans",
  "/teaching/plans/[id]",
  "/teaching/progress",
  "/teaching/sessions",
  "/teaching/sessions/[id]",
  "/teaching/students",
  "/uploads",
  "/videos",
  "/videos/[id]",
];

const ROUTE_PATTERNS = ROUTABLE.map((r) => new RegExp(`^${r.replace(/\[[^\]]+\]/g, "[^/]+")}$`));

function isPage(path: string): boolean {
  // `/admin/programmes/workbook/module` fits `…/workbook/[activityId]` but is only the way to `…/module/[moduleId]`: no page.
  return ROUTABLE.includes(path) || (ROUTE_PATTERNS.some((re) => re.test(path)) && !ROUTABLE.some((r) => r.startsWith(`${path}/`)));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function titleCase(segment: string): string {
  return segment
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

type Crumb = { label: string; href: string | null };

/**
 * The trail for `pathname`. `t` reads the `crumb` namespace -- the
 * component's useTranslations("crumb") -- so the function itself stays pure.
 */
export function buildCrumbs(pathname: string, t: (key: string) => string, programmes = true): Crumb[] {
  const segments = pathname.split("/").filter(Boolean);
  const out: Crumb[] = [];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const href = "/" + segments.slice(0, i + 1).join("/");
    // Linked only if that path is a page (ROUTABLE): `/repo/teacher` and
    // `/admin/users` look alike in a URL but only one of them is a page, and
    // linking blind manufactures 404s in the chrome.
    // My programmes answers participants only; a teacher with set tasks has none.
    const link = isPage(href) && (programmes || href !== "/programmes") ? href : null;

    // An id is not a name. The raw uuid is noise, and dropping it silently
    // would make /repo/teacher/<id> read as though it were the teacher LIST.
    // A plain "Details" crumb instead: never ungrammatical, whatever the parent
    // segment is ("Teacher > Details", "Quizzes > Details").
    if (UUID_RE.test(seg) || /^\d+$/.test(seg)) {
      out.push({ label: t("details"), href: link });
      continue;
    }

    const key = CRUMB_KEY[seg];
    out.push({ label: key ? t(key) : titleCase(seg), href: link });
  }

  // The page you are already on is not somewhere to navigate to.
  if (out.length > 0) out[out.length - 1].href = null;
  return out;
}

export function Breadcrumbs({ programmes = false }: { programmes?: boolean }) {
  const pathname = usePathname() ?? "";
  // Under the authenticated layout's NextIntlClientProvider, whose messages
  // already include this namespace: no extra payload.
  const t = useTranslations("crumb");
  const crumbs = buildCrumbs(pathname, t, programmes);

  if (crumbs.length === 0) {
    return <span style={{ color: "var(--ink-3)" }}>—</span>;
  }

  return (
    <>
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1;
        const text = (
          <span
            style={{
              color: last ? "var(--ink)" : "var(--ink-3)",
              fontWeight: last ? 500 : 400,
            }}
            // Marks the current page for a screen reader, which otherwise hears
            // a run of links with no indication of where it is.
            aria-current={last ? "page" : undefined}
          >
            {c.label}
          </span>
        );
        return (
          <span key={`${i}-${c.label}`} style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {i > 0 ? (
              <span aria-hidden="true" style={{ color: "var(--ink-4)" }}>
                ›
              </span>
            ) : null}
            {c.href ? (
              <Link href={c.href} style={{ textDecoration: "none" }}>
                {text}
              </Link>
            ) : (
              text
            )}
          </span>
        );
      })}
    </>
  );
}
