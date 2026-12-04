// The Hindi and Bhoti strings the Goldenmile redesign adds are drafts until a
// qualified reviewer signs them off. docs/i18n-review/redesign-l10n-register.csv
// lists each one: its English, both drafts, where each draft came from, and its
// review status. This keeps the register and the shipped bundles in step:
//
//   - every row's key exists in en, hi and bo with exactly the register's text,
//     so what a reviewer approves is what users see;
//   - origins and statuses take only the agreed values, and a row marked
//     reviewed names its reviewer and date;
//   - every nav label the redesign's menus use is either in the register or one
//     of the existing keys reused for an exact match (the audit in the plan,
//     written down here so a new label cannot skip review).
//
// It does NOT require "reviewed": the register starts as drafts, and the
// multilingual release is gated on review separately (see
// docs/i18n-review/existing-strings-backlog.md, "Release gate").

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(resolve(root, p), "utf8");
const REGISTER = "docs/i18n-review/redesign-l10n-register.csv";
const COLUMNS = ["key", "file", "english", "hi_draft", "hi_origin", "bo_draft", "bo_origin", "screen", "glossary_terms", "hi_status", "bo_status", "reviewer", "review_date", "notes"];
const ORIGINS = new Set(["existing-key", "prototype-draft", "claude-draft", "glossary-latin"]);
const STATUSES = new Set(["draft-unreviewed", "changes-requested", "reviewed"]);

/** RFC 4180 rows: quoted fields may hold commas, quotes ("") and newlines. */
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** The whole bundle, as the app loads it: the top-level file plus one entry per namespace file. */
const bundle = (locale) => {
  const out = JSON.parse(read(`apps/web/src/i18n/locales/${locale}.json`));
  for (const f of readdirSync(resolve(root, `apps/web/src/i18n/locales/${locale}`))) {
    if (f.endsWith(".json")) out[f.slice(0, -5)] = JSON.parse(read(`apps/web/src/i18n/locales/${locale}/${f}`));
  }
  return out;
};
const at = (tree, key) => key.split(".").reduce((o, k) => (o == null ? undefined : o[k]), tree);

function register() {
  const [header, ...rows] = parseCsv(read(REGISTER));
  return { header, rows: rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""]))) };
}

test("the register has the agreed columns and at least the Phase 2 rows", () => {
  const { header, rows } = register();
  assert.deepEqual(header, COLUMNS);
  assert.ok(rows.length >= 14, `${rows.length} rows`);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, "one row per key");
});

test("every register row is what the bundles ship, in all three languages", () => {
  const en = bundle("en"), hi = bundle("hi"), bo = bundle("bo");
  for (const r of register().rows) {
    assert.equal(at(en, r.key), r.english, `${r.key}: en`);
    assert.equal(at(hi, r.key), r.hi_draft, `${r.key}: hi`);
    assert.equal(at(bo, r.key), r.bo_draft, `${r.key}: bo`);
  }
});

test("origins and statuses take the agreed values; a reviewed row names its reviewer and date", () => {
  for (const r of register().rows) {
    for (const lang of ["hi", "bo"]) {
      assert.ok(ORIGINS.has(r[`${lang}_origin`]), `${r.key}: ${lang}_origin "${r[`${lang}_origin`]}"`);
      assert.ok(STATUSES.has(r[`${lang}_status`]), `${r.key}: ${lang}_status "${r[`${lang}_status`]}"`);
      if (r[`${lang}_status`] === "reviewed") {
        assert.ok(r.reviewer.trim(), `${r.key}: ${lang} marked reviewed without a reviewer`);
        assert.match(r.review_date, /^\d{4}-\d{2}-\d{2}$/, `${r.key}: ${lang} marked reviewed without a date`);
      }
    }
    // A Latin-only draft is allowed only for a glossary code (RTT, CSV, ...).
    for (const lang of ["hi", "bo"]) {
      if (r[`${lang}_origin`] === "glossary-latin") assert.match(r.english, /^(RTT|TKT|TTT|CSV|PDF|SCORM|Q[1-4])$/, `${r.key}: ${lang}`);
    }
  }
});

// nav keys the redesigned menus reuse because their English and meaning match
// exactly (plan §7.4); every other label they use is a new key, in the register.
const REUSED = new Set([
  "approvals", "inbox", "mentorship", "myObservations", "schools", "uploads", "myPhase", "progress", "forms",
  "subjects", "outlines", "sessions", "resources", "studentAttendance", "teachers", "mentors", "pairings", "rtt",
  "attendanceMarking", "trainingAttendance", "studentProgress", "observation", "videos", "grading", "allTables",
  "audit", "gates", "primary",
]);

test("every nav label the redesigned menus use is reviewed-tracked or an exact reuse", () => {
  const nav = read("apps/web/src/config/nav.ts");
  const redesign = nav.slice(nav.indexOf("// ── The redesigned navigation"), nav.indexOf("const prefixOf"));
  const used = new Set([
    ...[...redesign.matchAll(/labelKey: "([^".]+)"/g)].map((m) => m[1]),
    ...[...redesign.matchAll(/labelKey: "nav\.([^"]+)"/g)].map((m) => m[1]),
  ]);
  // The sidebar's own controls.
  for (const m of read("apps/web/src/components/nav/Sidebar.tsx").matchAll(/tNav\("([^"]+)"\)/g)) used.add(m[1]);
  const registered = new Set(register().rows.map((r) => r.key));
  for (const key of used) {
    assert.ok(registered.has(`nav.${key}`) || REUSED.has(key), `nav.${key} is neither in the register nor an audited reuse`);
  }
});
