// Cross-origin requests to the mutating API routes, executed.
//
// The session cookie is SameSite=Lax, so a request from another SITE carries no
// session. A sibling subdomain of the organisation's domain is the same site,
// though, and these handlers accept form and text/plain bodies, so a page there
// could post to them with the viewer's session (production release audit
// SEC-WEB-04). Each one now refuses a browser request whose Origin is not ours,
// before it reads the session, as the upload routes already did. A request with
// no Origin header (a server-side client, curl) is unchanged.
//
// No database: the refusal comes before auth() and before any query.

import { test } from "node:test";
import assert from "node:assert/strict";
import { stubSupabaseServer } from "./_ui.js";

stubSupabaseServer();
// The route modules import @gml/db, whose pool is built at import time and
// needs a URL. No query runs, so a placeholder lets this file run without
// Postgres instead of failing.
process.env.DATABASE_URL ??= "postgres://unused:unused@127.0.0.1:1/unused";

const ID = "00000000-0000-4000-8000-000000000001";

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

const ROUTES: Array<{ name: string; load: () => Promise<Record<string, Handler>>; params: Record<string, string>; refused: number; method?: string }> = [
  { name: "teach-back review", load: () => import("../../apps/web/src/app/api/teach-back/[id]/review/route.ts") as never, params: { id: ID }, refused: 403 },
  { name: "notifications mark-read", load: () => import("../../apps/web/src/app/api/notifications/mark-read/route.ts") as never, params: {}, refused: 403 },
  { name: "helpdesk tickets", load: () => import("../../apps/web/src/app/api/helpdesk/tickets/route.ts") as never, params: {}, refused: 403 },
  // A fire-and-forget beacon: refused silently, as it answers a signed-out caller.
  { name: "client audit beacon", load: () => import("../../apps/web/src/app/api/audit/client/route.ts") as never, params: {}, refused: 204 },
  { name: "admin CSV import", load: () => import("../../apps/web/src/app/api/admin/data/[entity]/import/route.ts") as never, params: { entity: "students" }, refused: 403 },
  // Found by the release review: a bodyless POST rotated a gate and ended every grant.
  { name: "section gate rotate", load: () => import("../../apps/web/src/app/api/admin/gates/[slug]/rotate/route.ts") as never, params: { slug: "observation" }, refused: 403 },
  { name: "section gate share", load: () => import("../../apps/web/src/app/api/admin/gates/[slug]/share/route.ts") as never, params: { slug: "observation" }, refused: 403 },
  { name: "system settings", load: () => import("../../apps/web/src/app/api/admin/system-settings/route.ts") as never, params: {}, refused: 403, method: "PUT" },
  { name: "SCORM attempt", load: () => import("../../apps/web/src/app/api/scorm/attempts/[id]/route.ts") as never, params: { id: ID }, refused: 403 },
  { name: "resource-view beacon", load: () => import("../../apps/web/src/app/api/audit/resource-view/route.ts") as never, params: {}, refused: 204 },
  { name: "video event beacon", load: () => import("../../apps/web/src/app/api/videos/[id]/event/route.ts") as never, params: { id: ID }, refused: 204 },
];

for (const r of ROUTES) {
  test(`${r.name}: a ${r.method ?? "POST"} from another origin is refused before the session is read`, async () => {
    const method = r.method ?? "POST";
    const handler = (await r.load())[method]!;
    const req = new Request("http://app.test/api/x", {
      method,
      headers: { origin: "https://other.app.test", host: "app.test", "content-type": "text/plain" },
      body: "x",
    });
    const res = await handler(req, { params: Promise.resolve(r.params) });
    assert.equal(res.status, r.refused);
    if (r.refused === 403) assert.deepEqual(await res.json(), { error: "cross_origin" });
  });
}
