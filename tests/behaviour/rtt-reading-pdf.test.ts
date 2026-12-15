// A reading can be a PDF (rtt_readings.file_key): uploaded from the readings form, served only to
// someone who may see the reading's subject, opened in the watermarked viewer.
//
//   - the form takes an upload through the existing route and stores a key of the shape the route
//     mints; a key of any other shape, or neither a PDF nor a link, is refused;
//   - /api/media/reading/[id] answers the exact bytes to a teacher whose scope includes the subject
//     (own place) and writes reading.pdf.view; a subject of another zone, an inactive subject (for a
//     teacher), a reading that is only a link, a reading of a missing id and a planted key of another
//     shape are all 404, and a member 403, an anonymous caller 401;
//   - an administrator may read an inactive subject's PDF;
//   - the viewer page needs the reading to belong to the subject in the URL, with the same scope;
//   - the subject page links the PDF to the viewer, not to storage.
//
// Executed against Postgres and an in-process Storage (./_storage.ts).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { stubSupabaseServer, request, render, withAppRouter, decodeEntities } from "./_ui.js";
import { closeAppDb, signIn, outcome } from "./_server-actions.js";
import { needsDatabase } from "./_harness.js";
import { form } from "./_admin-fixture.js";
import { startFakeStorage } from "./_storage.js";
import { rttWorld } from "./_rtt-world.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

const upload = () => import("../../apps/web/src/app/api/admin/data/[entity]/upload/route.ts");
const media = () => import("../../apps/web/src/app/api/media/reading/[id]/route.ts");
const viewer = () => import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/reading/[readingId]/page.tsx");
const subjectPage = () => import("../../apps/web/src/app/(authenticated)/rtt/subject/[id]/page.tsx");
const actions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");

async function post(file: Buffer): Promise<Response> {
  const fd = new FormData();
  fd.set("file", new Blob([file], { type: "application/pdf" }), "reading.pdf");
  const { POST } = await upload();
  return POST(new Request("http://app.test/api/admin/data/rtt-readings/upload?field=fileKey", { method: "POST", body: fd, headers: { host: "app.test" } }), {
    params: Promise.resolve({ entity: "rtt-readings" }),
  });
}
const get = async (id: string) => (await media()).GET(new Request(`http://app.test/api/media/reading/${id}`), { params: Promise.resolve({ id }) });

test("the form uploads a PDF and saves a reading with its key; other keys and no source are refused", { skip }, async () => {
  const { createRowAction } = await actions();
  const w = await rttWorld("rd-form");
  const storage = await startFakeStorage();
  try {
    request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
    const s = await w.subject({ zoneId: w.zoneId, name: `Subj ${w.T}` });
    signIn({ id: w.admin.id, role: "programme_admin" });
    const res = await post(PDF);
    assert.equal(res.status, 201, await res.clone().text());
    const { fileKey } = (await res.json()) as { fileKey: string };
    assert.match(fileKey, /^rtt-readings\/[0-9a-f-]{36}\.pdf$/);
    assert.deepEqual(storage.get("pdfs", fileKey)?.body, PDF);

    const base = { entitySlug: "rtt-readings", rttSubjectId: s, sequence: "1", title: `Handbook ${w.T}` };
    const made = (await createRowAction(undefined, form({ ...base, fileKey }))) as { ok?: boolean };
    assert.equal(made.ok, true, JSON.stringify(made));
    assert.equal((await w.c.query(`SELECT file_key FROM rtt_readings WHERE title = $1`, [`Handbook ${w.T}`])).rows[0].file_key, fileKey);

    for (const bad of ["resources/6f1e1c9a-0000-4000-8000-000000000000.pdf", "../etc/passwd.pdf", `${fileKey}/../x.pdf`, "rtt-readings/not-a-uuid.pdf"]) {
      const r = (await createRowAction(undefined, form({ ...base, title: `Bad ${w.T}`, fileKey: bad }))) as { ok?: boolean };
      assert.notEqual(r.ok, true, `key ${bad} must be refused`);
    }
    const none = (await createRowAction(undefined, form({ ...base, title: `None ${w.T}` }))) as { ok?: boolean };
    assert.notEqual(none.ok, true, "neither a PDF nor a link");
    assert.equal((await w.c.query(`SELECT count(*)::int AS n FROM rtt_readings WHERE title IN ($1, $2)`, [`Bad ${w.T}`, `None ${w.T}`])).rows[0].n, 0);
    // A link still works on its own.
    const link = (await createRowAction(undefined, form({ ...base, title: `Link ${w.T}`, externalUrl: "https://example.test/doc" }))) as { ok?: boolean };
    assert.equal(link.ok, true, JSON.stringify(link));
  } finally {
    signIn(null);
    request.supabaseAdmin = undefined;
    await storage.close();
    await w.cleanup();
  }
});

test("the reading route and the viewer page: own-place teacher reads; everything else out of scope is a 404", { skip }, async () => {
  const w = await rttWorld("rd-serve");
  const storage = await startFakeStorage();
  const key = (n: string) => `rtt-readings/${n}.pdf`;
  try {
    request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
    const mine = await w.subject({ zoneId: w.zoneId, name: `Mine ${w.T}` });
    const theirs = await w.subject({ zoneId: w.zone2Id, name: `Theirs ${w.T}` });
    const retired = await w.subject({ zoneId: w.zoneId, name: `Retired ${w.T}`, active: false });
    const inScope = await w.reading(mine, 1, `In scope ${w.T}`);
    const other = await w.reading(theirs, 1, `Other zone ${w.T}`);
    const old = await w.reading(retired, 1, `Retired reading ${w.T}`);
    const linkOnly = await w.reading(mine, 2, `Link only ${w.T}`);
    const planted = await w.reading(mine, 3, `Planted ${w.T}`);
    const ids = { inScope: "11111111-2222-4333-8444-555555555555", other: "11111111-2222-4333-8444-666666666666", old: "11111111-2222-4333-8444-777777777777" };
    for (const [row, k] of [[inScope, ids.inScope], [other, ids.other], [old, ids.old]] as const) {
      storage.put("pdfs", key(k), PDF, "application/pdf");
      await w.c.query(`UPDATE rtt_readings SET file_key = $2 WHERE id = $1`, [row, key(k)]);
    }
    // A key written some other way: the object exists, but its shape is not one the upload route mints.
    storage.put("pdfs", "resources/secret.pdf", PDF, "application/pdf");
    await w.c.query(`UPDATE rtt_readings SET file_key = 'resources/secret.pdf' WHERE id = $1`, [planted]);

    const as = (u: { id: string; role: string } | null) => signIn(u);
    as({ id: w.teacher.id, role: "teacher" });
    const ok = await get(inScope);
    assert.equal(ok.status, 200);
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), PDF);
    assert.equal(ok.headers.get("content-type"), "application/pdf");
    const audited = (await w.c.query(`SELECT entity_type, metadata FROM audit_log WHERE action = 'reading.pdf.view' AND entity_id = $1 AND user_id = $2`, [inScope, w.teacher.id])).rows;
    assert.equal(audited.length, 1, "one row per read");
    assert.equal(audited[0].entity_type, "rtt_reading");
    assert.deepEqual(audited[0].metadata, { subjectId: mine });

    for (const [label, id] of [["another zone", other], ["inactive subject", old], ["link only", linkOnly], ["planted key", planted], ["missing", "11111111-2222-4333-8444-000000000000"], ["malformed", "nope"]] as const) {
      assert.equal((await get(id)).status, 404, `${label} is 404 for a teacher`);
    }
    assert.equal((await w.c.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'reading.pdf.view' AND user_id = $1`, [w.teacher.id])).rows[0].n, 1, "refusals write nothing");

    as({ id: w.admin.id, role: "programme_admin" });
    assert.equal((await get(old)).status, 200, "an administrator may read an inactive subject's PDF");
    assert.equal((await get(other)).status, 200, "and any zone's");
    assert.equal((await get(planted)).status, 404, "but not a planted key");
    as({ id: w.mentor.id, role: "member" });
    assert.equal((await get(inScope)).status, 403);
    as(null);
    assert.equal((await get(inScope)).status, 401);

    // The viewer page: same scope, and the reading must be of the subject in the URL.
    const Viewer = await viewer();
    const open = async (u: { id: string; role: string } | null, subject: string, reading: string) => {
      signIn(u);
      return outcome(async () => render(withAppRouter(await Viewer.default({ params: Promise.resolve({ id: subject, readingId: reading }) }))));
    };
    const page = (await open({ id: w.teacher.id, role: "teacher" }, mine, inScope)) as { kind: string; value: string };
    assert.equal(page.kind, "returned", JSON.stringify(page).slice(0, 300));
    assert.ok(page.value.includes(`/api/media/reading/${inScope}`), "the viewer points at the scoped route");
    assert.ok(!page.value.includes("rtt-readings/"), "the storage key is not on the page");
    assert.match(text(page.value), /OBS-CONFIDENTIAL/);
    for (const [label, s, r] of [["reading of another subject", theirs, inScope], ["another zone", theirs, other], ["inactive", retired, old], ["link only", mine, linkOnly], ["planted", mine, planted]] as const) {
      assert.equal((await open({ id: w.teacher.id, role: "teacher" }, s, r)).kind, "notFound", label);
    }
    assert.equal((await open({ id: w.admin.id, role: "programme_admin" }, retired, old)).kind, "returned", "admin sees an inactive subject's PDF");
    assert.equal((await open(null, mine, inScope)).kind, "redirect");

    // The subject page links the PDF to the viewer, not to storage, and keeps a link reading as a link.
    await w.c.query(`UPDATE rtt_readings SET external_url = 'https://example.test/x' WHERE id = $1`, [linkOnly]);
    const Subject = await subjectPage();
    signIn({ id: w.teacher.id, role: "teacher" });
    const sub = (await outcome(async () => render(withAppRouter(await Subject.default({ params: Promise.resolve({ id: mine }), searchParams: Promise.resolve({}) }))))) as { kind: string; value: string };
    assert.equal(sub.kind, "returned", JSON.stringify(sub).slice(0, 300));
    assert.ok(sub.value.includes(`href="/rtt/subject/${mine}/reading/${inScope}"`));
    assert.ok(sub.value.includes('href="https://example.test/x"'));
    assert.ok(!sub.value.includes("rtt-readings/") && !sub.value.includes("resources/secret"), "no storage key on the subject page");
    assert.ok(!sub.value.includes(`/reading/${planted}"`), "a planted key gets no link");
  } finally {
    signIn(null);
    request.supabaseAdmin = undefined;
    await storage.close();
    await w.cleanup();
  }
});
