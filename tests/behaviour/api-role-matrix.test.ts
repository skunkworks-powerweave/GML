// The API role x route authorization, EXECUTED (spec 172, F1-07, IA-04).
//
// proxy.ts has no /api policy, so every route handler authenticates and
// authorizes itself. tests/governance/test_183_api_routes_authenticate reads
// the source for an auth call; it cannot see what the handler DOES with the
// answer, and tests/behaviour/proxy-role-matrix covers the pages. This calls
// every exported HTTP handler of every route file under apps/web/src/app, with
// no session and as each of the six roles, against Postgres, and compares the
// answer with EXPECTED below:
//
//   signed out       401, unless the row documents another refusal
//   role not admitted  403, unless the row documents another refusal (a video,
//                    document or package a caller may not see answers 404, as
//                    one that does not exist does)
//   role admitted    anything but a refusal: 400/404/409 for a dummy id or an
//                    empty body is the handler getting past the guard
//
// A route file or an exported method with no row fails the scan, so a new
// route cannot be added silently. Nothing here reaches storage or the network:
// bodies are empty or invalid, ids are random, and what needs the outside world
// is skipped with its reason.
//
// A row whose actual answer contradicts its documented roles is a defect in
// the route, not in this file: it is marked FIXME with what happens instead.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import type { Client } from "pg";
import { stubSupabaseServer } from "./_ui.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { connect, needsDatabase, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { ROLES } from "../../packages/shared/src/auth/roles.ts";

stubSupabaseServer(); // /auth/* would otherwise build a real Supabase client; no row reaches it
const skip = needsDatabase();

// The auth routes take a NextRequest (request.nextUrl); it is a Request, so the other handlers take it too.
const { NextRequest } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("next/server") as typeof import("next/server");

const APP = resolve(fileURLToPath(import.meta.url), "..", "..", "..", "apps/web/src/app");

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
const METHODS: readonly Method[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

// Spelled out (not ROLES), so a role added to the app fails the first test until it has a column.
const ROLES_UNDER_TEST = ["member", "teacher", "observer", "mentor", "programme_admin", "super_admin"] as const;
type Role = (typeof ROLES_UNDER_TEST)[number];
const SIGNED_OUT = "signed out";
type Who = Role | typeof SIGNED_OUT;
const WHO: readonly Who[] = [SIGNED_OUT, ...ROLES_UNDER_TEST];

const ANY = ROLES_UNDER_TEST; // every signed-in role, `member` included
const LEGACY = ["teacher", "observer", "mentor", "programme_admin", "super_admin"] as const;
const ADMINS = ["programme_admin", "super_admin"] as const;
const SUPER = ["super_admin"] as const;
const TEACHER = ["teacher"] as const;

type Call = { url: string; params?: Record<string, string | string[]>; body?: string; headers?: Record<string, string> };
const asJson = (body: unknown): Pick<Call, "body" | "headers"> => ({
  body: JSON.stringify(body),
  headers: { "content-type": "application/json" },
});

/** What a refusal looks like: any of these statuses, and the parts that are given. */
type Answer = { status: number | readonly number[]; location?: RegExp; json?: Record<string, unknown> };

type Row = {
  /** Route file, relative to apps/web/src/app. */
  file: string;
  method: Method;
  /**
   * Roles admitted; "public" (needs no session: every caller gets `answers`);
   * "stub" (an unsupported method: every caller, signed out too, gets 405).
   */
  who: readonly Role[] | "public" | "stub";
  call: (who: Who) => Call;
  /** Default 401. */
  signedOut?: Answer;
  /** Default 403: what a role that is not admitted gets. */
  denied?: Answer;
  /** public rows: what every caller gets. */
  answers?: Answer;
  /** Every caller holds this section's password grant, so the role check alone decides. */
  gate?: "admin";
  /** A row whose answer cannot tell a caller who was served from one who was not: did the call do its work? */
  effect?: (who: Who) => Promise<boolean>;
  skip?: string;
};

const ID = randomUUID(); // no row has it
let video = ""; // a `generic` video nobody submitted: administrators only, until the user's own upload or a context grants it
let captioned = ""; // that video's approved media record, with one caption
let db: Client;
let sessionTag = "";

const stubs = (file: string, methods: readonly Method[], call: () => Call): Row[] =>
  methods.map((method) => ({ file, method, who: "stub", call }));

const EXPECTED: Row[] = [
  // ── /api/admin ───────────────────────────────────────────────────────────────
  {
    file: "api/admin/audit/export/route.ts",
    method: "GET",
    who: ADMINS,
    gate: "admin",
    call: () => ({ url: "/api/admin/audit/export?action=api-role-matrix.none" }),
  },
  ...stubs("api/admin/audit/export/route.ts", ["POST"], () => ({ url: "/api/admin/audit/export" })),
  {
    // sessions: teachers, observers and mentors read the grid, only administrators export it.
    file: "api/admin/data/[entity]/export/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: "/api/admin/data/sessions/export", params: { entity: "sessions" } }),
  },
  {
    file: "api/admin/data/[entity]/import/route.ts",
    method: "POST",
    who: ADMINS,
    call: () => ({ url: "/api/admin/data/sessions/import", params: { entity: "sessions" }, body: "" }),
  },
  {
    file: "api/admin/data/[entity]/upload/route.ts",
    method: "POST",
    who: ADMINS,
    call: () => ({ url: "/api/admin/data/resources/upload?field=fileKey", params: { entity: "resources" } }),
  },
  {
    file: "api/admin/data/mentors/export/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: "/api/admin/data/mentors/export" }),
  },
  ...stubs("api/admin/data/mentors/export/route.ts", ["POST", "PUT", "DELETE", "PATCH"], () => ({ url: "/api/admin/data/mentors/export" })),
  {
    file: "api/admin/forms/[id]/route.ts",
    method: "PUT",
    who: ADMINS,
    call: () => ({ url: `/api/admin/forms/${ID}`, params: { id: ID }, body: "" }),
  },
  {
    file: "api/admin/gates/[slug]/rotate/route.ts",
    method: "POST",
    who: SUPER,
    call: () => ({ url: "/api/admin/gates/not-a-gate/rotate", params: { slug: "not-a-gate" } }), // a real slug would rotate a real password
  },
  ...stubs("api/admin/gates/[slug]/rotate/route.ts", ["GET", "PUT", "DELETE", "PATCH"], () => ({
    url: "/api/admin/gates/not-a-gate/rotate",
    params: { slug: "not-a-gate" },
  })),
  {
    file: "api/admin/gates/[slug]/share/route.ts",
    method: "POST",
    who: SUPER,
    call: () => ({ url: "/api/admin/gates/not-a-gate/share", params: { slug: "not-a-gate" } }),
  },
  ...stubs("api/admin/gates/[slug]/share/route.ts", ["GET", "PUT", "DELETE", "PATCH"], () => ({
    url: "/api/admin/gates/not-a-gate/share",
    params: { slug: "not-a-gate" },
  })),
  {
    file: "api/admin/learners/export/route.ts",
    method: "GET",
    who: SUPER, // SM-9: a programme_admin may view /repo/students but not export it
    call: () => ({ url: "/api/admin/learners/export" }),
  },
  ...stubs("api/admin/learners/export/route.ts", ["POST"], () => ({ url: "/api/admin/learners/export" })),
  {
    file: "api/admin/programmes/cohorts/[id]/report/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: `/api/admin/programmes/cohorts/${ID}/report`, params: { id: ID } }),
  },
  {
    file: "api/admin/programmes/cohorts/[id]/allocation/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: `/api/admin/programmes/cohorts/${ID}/allocation`, params: { id: ID } }),
  },
  {
    file: "api/admin/programmes/reports/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: "/api/admin/programmes/reports" }),
  },
  {
    // The module completion report (counts of logins, no names). Administrators only.
    file: "api/admin/curriculum/completion/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: "/api/admin/curriculum/completion" }),
  },
  {
    // MEL M5: the pseudonymous questionnaire and tracking CSV. Administrators only; GET is the only method it has.
    file: "api/admin/programmes/mel/export/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: "/api/admin/programmes/mel/export?set=tracking" }),
  },
  {
    file: "api/admin/programmes/workbook/export/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: "/api/admin/programmes/workbook/export" }),
  },
  {
    // The question report of a quiz version, and the named results of a programme quiz (spec 174, D9). GET only.
    file: "api/admin/quizzes/[id]/report/export/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: `/api/admin/quizzes/${ID}/report/export`, params: { id: ID } }),
  },
  {
    file: "api/admin/quizzes/[id]/results/export/route.ts",
    method: "GET",
    who: ADMINS,
    call: () => ({ url: `/api/admin/quizzes/${ID}/results/export`, params: { id: ID } }),
  },
  {
    // Local UAT only (404 unless UAT_FEEDBACK_DIR is set): every tester's feedback, so super admin alone.
    file: "api/admin/uat-feedback/route.ts",
    method: "GET",
    who: SUPER,
    call: () => ({ url: "/api/admin/uat-feedback" }),
  },
  {
    file: "api/admin/system-settings/route.ts",
    method: "GET",
    who: SUPER,
    call: () => ({ url: "/api/admin/system-settings" }),
  },
  {
    file: "api/admin/system-settings/route.ts",
    method: "PUT",
    who: SUPER,
    call: () => ({ url: "/api/admin/system-settings", ...asJson({}) }), // an empty patch writes nothing
  },
  ...stubs("api/admin/system-settings/route.ts", ["POST", "DELETE", "PATCH"], () => ({ url: "/api/admin/system-settings" })),

  // ── /api/app/v1 (the phone app) ──────────────────────────────────────────────
  // Switched off (APP_API is not set here), so not there for anybody. A session cookie opens none of them even when it is
  // on: they take a bearer token only. Who may do what with one: tests/behaviour/app-api-access.test.ts.
  ...(
    [
      ["session/route.ts", "POST", () => ({ url: "/api/app/v1/session", ...asJson({}) })],
      ["session/route.ts", "DELETE", () => ({ url: "/api/app/v1/session" })],
      ["bootstrap/route.ts", "GET", () => ({ url: "/api/app/v1/bootstrap" })],
      ["versions/[id]/route.ts", "GET", () => ({ url: `/api/app/v1/versions/${ID}`, params: { id: ID } })],
      ["media/[id]/download/route.ts", "GET", () => ({ url: `/api/app/v1/media/${ID}/download`, params: { id: ID } })],
      ["media/[id]/file/route.ts", "GET", () => ({ url: `/api/app/v1/media/${ID}/file`, params: { id: ID } })],
      ["media/[id]/play/route.ts", "GET", () => ({ url: `/api/app/v1/media/${ID}/play`, params: { id: ID } })],
      ["sync/route.ts", "POST", () => ({ url: "/api/app/v1/sync", ...asJson({}) })],
      ["devices/route.ts", "POST", () => ({ url: "/api/app/v1/devices", ...asJson({}) })],
      ["devices/route.ts", "DELETE", () => ({ url: "/api/app/v1/devices", ...asJson({}) })],
      ["files/route.ts", "POST", () => ({ url: "/api/app/v1/files" })],
      ["files/[id]/route.ts", "DELETE", () => ({ url: `/api/app/v1/files/${ID}`, params: { id: ID } })],
      ["quizzes/[slug]/start/route.ts", "POST", () => ({ url: "/api/app/v1/quizzes/none/start", params: { slug: "none" } })],
      ["quizzes/[slug]/submit/route.ts", "POST", () => ({ url: "/api/app/v1/quizzes/none/submit", params: { slug: "none" }, ...asJson({}) })],
      ["quizzes/[slug]/result/[submissionId]/route.ts", "GET", () => ({ url: `/api/app/v1/quizzes/none/result/${ID}`, params: { slug: "none", submissionId: ID } })],
      ["rtt/route.ts", "GET", () => ({ url: "/api/app/v1/rtt" })],
      ["rtt/subjects/[id]/route.ts", "GET", () => ({ url: `/api/app/v1/rtt/subjects/${ID}`, params: { id: ID } })],
      ["rtt/lessons/[id]/route.ts", "GET", () => ({ url: `/api/app/v1/rtt/lessons/${ID}`, params: { id: ID } })],
      ["rtt/lessons/[id]/play/route.ts", "GET", () => ({ url: `/api/app/v1/rtt/lessons/${ID}/play`, params: { id: ID } })],
      ["rtt/lessons/[id]/download/route.ts", "GET", () => ({ url: `/api/app/v1/rtt/lessons/${ID}/download`, params: { id: ID } })],
      ["rtt/readings/[id]/file/route.ts", "GET", () => ({ url: `/api/app/v1/rtt/readings/${ID}/file`, params: { id: ID } })],
      ["rtt/media/route.ts", "GET", () => ({ url: "/api/app/v1/rtt/media" })],
      ["notifications/route.ts", "GET", () => ({ url: "/api/app/v1/notifications" })],
      ["notifications/read/route.ts", "POST", () => ({ url: "/api/app/v1/notifications/read", ...asJson({}) })],
      ["survey/[kind]/route.ts", "GET", () => ({ url: "/api/app/v1/survey/baseline", params: { kind: "baseline" } })],
      ["survey/[kind]/route.ts", "POST", () => ({ url: "/api/app/v1/survey/baseline", params: { kind: "baseline" }, ...asJson({}) })],
      ["consent/route.ts", "GET", () => ({ url: "/api/app/v1/consent" })],
      ["consent/route.ts", "POST", () => ({ url: "/api/app/v1/consent", ...asJson({}) })],
      ["reviews/route.ts", "GET", () => ({ url: "/api/app/v1/reviews" })],
      ["reviews/[id]/route.ts", "GET", () => ({ url: `/api/app/v1/reviews/${ID}`, params: { id: ID } })],
      ["reviews/[id]/decision/route.ts", "POST", () => ({ url: `/api/app/v1/reviews/${ID}/decision`, params: { id: ID }, ...asJson({}) })],
      ["documents/[id]/route.ts", "GET", () => ({ url: `/api/app/v1/documents/${ID}`, params: { id: ID } })],
      ["progress/route.ts", "GET", () => ({ url: "/api/app/v1/progress" })],
      ["scorm/[id]/ticket/route.ts", "POST", () => ({ url: `/api/app/v1/scorm/${ID}/ticket`, params: { id: ID } })],
    ] as [string, Method, () => Call][]
  ).map(([file, method, call]): Row => ({ file: `api/app/v1/${file}`, method, who: [], call, signedOut: { status: 404 }, denied: { status: 404 } })),

  // ── /api/audit ───────────────────────────────────────────────────────────────
  {
    // A fire-and-forget beacon: a signed-out caller gets the same 204 as everyone, so a prober learns nothing, and
    // the only difference is the audit row. effect() looks for it.
    file: "api/audit/client/route.ts",
    method: "POST",
    who: ANY,
    signedOut: { status: 204 },
    call: (who) =>
      ({ url: "/api/audit/client", ...asJson({ action: "anti_download.attempt.save", metadata: { path: `/api-role-matrix/${sessionTag}/${who}` } }) }),
    effect: async (who) =>
      (
        await db.query(`SELECT 1 FROM audit_log WHERE action = 'anti_download.attempt.save' AND metadata->>'path' = $1`, [
          `/api-role-matrix/${sessionTag}/${who}`,
        ])
      ).rowCount! > 0,
  },
  {
    file: "api/audit/resource-view/route.ts",
    method: "POST",
    who: ANY,
    call: () => ({ url: "/api/audit/resource-view", ...asJson({}) }), // fails validation: no audit row
  },
  ...stubs("api/audit/resource-view/route.ts", ["GET"], () => ({ url: "/api/audit/resource-view" })),

  // ── /api/documents ───────────────────────────────────────────────────────────
  {
    // Any signed-in role reaches it; who may see THIS document (the participant, or a programme admin) is lib/documents.ts,
    // and answers 404 to everyone else, which a random id cannot tell apart. tests/behaviour/documents-api.test.ts.
    file: "api/documents/[id]/route.ts",
    method: "GET",
    who: ANY,
    call: () => ({ url: `/api/documents/${ID}`, params: { id: ID } }),
  },
  {
    file: "api/documents/route.ts",
    method: "POST",
    who: ANY,
    call: () => ({ url: "/api/documents" }),
  },
  {
    // Any signed-in role reaches it; who may see THIS picture or PDF is lib/workbook/files.ts. tests/behaviour/workbook-files.test.ts.
    file: "api/workbook/file/[mediaId]/route.ts",
    method: "GET",
    who: ANY,
    call: () => ({ url: `/api/workbook/file/${ID}`, params: { mediaId: ID } }),
  },

  // ── /api/form-drafts: a draft belongs to the caller whatever the role ───────────
  {
    file: "api/form-drafts/[id]/route.ts",
    method: "GET",
    who: ANY,
    call: () => ({ url: `/api/form-drafts/${ID}?scope=cycle`, params: { id: ID } }),
  },
  {
    file: "api/form-drafts/[id]/route.ts",
    method: "PUT",
    who: ANY,
    call: () => ({ url: `/api/form-drafts/${ID}?scope=cycle`, params: { id: ID }, ...asJson({ responses: {} }) }),
  },
  {
    file: "api/form-drafts/[id]/route.ts",
    method: "DELETE",
    who: ANY,
    call: () => ({ url: `/api/form-drafts/${ID}?scope=cycle`, params: { id: ID } }),
  },

  // ── public by design (tests/governance/test_183_api_routes_authenticate.test.mjs) ──
  {
    file: "api/health/route.ts",
    method: "HEAD",
    who: "public",
    answers: { status: 200 },
    call: () => ({ url: "/api/health" }),
  },
  {
    file: "api/health/route.ts",
    method: "GET",
    who: "public",
    answers: { status: [200, 503] },
    call: () => ({ url: "/api/health" }),
    skip: "readiness pings Storage and the migrations table; it answers 503 without them and would reach the network",
  },
  {
    file: "api/ping/route.ts",
    method: "GET",
    who: "public",
    answers: { status: 200 },
    call: () => ({ url: "/api/ping" }),
  },
  {
    // The handshake without Meta's verify token is refused whoever asks; the POST is refused without a signature
    // (401, or 503 while WhatsApp is not configured). A signed POST would enqueue a Graph download.
    file: "api/webhooks/whatsapp/route.ts",
    method: "GET",
    who: "public",
    answers: { status: 403, json: { error: "verify_failed" } },
    call: () => ({ url: "/api/webhooks/whatsapp" }),
  },
  {
    file: "api/webhooks/whatsapp/route.ts",
    method: "POST",
    who: "public",
    answers: { status: [401, 503] },
    call: () => ({ url: "/api/webhooks/whatsapp", ...asJson({}) }),
  },
  {
    file: "auth/callback/route.ts",
    method: "GET",
    who: "public",
    answers: { status: 307, location: /\/login\?error=link_invalid$/ }, // no code: nothing to exchange
    call: () => ({ url: "/auth/callback" }),
  },
  {
    file: "auth/confirm/route.ts",
    method: "GET",
    who: "public",
    answers: { status: 307, location: /\/login\?error=link_invalid$/ },
    call: () => ({ url: "/auth/confirm" }),
  },

  // The window the phone app opens for a SCORM module (WP 7.5): no website session is asked for or accepted. The
  // ticket or the window's own cookie is the credential (tests/behaviour/scorm-app.test.ts).
  {
    file: "api/scorm/open/route.ts",
    method: "GET",
    who: "public",
    answers: { status: 410 }, // no ticket
    call: () => ({ url: "/api/scorm/open" }),
  },
  ...stubs("api/scorm/open/route.ts", ["HEAD"], () => ({ url: "/api/scorm/open" })),
  {
    file: "api/scorm/app/[id]/content/[...path]/route.ts",
    method: "GET",
    who: "public",
    answers: { status: 401, json: { error: "unauthenticated" } },
    call: () => ({ url: `/api/scorm/app/${ID}/content/index.html`, params: { id: ID, path: ["index.html"] } }),
  },
  {
    file: "api/scorm/app/[id]/attempts/route.ts",
    method: "POST",
    who: "public",
    answers: { status: 401, json: { error: "unauthenticated" } },
    call: () => ({ url: `/api/scorm/app/${ID}/attempts`, params: { id: ID }, ...asJson({}) }),
  },

  // ── /api/helpdesk, /api/notifications, /api/user-prefs: the caller's own, whatever the role ──
  {
    file: "api/helpdesk/tickets/route.ts",
    method: "POST",
    who: ANY,
    call: () => ({ url: "/api/helpdesk/tickets", ...asJson({ topic: 1 }) }), // invalid: a valid one notifies every administrator
  },
  ...stubs("api/helpdesk/tickets/route.ts", ["GET", "PUT", "DELETE", "PATCH"], () => ({ url: "/api/helpdesk/tickets" })),
  {
    // A link in an inbox, not a fetch: signed out is sent to log in, then back to the inbox.
    file: "api/notifications/[id]/open/route.ts",
    method: "GET",
    who: ANY,
    signedOut: { status: 303, location: /\/login\?next=%2Finbox$/ },
    call: () => ({ url: `/api/notifications/${ID}/open`, params: { id: ID } }),
  },
  {
    file: "api/notifications/mark-read/route.ts",
    method: "POST",
    who: ANY,
    call: () => ({ url: "/api/notifications/mark-read", ...asJson({ ids: ["not-a-uuid"] }) }), // an empty body marks all read
  },
  ...stubs("api/notifications/mark-read/route.ts", ["GET", "PUT", "DELETE", "PATCH"], () => ({ url: "/api/notifications/mark-read" })),
  {
    file: "api/notifications/unread-count/route.ts",
    method: "GET",
    who: ANY,
    call: () => ({ url: "/api/notifications/unread-count" }),
  },
  ...stubs("api/notifications/unread-count/route.ts", ["POST", "PUT", "DELETE", "PATCH"], () => ({ url: "/api/notifications/unread-count" })),
  {
    file: "api/user-prefs/route.ts",
    method: "GET",
    who: ANY,
    call: () => ({ url: "/api/user-prefs" }),
  },
  {
    file: "api/user-prefs/route.ts",
    method: "PUT",
    who: ANY,
    call: () => ({ url: "/api/user-prefs", ...asJson({}) }),
  },

  // ── /api/guide ─────────────────────────────────────────────────────────────────
  {
    // Local UAT only: the user-guide PDFs, fixed names, the caller's own role for "mine" (tests/behaviour/uat-feedback.test.ts).
    file: "api/guide/route.ts",
    method: "GET",
    who: ANY,
    call: () => ({ url: "/api/guide?doc=quick" }),
  },

  // ── /api/media, /api/videos ────────────────────────────────────────────────────
  {
    file: "api/media/pdf/[id]/route.ts",
    method: "GET",
    who: LEGACY, // a member has no RTT reading material until BQ-40 grants it
    call: () => ({ url: `/api/media/pdf/${ID}`, params: { id: ID } }),
  },
  {
    file: "api/media/reading/[id]/route.ts",
    method: "GET",
    who: LEGACY, // a member has no RTT content; a reading outside the viewer's RTT scope is a 404 (tests/behaviour/rtt-reading-pdf.test.ts)
    call: () => ({ url: `/api/media/reading/${ID}`, params: { id: ID } }),
  },
  {
    // Object-level: the fixture video is a `generic` one nobody submitted, which only an administrator may open.
    // Everyone else gets the 404 of a video that does not exist (authz.ts assertCanAccessVideo).
    file: "api/media/playlist/[id]/route.ts",
    method: "GET",
    who: ADMINS,
    denied: { status: 404 },
    call: () => ({ url: `/api/media/playlist/${video}`, params: { id: video } }),
  },
  {
    // The same permission as the playlist: a media record of that video, which only an administrator may open here.
    file: "api/media/captions/[id]/route.ts",
    method: "GET",
    who: ADMINS,
    denied: { status: 404 },
    call: () => ({ url: `/api/media/captions/${captioned}`, params: { id: captioned } }),
  },
  {
    file: "api/videos/[id]/event/route.ts",
    method: "POST",
    who: ADMINS,
    denied: { status: 404 },
    call: () => ({ url: `/api/videos/${video}/event`, params: { id: video }, ...asJson({ kind: "play" }) }),
  },
  ...stubs("api/videos/[id]/event/route.ts", ["GET"], () => ({ url: `/api/videos/${video}/event`, params: { id: video } })),
  {
    file: "api/videos/[id]/status/route.ts",
    method: "GET",
    who: ADMINS,
    denied: { status: 404 },
    call: () => ({ url: `/api/videos/${video}/status`, params: { id: video } }),
  },

  // ── /api/quickfind ─────────────────────────────────────────────────────────────
  {
    // The five legacy roles search the programme; a later role has nothing to find (spec 172, F1-03) and is
    // answered 200 with the query blanked, not 403, so the shell's search box needs no case for it.
    file: "api/quickfind/route.ts",
    method: "GET",
    who: LEGACY,
    denied: { status: 200, json: { q: "", results: [] } },
    call: () => ({ url: "/api/quickfind?q=zzapimatrix" }),
  },
  ...stubs("api/quickfind/route.ts", ["POST", "PUT", "DELETE", "PATCH"], () => ({ url: "/api/quickfind" })),

  // ── /api/scorm ─────────────────────────────────────────────────────────────────
  {
    // Any signed-in role reaches it; which package a caller may launch is lib/scorm/store.ts (404 otherwise).
    file: "api/scorm/attempts/[id]/route.ts",
    method: "POST",
    who: ANY,
    call: () => ({ url: `/api/scorm/attempts/${ID}`, params: { id: ID }, ...asJson({}) }),
  },
  {
    file: "api/scorm/content/[id]/[...path]/route.ts",
    method: "GET",
    who: ANY,
    call: () => ({ url: `/api/scorm/content/${ID}/index.html`, params: { id: ID, path: ["index.html"] } }),
  },
  {
    file: "api/scorm/packages/route.ts",
    method: "POST",
    who: SUPER,
    call: () => ({ url: "/api/scorm/packages" }),
  },

  // ── /api/teach-back, /api/teaching ─────────────────────────────────────────────
  {
    file: "api/teach-back/[id]/review/route.ts",
    method: "POST",
    who: ["mentor", "observer", "programme_admin", "super_admin"],
    call: () => ({ url: `/api/teach-back/${ID}/review`, params: { id: ID }, ...asJson({}) }),
  },
  ...stubs("api/teach-back/[id]/review/route.ts", ["GET"], () => ({ url: `/api/teach-back/${ID}/review`, params: { id: ID } })),
  {
    // The teacher's own class: not even an administrator downloads a roster here.
    file: "api/teaching/sessions/[id]/roster/route.ts",
    method: "GET",
    who: TEACHER,
    call: () => ({ url: `/api/teaching/sessions/${ID}/roster`, params: { id: ID } }),
  },
  {
    file: "api/teaching/students/template/route.ts",
    method: "GET",
    who: TEACHER,
    call: () => ({ url: "/api/teaching/students/template" }),
  },
];

// ── execution ──────────────────────────────────────────────────────────────────

type Result = { status: number; location: string | null; json?: Record<string, unknown> };
const users = new Map<Role, { id: string; role: Role }>();
let f: Fixture;

const loadRoute = (file: string) => import(`../../apps/web/src/app/${file}`) as Promise<Record<string, unknown>>;

async function readResult(res: Response): Promise<Result> {
  const text = await res.text();
  let json: Record<string, unknown> | undefined;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // not JSON: a CSV, a redirect, an empty 204
  }
  return { status: res.status, location: res.headers.get("location"), json };
}

/** Run the real handler. notFound() and redirect() are thrown control flow in a route handler; Next turns them into responses. */
async function invoke(row: Row, who: Who): Promise<Result> {
  signIn(who === SIGNED_OUT ? null : users.get(who)!);
  const c = row.call(who);
  const req = new NextRequest(`http://app.test${c.url}`, {
    method: row.method,
    headers: { host: "app.test", "user-agent": "api-role-matrix", ...c.headers },
    ...(c.body === undefined ? {} : { body: c.body }),
  });
  const handler = (await loadRoute(row.file))[row.method] as (req: Request, ctx: { params: Promise<unknown> }) => Promise<Response>;
  try {
    return await readResult(await handler(req, { params: Promise.resolve(c.params ?? {}) }));
  } catch (err) {
    const digest = (err as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return { status: 404, location: null };
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT;")) return { status: 307, location: digest.split(";")[2]! };
    throw err;
  }
}

function matches(a: Answer, r: Result): boolean {
  return (
    ([] as number[]).concat(a.status as number | number[]).includes(r.status) &&
    (!a.location || a.location.test(r.location ?? "")) &&
    Object.entries(a.json ?? {}).every(([k, v]) => isDeepStrictEqual(r.json?.[k], v))
  );
}

const show = (r: Result) => `${r.status}${r.location ? ` -> ${r.location}` : ""}${typeof r.json?.error === "string" ? ` ${r.json.error}` : ""}`;
const showAnswer = (a: Answer) => `${[a.status].flat().join("|")}${a.location ? ` -> ${a.location}` : ""}${a.json ? ` ${JSON.stringify(a.json)}` : ""}`;

/** What should happen to `who`, and whether it did. */
async function judge(row: Row, who: Who, got: Result): Promise<{ expected: string; ok: boolean }> {
  if (row.who === "stub") return { expected: "405", ok: got.status === 405 };
  if (row.who === "public") return { expected: showAnswer(row.answers!), ok: matches(row.answers!, got) };
  const signedOut = row.signedOut ?? { status: 401 };
  const denied = row.denied ?? { status: 403 };
  const served = row.effect ? await row.effect(who) : false;
  if (who === SIGNED_OUT) {
    return { expected: showAnswer(signedOut) + (row.effect ? ", no effect" : ""), ok: matches(signedOut, got) && !served };
  }
  if (row.who.includes(who)) {
    const refused = [401, 403].includes(got.status) || matches(signedOut, got) || matches(denied, got);
    // With an effect, the answer is the same for everyone; the work done is the evidence.
    return { expected: "served" + (row.effect ? " (effect)" : ", not 401/403"), ok: row.effect ? served : !refused };
  }
  return { expected: showAnswer(denied), ok: matches(denied, got) && !served };
}

const label = (row: Row) =>
  `${row.method} /${row.file.replace(/\/route\.ts$/, "")}: ${
    row.who === "stub" ? "405 to everyone" : row.who === "public" ? "public" : row.who.length === ANY.length ? "any signed-in role" : row.who.join(", ")
  }`;

before(async () => {
  if (skip) return;
  sessionTag = tag("api-role-matrix");
  db = await connect();
  f = fixture(db, sessionTag);
  for (const role of ROLES_UNDER_TEST) {
    const id = await f.user(role, role);
    users.set(role, { id, role });
    f.defer(`DELETE FROM rate_limits WHERE key LIKE $1`, [`%:${id}`]);
    f.defer(`DELETE FROM form_drafts WHERE user_id = $1`, [id]);
  }
  const file = await f.row("files", {
    bucket: "videos-original",
    object_key: `test/${sessionTag}/generic`,
    mime_type: "video/mp4",
    kind: "video_original",
    status: "stored",
  });
  video = await f.row("video_submissions", { file_id: file, source: "direct", status: "queued", context_type: "generic" });
  const captions = JSON.stringify({ en: [{ start: 0, end: 1, text: "Invented" }] });
  captioned = await f.row("learning_media", { kind: "video", video_submission_id: video, title: sessionTag, rights_status: "approved", captions });
});

after(async () => {
  signIn(null);
  if (!skip) {
    await f?.cleanup();
    await db?.end().catch(() => undefined);
    await closeAppDb();
  }
});

// ── the checks ─────────────────────────────────────────────────────────────────

test("the roles are the six the app has, and every route file and exported method has exactly one row", { skip }, async () => {
  assert.deepEqual([...ROLES].sort(), [...ROLES_UNDER_TEST].sort(), "a role was added to ROLES: give it a column here");

  const files = readdirSync(APP, { recursive: true })
    .map((p) => String(p).replaceAll("\\", "/"))
    .filter((p) => /(^|\/)route\.(?:ts|tsx|js|mjs)$/.test(p))
    .sort();
  const found: string[] = [];
  for (const file of files) {
    const mod = await loadRoute(file);
    for (const method of METHODS) if (typeof mod[method] === "function") found.push(`${method} ${file}`);
  }
  const listed = EXPECTED.map((r) => `${r.method} ${r.file}`);

  assert.equal(new Set(listed).size, listed.length, "a route and method is listed twice");
  assert.deepEqual(found.filter((k) => !listed.includes(k)), [], "an exported handler has no row in EXPECTED: say who may call it");
  assert.deepEqual(listed.filter((k) => !found.includes(k)), [], "a row names a handler that no longer exists");
});

test("the public rows are exactly test_183's PUBLIC_BY_DESIGN", () => {
  const source = readFileSync(new URL("../governance/test_183_api_routes_authenticate.test.mjs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const block = /const PUBLIC_BY_DESIGN = \{([\s\S]*?)\n\};/.exec(source)?.[1];
  assert.ok(block, "could not find PUBLIC_BY_DESIGN in test_183: update this parser");
  const governance = [...block.matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]!).sort();
  const here = [...new Set(EXPECTED.filter((r) => r.who === "public").map((r) => r.file))].sort();
  assert.deepEqual(here, governance);
});

for (const row of EXPECTED) {
  test(label(row), { skip: row.skip ?? skip }, async () => {
    const grants: string[] = [];
    if (row.gate) {
      for (const { id } of users.values()) {
        grants.push(await f.row("section_gate_grants", { user_id: id, gate_slug: row.gate, expires_at: new Date(Date.now() + 3600_000) }));
      }
    }
    const wrong: Array<{ who: Who; expected: string; actual: string }> = [];
    try {
      for (const who of WHO) {
        const got = await invoke(row, who);
        const { expected, ok } = await judge(row, who, got);
        if (!ok) wrong.push({ who, expected, actual: show(got) });
      }
    } finally {
      if (grants.length > 0) await db.query(`DELETE FROM section_gate_grants WHERE id = ANY($1::uuid[])`, [grants]);
    }
    assert.deepEqual(wrong, []);
  });
}
