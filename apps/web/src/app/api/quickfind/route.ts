// Spec 121 — GET /api/quickfind?q=<term>
//
// Cross-entity Cmd+K / Ctrl+K quick-find. Mirrors the JSX prototype's
// `WikiQuickFind` overlay (LMS GML Frontend/shell.jsx line 187 trigger;
// LMS GML Frontend/app.jsx lines 275-288 mount + navigation glue) which
// fan-outs an ILIKE search across the entire repository spine.
//
// The endpoint returns a FLAT array of result rows — the client renders
// them as a single keyboard-navigable list (groups are recovered visually
// from the `kind` discriminator). Cap at 20 rows total to keep the
// rendering snappy on weak Ladakhi bandwidth.
//
// Method matrix:
//   GET ?q=<2+ chars>          → 200 { ok:true, q, results: [...] }
//   GET ?q=<<2 chars>          → 200 { ok:true, q, results: [] } (no-op, but still 200)
//   GET ?q=<over 240 chars>    → 400 { error: "query_too_long" }
//   GET (over the throttle)    → 429 { error: "rate_limited", retryAfterMs } + Retry-After
//   GET (limiter unavailable)  → 503 { error: "rate_limit_unavailable" } (fail closed)
//   GET (no session)           → 401 { error: "unauthenticated" }
//   POST / PUT / DELETE        → 405 { error: "method_not_allowed" }
//
// SM-1: every search writes one audit row with action="quickfind.query"
// and metadata { q, resultCount }. Audit-on-completion so resultCount is
// accurate. Best-effort `void` — never block the 200 response.
//
// BOUNDED, because that row is permanent: audit_log is append-only by trigger
// and never pruned. This route stored the whole `q` of every call with nothing
// in front of it, so a 6,000-character q was searched, echoed and kept, and a
// loop of distinct queries grew the table for as long as it ran. The query is
// capped at MAX_QUERY and each user at QUICKFIND_LIMIT searches a minute. A
// refused call runs no search and writes no row, so every search that IS
// answered is still audited.
//
// SM-9: learner rows are NOT exposed here. The endpoint only walks
// teachers / schools / classes / subjects / outlines / observation cycles
// / mentor pairings / classroom sessions / reading material / RTT subjects.
// If a future spec adds learners, the role gate documented in the spec body
// (super_admin/programme_admin) belongs HERE, not in the client.
//
// PER-ACTOR SCOPING. Observation cycles and mentor pairings come from
// lib/gated-reads.ts under the caller's SectionAccess: nothing of either kind
// unless the caller holds that section's gate grant, and then only the rows
// cycleVisibilityFilter / pairingVisibilityFilter allow -- the same two
// controls /observation and /mentorship apply. This endpoint was the third list
// surface over those tables and the only one with neither: a teacher could
// press Cmd+K, type "OBS", and read other teachers' cycle codes, topics and
// real UUIDs, or type a colleague's name and get "Mentor X -> Teacher Y" with
// the pairing UUID, without ever entering a section password (no /api prefix
// is gated by proxy.ts). The other branches mirror /repo, which is
// programme-wide directory data by design -- for staff.
//
// A TEACHER sees her own records only (lib/teaching/visibility.ts, the same
// predicates the /repo pages use): herself, her school, the classes she
// teaches, her sessions, approved programme outlines and her own plans. Other
// teachers, their sessions, classes and plans never come back to her.
// Reference data stays searchable for everyone: subjects, reading material
// (resources) and RTT subjects -- those in the searcher's RTT scope
// (lib/rtt/scope.ts): for a teacher, the programme-wide subjects and her own
// district's and zone's.
//
// The words a result adds around its data ("Grade 3", "Mentor pairing",
// "Observation · baseline") are home.quickFind.* in the caller's language;
// names, codes and topics are data and come back as stored.

import { NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { and, asc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@gml/db";
import {
  teachers,
  schools,
  classes,
  subjects,
  courseOutlines,
  sessions,
  resources,
  rttSubjects,
} from "@gml/db/schema";
import { auth } from "@/auth";
import { actorFrom } from "@/lib/authz";
import { searchCycles, searchPairings } from "@/lib/gated-reads";
import { mentorshipAccess, observationAccess } from "@/lib/visibility";
import { recordAudit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { escapeIlike } from "@gml/shared/sql/ilike";
import { LEGACY_ROLES, hasAnyRole } from "@gml/shared/auth/roles";
import { classesWhere, outlinesWhere, repoScope, schoolsWhere, sessionsWhere, teachersWhere } from "@/lib/teaching/visibility";
import { rttScope } from "@/lib/rtt/scope";
import { enumLabel } from "@/components/repo/repo-i18n";

export const dynamic = "force-dynamic";

const MIN_QUERY = 2;
// In characters, as Postgres counts varchar. The widest column searched below
// is sessions.topic, varchar(240) (outline names 200, person and school names
// 160, codes shorter), and `%q%` cannot match a value shorter than q -- so a
// longer q would find nothing, and is refused rather than stored whole. A
// person's real search never reaches it.
const MAX_QUERY = 240;
// Per user, and sized for the log: every answered search is a permanent
// quickfind.query row. A person looking names up sends about one search per
// character -- QuickFind fetches whenever typing pauses for 180 ms, and phone
// typing runs at 300-500 ms a character -- so eight 15-character names in a
// minute is 120. A loop meets it at once.
//
// It was 400, above the 334 a minute one palette can send at most, because
// QuickFind showed every refusal as "No results for <q>": reaching the limit
// told a person that the teacher or school they wanted did not exist. That
// let one account add 576,000 rows a day. The palette now says "Too many
// searches -- try again in N s" (refusalFor), so the limit no longer has to be
// out of a person's reach. audit-flood.test.ts bounds it from both sides.
const QUICKFIND_LIMIT = 120;
const QUICKFIND_WINDOW_MS = 60_000;
const MAX_PER_KIND = 4; // 10 kinds × 4, capped at 20 after the flat merge.
const HARD_CAP = 20;

export type QuickFindKind =
  | "teacher"
  | "school"
  | "class"
  | "subject"
  | "observation_cycle"
  | "mentor_pairing"
  | "outline"
  | "session"
  | "resource"
  | "rtt_subject";

export type QuickFindResult = {
  kind: QuickFindKind;
  id: string;
  label: string;
  sublabel: string;
  href: string;
};

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  // A session with no role cannot be scoped, and two branches below need
  // scoping -- so it is unauthenticated for our purposes, not a wildcard.
  const actor = actorFrom(session);
  if (!actor) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  // Only the five legacy roles search the programme (spec 172, F1-03); a later
  // role has nothing to find until its grants are wired in.
  if (!hasAnyRole(actor.role, LEGACY_ROLES)) {
    return NextResponse.json({ ok: true, q: "", results: [] satisfies QuickFindResult[] }, { status: 200 });
  }

  const url = new URL(req.url);
  const rawQ = (url.searchParams.get("q") ?? "").trim();

  // Below MIN_QUERY chars: short-circuit to an empty result list. Still 200 +
  // empty array (NOT 400) — the client polls this endpoint while the user is
  // typing and a 400 would spam the console with errors.
  if (rawQ.length < MIN_QUERY) {
    return NextResponse.json(
      { ok: true, q: rawQ, results: [] satisfies QuickFindResult[] },
      { status: 200 },
    );
  }
  // Code points, not .length: an emoji is one character to varchar(240) and
  // two UTF-16 units to JavaScript, so a full-length topic holding one would
  // otherwise be refused.
  if ([...rawQ].length > MAX_QUERY) {
    return NextResponse.json({ error: "query_too_long" }, { status: 400 });
  }

  // Fail closed (lib/rate-limit.ts): without the counter the search would be
  // unthrottled, and the counter lives in the database the search needs anyway.
  try {
    const rl = await rateLimit({
      bucket: "quickfind",
      id: session.user.id,
      limit: QUICKFIND_LIMIT,
      windowMs: QUICKFIND_WINDOW_MS,
    });
    if (!rl.ok) {
      return NextResponse.json(
        { error: "rate_limited", retryAfterMs: rl.retryAfterMs },
        { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil(rl.retryAfterMs / 1000))) } },
      );
    }
  } catch {
    return NextResponse.json({ error: "rate_limit_unavailable" }, { status: 503 });
  }

  // ESCAPED. `%`, `_` and `\` are LIKE metacharacters, and this route
  // interpolated the raw query straight into the pattern -- so `?q=%` matched
  // every row of every table it searches and returned the entire staff and
  // school roster, and `_` silently widened any search containing one. Every
  // /repo list page escaped its input; the one endpoint that fans out across
  // eight tables on each keystroke did not.
  const pattern = `%${escapeIlike(rawQ)}%`;
  const results: QuickFindResult[] = [];
  const t = await getTranslations("home.quickFind");
  const tKind = await getTranslations("home.client.quickFind.kind");

  // Resolved ONCE, before the fan-out, and in parallel: each is a grant lookup
  // plus (when granted) the actor's teacher/mentor id round-trip, and QuickFind
  // calls this endpoint on every debounced keystroke (180ms) over Ladakhi
  // bandwidth.
  const [observation, mentorship, scope, rtt] = await Promise.all([
    observationAccess(db, actor),
    mentorshipAccess(db, actor),
    repoScope(db, actor),
    rttScope(db, actor),
  ]);

  // 1) Teachers — full_name ILIKE. School code joined for the sublabel.
  const teacherRows = await db
    .select({
      id: teachers.id,
      fullName: teachers.fullName,
      schoolCode: schools.code,
      schoolName: schools.name,
    })
    .from(teachers)
    .leftJoin(schools, eq(teachers.schoolId, schools.id))
    .where(and(eq(teachers.active, true), ilike(teachers.fullName, pattern), teachersWhere(scope)))
    .orderBy(asc(teachers.fullName))
    .limit(MAX_PER_KIND);
  for (const r of teacherRows) {
    results.push({
      kind: "teacher",
      id: r.id,
      label: r.fullName,
      sublabel: r.schoolCode ? `${r.schoolCode} · ${r.schoolName ?? ""}`.trim() : tKind("teacher"),
      href: `/repo/teacher/${r.id}`,
    });
  }

  // 2) Schools — name OR code ILIKE.
  const schoolRows = await db
    .select({
      id: schools.id,
      code: schools.code,
      name: schools.name,
    })
    .from(schools)
    .where(
      and(
        eq(schools.active, true),
        or(ilike(schools.name, pattern), ilike(schools.code, pattern)),
        schoolsWhere(scope),
      ),
    )
    .orderBy(asc(schools.code))
    .limit(MAX_PER_KIND);
  for (const r of schoolRows) {
    results.push({
      kind: "school",
      id: r.id,
      label: r.name,
      sublabel: r.code,
      href: `/repo/school/${r.id}`,
    });
  }

  // 3) Classes — match on the synthesized "Grade N" label since the table
  //    doesn't have a literal `label` column. The class teacher's name is the
  //    other indexed field we can search.
  const classRows = await db
    .select({
      id: classes.id,
      grade: classes.grade,
      classTeacherName: classes.classTeacherName,
      schoolCode: schools.code,
    })
    .from(classes)
    .leftJoin(schools, eq(classes.schoolId, schools.id))
    .where(
      and(
        eq(classes.active, true),
        or(
          ilike(sql`'Grade ' || ${classes.grade}::text`, pattern),
          ilike(classes.classTeacherName, pattern),
        ),
        classesWhere(scope),
      ),
    )
    .orderBy(asc(classes.grade))
    .limit(MAX_PER_KIND);
  for (const r of classRows) {
    results.push({
      kind: "class",
      id: r.id,
      label: r.schoolCode ? t("gradeAtSchool", { grade: r.grade, school: r.schoolCode }) : t("grade", { grade: r.grade }),
      sublabel: r.classTeacherName ?? tKind("class"),
      href: `/repo/class/${r.id}`,
    });
  }

  // 4) Subjects — name OR code ILIKE.
  const subjectRows = await db
    .select({
      id: subjects.id,
      name: subjects.name,
      code: subjects.code,
    })
    .from(subjects)
    .where(
      and(
        eq(subjects.active, true),
        or(ilike(subjects.name, pattern), ilike(subjects.code, pattern)),
      ),
    )
    .orderBy(asc(subjects.displayOrder))
    .limit(MAX_PER_KIND);
  for (const r of subjectRows) {
    results.push({
      kind: "subject",
      id: r.id,
      label: r.name,
      sublabel: r.code,
      href: `/repo/subject/${r.id}`,
    });
  }

  // 5) Observation cycles — `code` ILIKE (e.g. "OBS-2026-001"). Cycles are a
  //    high-traffic deep link from the dashboard. Gated and scoped (header).
  const cycleRows = await searchCycles(db, observation, pattern, MAX_PER_KIND);
  for (const r of cycleRows) {
    results.push({
      kind: "observation_cycle",
      id: r.id,
      label: r.code,
      sublabel: r.topic ?? t("observationKind", { kind: r.kind }),
      href: `/observation/${r.id}`,
    });
  }

  // 6) Mentor pairings — via mentor name OR teacher name. The pairing has no
  //    free-text label of its own so both sides are hydrated for the search.
  //    Gated and scoped (header).
  const pairingRows = await searchPairings(db, mentorship, pattern, MAX_PER_KIND);
  for (const r of pairingRows) {
    const label = `${r.mentorName ?? "?"} → ${r.teacherName ?? "?"}`;
    results.push({
      kind: "mentor_pairing",
      id: r.id,
      label,
      sublabel: tKind("mentorPairing"),
      href: `/mentorship/${r.id}`,
    });
  }

  // 7) Course outlines — name ILIKE.
  const outlineRows = await db
    .select({
      id: courseOutlines.id,
      name: courseOutlines.name,
      grade: courseOutlines.grade,
      term: courseOutlines.term,
      subjectName: subjects.name,
    })
    .from(courseOutlines)
    .leftJoin(subjects, eq(courseOutlines.subjectId, subjects.id))
    .where(and(ilike(courseOutlines.name, pattern), outlinesWhere(scope)))
    .orderBy(asc(courseOutlines.name))
    .limit(MAX_PER_KIND);
  for (const r of outlineRows) {
    results.push({
      kind: "outline",
      id: r.id,
      label: r.name,
      sublabel: t("outline", { subject: r.subjectName ?? "", grade: r.grade, term: r.term }).trim(),
      href: `/repo/outline/${r.id}`,
    });
  }

  // 8) Classroom sessions — match by topic (the only free-text column).
  //    `scheduledDate` is joined into the sublabel so the user can disambiguate
  //    repeat topics on different days.
  const sessionRows = await db
    .select({
      id: sessions.id,
      topic: sessions.topic,
      scheduledDate: sessions.scheduledDate,
      subjectName: subjects.name,
    })
    .from(sessions)
    .leftJoin(subjects, eq(sessions.subjectId, subjects.id))
    .where(and(ilike(sessions.topic, pattern), sessionsWhere(scope)))
    .limit(MAX_PER_KIND);
  for (const r of sessionRows) {
    results.push({
      kind: "session",
      id: r.id,
      label: r.topic ?? tKind("session"),
      sublabel: `${r.subjectName ?? ""} · ${r.scheduledDate ?? ""}`.trim(),
      href: `/repo/session/${r.id}`,
    });
  }

  // 9) Reading material — name ILIKE. Reference data: the same for everyone.
  const resourceRows = await db
    .select({ id: resources.id, name: resources.name, kind: resources.kind })
    .from(resources)
    .where(and(eq(resources.active, true), ilike(resources.name, pattern)))
    .orderBy(asc(resources.name))
    .limit(MAX_PER_KIND);
  const tRepo = await getTranslations("repo");
  for (const r of resourceRows) {
    results.push({
      kind: "resource",
      id: r.id,
      label: r.name,
      sublabel: enumLabel(tRepo, "resourceKind", r.kind),
      href: `/repo/resource/${r.id}`,
    });
  }

  // 10) RTT subjects — name OR code ILIKE, within the searcher's RTT scope
  //     (a teacher: her own district and zone; staff: the programme).
  const rttRows = await db
    .select({ id: rttSubjects.id, name: rttSubjects.name, code: rttSubjects.code })
    .from(rttSubjects)
    .where(and(or(ilike(rttSubjects.name, pattern), ilike(rttSubjects.code, pattern)), rtt.subjectWhere))
    .orderBy(asc(rttSubjects.name))
    .limit(MAX_PER_KIND);
  for (const r of rttRows) {
    results.push({
      kind: "rtt_subject",
      id: r.id,
      label: r.name,
      sublabel: r.code ?? tKind("rttSubject"),
      href: `/rtt/subject/${r.id}`,
    });
  }

  // Hard cap at HARD_CAP rows regardless of how each per-kind LIMIT lands —
  // the prototype renders at most 20 rows in the overlay scroller.
  const capped = results.slice(0, HARD_CAP);

  // SM-1 audit — fires AFTER the searches complete so resultCount is the post-
  // cap count actually returned to the user.
  void recordAudit({
    action: "quickfind.query",
    entityType: "quickfind",
    metadata: { q: rawQ, resultCount: capped.length },
  });

  return NextResponse.json(
    { ok: true, q: rawQ, results: capped },
    { status: 200 },
  );
}

export async function POST() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
}
export async function PUT() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
}
export async function DELETE() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
}
export async function PATCH() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
}
