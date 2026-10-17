// A classroom session with videos attached cannot be deleted from the admin grid.
//
// ── THE DEFECT ───────────────────────────────────────────────────────────────
//
// video_submissions.context_id has no foreign key (it also points at cycles,
// meetings and teach-backs), so deleting a session succeeded and left every
// 'classroom_session' video attached to nothing: visible only to admins and the
// uploader, with no way to re-attach it. The delete warning is built from
// foreign keys only, so it said nothing either.
//
// ── WHAT IS EXECUTED ─────────────────────────────────────────────────────────
//
// The grid's real single and bulk delete actions as a programme_admin, against
// Postgres; the red banner is rendered by the real grid page.

import { test } from "node:test";
import assert from "node:assert/strict";
import "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { actAs, fixture, form, redirectOf } from "./_admin-fixture.js";

const skip = needsDatabase();
const actions = () =>
  import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");

test("a session with videos attached is not deleted, singly or in a batch; one without is", { skip }, async () => {
  const { deleteRowAction, bulkDeleteAction } = await actions();
  const { default: AdminGridPage } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");
  const { render, withAppRouter, decodeEntities, request } = await import("./_ui.js");
  await withClient(async (c) => {
    const t = tag("sess-video");
    const f = fixture(c, t);
    try {
      const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: t.slice(-12) });
      const klass = await f.row("classes", { school_id: school, grade: 4, stage: "Primary" });
      const subject = await f.row("subjects", { name: `Subj ${t}`, code: t.slice(-12) });
      const teacher = await f.row("teachers", { school_id: school, full_name: `Tea ${t}` });
      const owner = await f.user("teacher", "teacher");
      const admin = await f.user("programme_admin", "padmin");
      const session = (topic: string) =>
        f.row("sessions", {
          school_id: school,
          class_id: klass,
          subject_id: subject,
          teacher_id: teacher,
          scheduled_date: "2026-10-05",
          topic: `${topic} ${t}`,
        });
      const withVideos = await session("With videos");
      const elsewhere = await session("Other session");
      const plain = await session("Plain");
      const plain2 = await session("Plain 2");
      let n = 0;
      const video = async (contextType: string, contextId: string) => {
        const fileId = await f.row("files", {
          bucket: "videos-original",
          object_key: `test/${t}/${n++}.mp4`,
          mime_type: "video/mp4",
          kind: "video_original",
          status: "stored",
          owner_user_id: owner,
        });
        return f.row("video_submissions", {
          file_id: fileId,
          source: "direct",
          status: "queued",
          context_type: contextType,
          context_id: contextId,
          submitted_by_user_id: owner,
        });
      };
      await video("classroom_session", withVideos);
      await video("classroom_session", withVideos);
      // Neither of these is this session's video.
      await video("classroom_session", elsewhere);
      await video("generic", plain);
      actAs(admin, "programme_admin");

      const exists = async (...ids: string[]) =>
        (await c.query(`SELECT count(*)::int AS n FROM sessions WHERE id = ANY($1::uuid[])`, [ids])).rows[0].n as number;
      const videosOf = async (id: string) =>
        (await c.query(`SELECT count(*)::int AS n FROM video_submissions WHERE context_id = $1`, [id])).rows[0].n as number;

      // Single delete: refused with a reason, the session and its videos untouched.
      const where = await redirectOf(deleteRowAction(form({ entitySlug: "sessions", rowId: withVideos })));
      const query = new URL(where ?? "", "http://x").searchParams;
      assert.equal(query.get("error"), "locked", "deleting a session with videos must be refused with a reason");
      assert.equal(await exists(withVideos), 1);
      assert.equal(await videosOf(withVideos), 2);

      // The banner says how many, in the server's own words.
      request.cookies = { "gml-device": "desktop" };
      const html = await render(
        withAppRouter(
          await AdminGridPage({ params: Promise.resolve({ entity: "sessions" }), searchParams: Promise.resolve(Object.fromEntries(query)) }),
        ),
      );
      const banner = /data-testid="grid-error"[^>]*>([^<]*)</.exec(html);
      assert.match(decodeEntities(banner?.[1] ?? ""), /2 videos attached.*Move them to another session or remove them first/);

      // Bulk delete: one refused row refuses the whole batch.
      const bulk = await redirectOf(bulkDeleteAction(form({ entitySlug: "sessions", rowIds: [plain, withVideos] })));
      assert.match(bulk ?? "", /error=locked/, "a batch that includes it must be refused as a whole");
      assert.equal(await exists(plain, withVideos), 2, "nothing is deleted when the batch is refused");

      // A session with another session's video, or a non-session video, goes.
      assert.equal(await redirectOf(deleteRowAction(form({ entitySlug: "sessions", rowId: plain }))), null);
      assert.equal(await exists(plain), 0, "a session with no videos can be deleted");
      assert.equal(await redirectOf(bulkDeleteAction(form({ entitySlug: "sessions", rowIds: [plain2] }))), null);
      assert.equal(await exists(plain2), 0, "and in a batch");
      assert.equal(await exists(elsewhere), 1, "the other session is untouched");

      // Moved or removed, the videos no longer hold it.
      await c.query(`DELETE FROM video_submissions WHERE context_id = $1`, [withVideos]);
      assert.equal(await redirectOf(deleteRowAction(form({ entitySlug: "sessions", rowId: withVideos }))), null);
      assert.equal(await exists(withVideos), 0, "once the videos are gone the session can be deleted");
    } finally {
      await f.cleanup();
    }
  });
});
