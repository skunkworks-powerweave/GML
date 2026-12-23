// Every signed-in page has a tour, every tour has a page, and every step has
// its words in the three languages.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TOURS, tourForPath } from "../../apps/web/src/lib/tour/registry";

const APP = resolve(fileURLToPath(import.meta.url), "..", "..", "..", "apps/web/src/app/(authenticated)");

function routes(dir: string, at = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routes(full, name.startsWith("(") ? at : `${at}/${name}`);
    return name === "page.tsx" ? [at || "/"] : [];
  });
}

test("every signed-in page has its own tour, and every tour has its page", () => {
  const pages = routes(APP);
  const missing = pages.filter((r) => tourForPath(r.replace(/\[[^\]]+\]/g, "x"))?.route !== r);
  assert.deepEqual(missing, [], "pages without a tour");
  assert.deepEqual(TOURS.filter((t) => !pages.includes(t.route)).map((t) => t.route), [], "tours for pages that do not exist");
  assert.equal(new Set(TOURS.map((t) => t.id)).size, TOURS.length, "tour ids are unique");
});

test("every step has a target and a heading and explanation in en, hi and bo", () => {
  for (const t of TOURS) {
    // Steps can differ by role; what counts is what one reader gets: one to seven.
    assert.ok(t.steps.length >= 1, `${t.id}: no steps`);
    for (const role of ["teacher", "member", "mentor", "observer", "programme_admin", "super_admin"] as const) {
      const seen = t.steps.filter((s) => !s.roles || s.roles.includes(role)).length;
      assert.ok(seen <= 7, `${t.id}: ${role} gets ${seen} steps`);
    }
    for (const s of t.steps) {
      assert.ok(s.target.trim(), `${t.id}: a step has no target`);
      for (const lang of ["en", "hi", "bo"] as const) {
        assert.ok(s[lang][0].trim() && s[lang][1].trim(), `${t.id}: empty ${lang} text`);
      }
    }
  }
});

// A tour skips a target that is not there without a word, so a renamed handle would go unseen.
test("every handle a workbook tour points at is on some page", () => {
  const SRC = resolve(APP, "..", "..");
  const source = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => readFileSync(join(SRC, f), "utf8"))
    .join("\n");
  const workbook = TOURS.filter((t) => /(^|\/)(learn|notes|workbook|cohort-workbook)(\/|$)/.test(t.route));
  assert.equal(workbook.length, 10);
  const missing = workbook.flatMap((t) =>
    t.steps.flatMap((s) => {
      // [data-x='y'] is data-x="y" in the page, [data-x] is data-x, #x is id="x".
      const handles = [
        ...[...s.target.matchAll(/\[(data-[a-z-]+)(?:='([^']*)')?\]/g)].map((m) => (m[2] === undefined ? m[1]! : `${m[1]}="${m[2]}"`)),
        ...[...s.target.matchAll(/#([a-z-]+)/g)].map((m) => `id="${m[1]}"`),
      ];
      return handles.filter((h) => !source.includes(h)).map((h) => `${t.id}: ${h}`);
    }),
  );
  assert.deepEqual(missing, []);
});

test("the longest fixed route wins over a variable one", () => {
  const tours = [
    { id: "a", route: "/observation/[cycleId]", steps: [] },
    { id: "b", route: "/observation/new", steps: [] },
  ];
  assert.equal(tourForPath("/observation/new", tours)?.id, "b");
  assert.equal(tourForPath("/observation/123", tours)?.id, "a");
  assert.equal(tourForPath("/observation", tours), null);
});
