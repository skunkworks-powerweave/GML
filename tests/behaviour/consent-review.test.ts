// Reviewing consent forms (spec 172, AS-05): /admin/programmes/consent and its
// action, against Postgres and an in-process Storage.
//
// Programme admins verify, reject with a reason, and record a withdrawal; only
// a super admin erases, after confirming, and an erased form is gone from
// storage and answers 410 while its row stays as the record. Every change is
// audited in its transaction; nobody else gets the page.
// Nobody verifies or rejects the form of the participant whose login is her own.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { stubSupabaseServer, request, render, withAppRouter, openingTags, attr } from "./_ui.js";
import { closeAppDb, signIn, outcome, form } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { startFakeStorage } from "./_storage.js";

stubSupabaseServer();
const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});
const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { createClient } = webRequire("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
const ASCEND = "00000000-0000-0000-0000-000000000102";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");

test("verify, reject with a reason, withdraw, and a super admin's erasure", { skip }, async () => {
  const page = await import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/page.tsx");
  const { consentAction } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/actions.ts");
  const { POST } = await import("../../apps/web/src/app/api/documents/route.ts");
  const { GET } = await import("../../apps/web/src/app/api/documents/[id]/route.ts");
  await withClient(async (c) => {
    const t = tag("consent-rev");
    const f = fixture(c, t);
    const storage = await startFakeStorage();
    try {
      request.supabaseAdmin = createClient(storage.url, "service-role-test-key", { auth: { persistSession: false, autoRefreshToken: false } });
      const dolmaUser = await f.user("member", "dolma");
      const pa = await f.user("programme_admin", "pa");
      const sa = await f.user("super_admin", "sa");
      const participant = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na", user_id: dolmaUser });
      // Her own hand-in is for a programme she is enrolled in (SEC-4).
      const cohort = await f.row("cohorts", { programme_id: ASCEND, code: `c${t.slice(-6)}`, label: `Review ${t}` });
      await f.row("programme_enrolments", { programme_id: ASCEND, cohort_id: cohort, ascend_participant_id: participant });
      f.defer(`DELETE FROM files WHERE id IN (SELECT file_id FROM consent_documents WHERE participant_id = $1)`, [participant]);
      f.defer(`UPDATE consent_documents SET supersedes_id = NULL WHERE participant_id = $1`, [participant]);
      f.defer(`DELETE FROM consent_documents WHERE participant_id = $1`, [participant]);
      // Hers names a programme (SEC-4); a general form (none) is filed by an admin.
      const handIn = async (programmeId: string | null, who: { id: string; role: string } = { id: dolmaUser, role: "member" }) => {
        signIn(who);
        const fd = new FormData();
        fd.set("purpose", "consent");
        fd.set("participantId", participant);
        if (programmeId) fd.set("programmeId", programmeId);
        fd.set("file", new Blob([PDF], { type: "application/pdf" }), "c.pdf");
        const res = await POST(new Request("http://app.test/api/documents", { method: "POST", body: fd, headers: { host: "app.test" } }));
        assert.equal(res.status, 201, await res.clone().text());
        return (await res.json()) as { consentId: string; fileId: string };
      };
      const act = async (who: { id: string; role: string }, fields: Record<string, string>) => {
        signIn(who);
        return outcome(() => consentAction(form(fields)));
      };
      const status = async (id: string) => (await c.query(`SELECT status, review_note, reviewed_by_user_id FROM consent_documents WHERE id = $1`, [id])).rows[0];
      const audited = async (id: string) => (await c.query(`SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY created_at`, [id])).rows.map((r) => r.action);
      const PAGE = "/admin/programmes/consent";

      const ascend = await handIn(ASCEND);
      const general = await handIn(null, { id: pa, role: "programme_admin" });
      signIn({ id: pa, role: "programme_admin" });
      const html = String(((await outcome(async () => render(withAppRouter(await page.default({ searchParams: Promise.resolve({}) }))))) as { value: unknown }).value);
      // Only hers: in a parallel run other files' consents wait in the same queue.
      const queued = new Set(openingTags(html, "li").map((tg) => attr(tg, "data-consent-id")).filter(Boolean));
      assert.ok(queued.has(ascend.consentId) && queued.has(general.consentId), "both wait for review");
      assert.ok(!html.includes('value="erased"'), "a programme admin is not offered erasure");

      assert.deepEqual(await act({ id: pa, role: "programme_admin" }, { consentId: ascend.consentId, change: "verified" }), { kind: "redirect", location: `${PAGE}?done=verified` });
      assert.equal((await status(ascend.consentId)).reviewed_by_user_id, pa);
      assert.deepEqual(await act({ id: pa, role: "programme_admin" }, { consentId: general.consentId, change: "rejected" }), { kind: "redirect", location: `${PAGE}?error=note_required` });
      assert.deepEqual(await act({ id: pa, role: "programme_admin" }, { consentId: general.consentId, change: "rejected", note: "Unsigned" }), { kind: "redirect", location: `${PAGE}?done=rejected` });
      assert.equal((await status(general.consentId)).review_note, "Unsigned");
      assert.deepEqual(await act({ id: pa, role: "programme_admin" }, { consentId: general.consentId, change: "verified" }), { kind: "redirect", location: `${PAGE}?error=state` }, "a rejected form is not verified later");

      assert.deepEqual(await act({ id: pa, role: "programme_admin" }, { consentId: ascend.consentId, change: "withdrawn" }), { kind: "redirect", location: `${PAGE}?done=withdrawn` });
      const again = await handIn(ASCEND); // withdrawn frees the current slot
      assert.equal((await status(again.consentId)).status, "received");

      assert.deepEqual(await act({ id: pa, role: "programme_admin" }, { consentId: again.consentId, change: "erased", confirm: "yes" }), { kind: "redirect", location: `${PAGE}?error=forbidden` });
      assert.deepEqual(await act({ id: sa, role: "super_admin" }, { consentId: again.consentId, change: "erased" }), { kind: "redirect", location: `${PAGE}?error=confirm` });
      const key = (await c.query(`SELECT object_key FROM files WHERE id = $1`, [again.fileId])).rows[0].object_key;
      assert.ok(storage.get("documents", key), "stored before");
      assert.deepEqual(await act({ id: sa, role: "super_admin" }, { consentId: again.consentId, change: "erased", confirm: "yes" }), { kind: "redirect", location: `${PAGE}?done=erased` });
      assert.equal(storage.get("documents", key), undefined, "the form is gone from storage");
      assert.equal((await status(again.consentId)).status, "erased");
      assert.ok((await c.query(`SELECT deleted_at FROM files WHERE id = $1`, [again.fileId])).rows[0].deleted_at);
      signIn({ id: dolmaUser, role: "member" });
      assert.equal((await GET(new Request("http://app.test/x"), { params: Promise.resolve({ id: again.fileId }) })).status, 410);

      assert.deepEqual(await audited(ascend.consentId), ["consent.uploaded", "consent.verified", "consent.withdrawn"]);
      assert.deepEqual(await audited(again.consentId), ["consent.uploaded", "consent.erased"]);
      assert.deepEqual(await act({ id: dolmaUser, role: "member" }, { consentId: general.consentId, change: "withdrawn" }), { kind: "redirect", location: "/forbidden" }, "the queue is admins' only");
    } finally {
      signIn(null);
      request.supabaseAdmin = undefined;
      await storage.close();
      await f.cleanup();
    }
  });
});

// SEC-7: plan E.8, no self-review. An admin who is also a participant verified her own form.
test("SEC-7: nobody verifies or rejects her own consent form (own_request), said in words on the page; another admin can; recording her own withdrawal is no review", { skip }, async () => {
  const page = await import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/page.tsx");
  const { consentAction } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/consent/actions.ts");
  const { changeConsent } = await import("../../apps/web/src/lib/documents.ts");
  const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
  await withClient(async (c) => {
    const t = tag("consent-self");
    const f = fixture(c, t);
    try {
      const pa = { id: await f.user("programme_admin", "pa"), role: "programme_admin" as const };
      const colleague = { id: await f.user("programme_admin", "pb"), role: "programme_admin" as const };
      const mine = await f.row("ascend_participants", { full_name: `Pema ${t}`, institution_kind: "na", user_id: pa.id });
      const hers = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" });
      const received = async (participant: string, n: number) =>
        f.row("consent_documents", {
          participant_id: participant,
          file_id: await f.row("files", { bucket: "documents", object_key: `consent/${t}/${n}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" }),
          status: "received",
        });
      const [ownForm, otherForm] = [await received(mine, 1), await received(hers, 2)];
      f.defer(`UPDATE consent_documents SET supersedes_id = NULL WHERE participant_id = ANY($1::uuid[])`, [[mine, hers]]);
      const status = async (id: string) => (await c.query(`SELECT status, reviewed_by_user_id FROM consent_documents WHERE id = $1`, [id])).rows[0] as { status: string; reviewed_by_user_id: string | null };
      const PAGE = "/admin/programmes/consent";
      const act = (who: { id: string; role: string }, fields: Record<string, string>) => {
        signIn(who);
        return outcome(() => consentAction(form(fields)));
      };

      // Verify and reject (with its reason) are refused on her own form, whoever the form's other party is.
      assert.deepEqual(await changeConsent(pa, ownForm, "verified", null), { ok: false, error: "own_request" });
      assert.deepEqual(await changeConsent(pa, ownForm, "rejected", "Unsigned"), { ok: false, error: "own_request" });
      assert.deepEqual(await act(pa, { consentId: ownForm, change: "verified" }), { kind: "redirect", location: `${PAGE}?error=own_request` });
      assert.deepEqual(await act(pa, { consentId: ownForm, change: "rejected", note: "Unsigned" }), { kind: "redirect", location: `${PAGE}?error=own_request` });
      assert.deepEqual(await status(ownForm), { status: "received", reviewed_by_user_id: null }, "nothing changed");
      assert.deepEqual(await changeConsent(pa, otherForm, "verified", null), { ok: true }, "another participant's form is hers to review");
      assert.equal((await status(otherForm)).reviewed_by_user_id, pa.id);

      // Another admin decides it.
      assert.deepEqual(await act(colleague, { consentId: ownForm, change: "verified" }), { kind: "redirect", location: `${PAGE}?done=verified` });
      assert.deepEqual(await status(ownForm), { status: "verified", reviewed_by_user_id: colleague.id });
      // Recording that she withdrew her own consent is her right, not a review.
      assert.deepEqual(await act(pa, { consentId: ownForm, change: "withdrawn" }), { kind: "redirect", location: `${PAGE}?done=withdrawn` });

      // The queue says it in her language.
      try {
        for (const locale of ["en", "hi", "bo"] as const) {
          request.locale = locale;
          signIn(pa);
          const r = await outcome(async () => render(withAppRouter(await page.default({ searchParams: Promise.resolve({ error: "own_request" }) }))));
          const said = ((loadMessages(locale) as any).admin.consent.error.own_request) as string;
          assert.ok(said.length > 0, locale);
          assert.ok(String((r as { value: unknown }).value).includes(said), `${locale}: the page shows the sentence`);
        }
      } finally {
        request.locale = "en";
      }
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});
