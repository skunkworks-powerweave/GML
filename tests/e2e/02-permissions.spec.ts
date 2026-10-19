// Role-by-role permissions in the browser: each demo person opens the pages and
// API routes of every area, and gets exactly what plan.md E.8 gives her role
// and duties. Signed out, everything sends her to sign in.
import { expect, test } from "@playwright/test";
import { outcomeOf, signIn, type Key } from "./support";

type Outcome = "shown" | "gated" | "forbidden" | "not_found";
const ADMIN_PAGES = ["/admin", "/admin/programmes", "/admin/programmes/reports", "/admin/programmes/consent", "/admin/users"];

/** Expected outcome per path; a path not listed for a person is not checked for her. */
const MATRIX: Record<Key, Record<string, Outcome>> = {
  superadmin: { ...admin("shown"), "/repo/teachers": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "shown" },
  progadmin: { ...admin("shown"), "/repo/teachers": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "shown" },
  tsering: { ...admin("forbidden"), "/repo/teachers": "shown", "/rtt": "shown", "/teaching": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/mentorship": "gated", "/observation": "gated" },
  anjali: { ...admin("forbidden"), "/repo/teachers": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/mentorship": "gated" },
  observer: { ...admin("forbidden"), "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/observation": "gated" },
  stanzin: { ...admin("forbidden"), ...legacy("forbidden"), "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden" },
  deachen: { ...admin("forbidden"), ...legacy("forbidden"), "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden" },
  karma: { ...admin("forbidden"), ...legacy("forbidden"), "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden" },
  tashi: { ...admin("forbidden"), ...legacy("forbidden"), "/training": "shown", "/programmes": "shown", "/programmes/assignments": "shown", "/attendance": "forbidden" },
  rinchen: { ...admin("forbidden"), "/teaching": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden" },
  padma: { ...admin("forbidden"), "/teaching": "shown", "/rtt": "shown", "/training": "shown", "/programmes": "shown", "/attendance": "forbidden" },
  iqbal: { ...admin("forbidden"), "/rtt": "shown", "/training": "shown", "/programmes": "not_found", "/attendance": "forbidden", "/mentorship": "gated" },
};
function admin(o: Outcome): Record<string, Outcome> {
  return Object.fromEntries(ADMIN_PAGES.map((p) => [p, o]));
}
/** The pre-spec-172 surfaces, which a member (trainer, volunteer, participant) never reaches. */
function legacy(o: Outcome): Record<string, Outcome> {
  return Object.fromEntries(["/repo/teachers", "/rtt", "/teaching", "/mentorship", "/observation", "/videos", "/uploads"].map((p) => [p, o]));
}

for (const [key, paths] of Object.entries(MATRIX) as Array<[Key, Record<string, Outcome>]>) {
  test(`${key}: each area is shown, gated, refused or not found as her role and duties allow`, async ({ page }) => {
    await signIn(page, key);
    const got: Record<string, string> = {};
    for (const path of Object.keys(paths)) got[path] = await outcomeOf(page, path);
    expect(got).toEqual(paths);

    // The API answers the same way: an admin export is the admins', nobody reads a document by guessing its id.
    const report = await page.request.get("/api/admin/programmes/reports");
    expect(report.status(), "programme report CSV").toBe(key === "superadmin" || key === "progadmin" ? 200 : 403);
    const doc = await page.request.get("/api/documents/00000000-0000-4000-8000-000000000000");
    expect(doc.status(), "an unknown document").toBe(404);
  });
}

test("signed out, every area sends the visitor to sign in and the API answers 401", async ({ page }) => {
  for (const path of [...ADMIN_PAGES, "/dashboard", "/training", "/programmes", "/rtt", "/attendance"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login/);
  }
  expect((await page.request.get("/api/admin/programmes/reports")).status()).toBe(401);
  expect((await page.request.get("/api/documents/00000000-0000-4000-8000-000000000000")).status()).toBe(401);
});
