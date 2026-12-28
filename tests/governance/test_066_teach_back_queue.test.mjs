// Governance test for spec 066 — /rtt/teach-back expert-review queue.
// Asserts the route file exists, is a force-dynamic server component,
// queries video_submissions filtered to context_type='teach_back',
// joins teachers via users, renders the SM-7 Hindi-name conditional,
// renders the two terminal statuses with the GML colour mapping,
// and points the review form (Approve / Request changes) at
// /api/teach-back/[id]/review.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { message, readsKey } from "./_i18n.mjs";

const root = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const read = (p) => readFileSync(resolve(root, p), "utf8");

const PAGE_PATH = "apps/web/src/app/(authenticated)/rtt/teach-back/page.tsx";

test("spec 066 — teach-back queue route file exists", () => {
  assert.ok(existsSync(resolve(root, PAGE_PATH)), `${PAGE_PATH} must exist`);
});

test("spec 066 — page is a force-dynamic server component (no 'use client')", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /export const dynamic\s*=\s*"force-dynamic"/);
  assert.doesNotMatch(src, /^\s*"use client"/m);
});

test("spec 066 — imports db + drizzle helpers from the locked workspace packages", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /import\s+\{\s*db\s*\}\s+from\s+"@gml\/db"/);
  assert.match(src, /from\s+"@gml\/db\/schema"/);
  // drizzle helpers used for the join + ordering
  assert.match(src, /\beq\b/);
  assert.match(src, /\bdesc\(/);
});

test("spec 066 — queries video_submissions filtered to teach_back, joined to teachers + users", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /\bvideoSubmissions\b/);
  assert.match(src, /\bteachers\b/);
  assert.match(src, /\busers\b/);
  assert.match(src, /"teach_back"/);
  assert.match(src, /videoSubmissions\.contextType/);
  assert.match(src, /desc\(videoSubmissions\.createdAt\)/);
});

test("spec 066 — auth gate + role-based redirect to /login and /forbidden", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /from\s+"@\/auth"/);
  assert.match(src, /await\s+auth\(\)/);
  assert.match(src, /redirect\("\/login"\)/);
  assert.match(src, /redirect\("\/forbidden"\)/);
});

test("spec 066 — three filter pills (All / Pending review / Reviewed)", () => {
  const src = read(PAGE_PATH);
  // The pill labels are the rtt namespace's, read by key.
  for (const [key, words] of [
    ["common.all", "All"],
    ["teachBack.tabPending", "Pending review"],
    ["teachBack.tabReviewed", "Reviewed"],
  ]) {
    assert.ok(readsKey(src, key), `the ${words} pill reads rtt.${key}`);
    assert.equal(message(`rtt.${key}`), words);
  }
});

test("spec 066 — status chip colour mapping uses CSS variables (saffron + lichen)", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /var\(--saffron-soft\)/);
  // The words on the saffron chip are in --amber-text: --saffron on --saffron-soft is 2.2:1 and WCAG AA needs 4.5:1.
  assert.match(src, /var\(--amber-text\)/);
  assert.doesNotMatch(src, /ink: "var\(--saffron\)"/);
  assert.match(src, /var\(--lichen-soft\)/);
  assert.match(src, /var\(--lichen\)/);
  // and the two pill keys
  assert.match(src, /review_pending/);
  assert.match(src, /reviewed/);
});

test("spec 066 — Hindi name is rendered conditionally with the Devanagari font (SM-7)", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /var\(--deva\)/);
  // conditional render — never a phantom span when hindiName is null
  assert.match(src, /teacherHindi\s*\?/);
});

// The one "Mark reviewed" button became a decision (teaching-records design,
// 2026-09-28): Approve, or Request changes with written feedback, posted to
// the same route as decision=approved / decision=changes_requested.
test("spec 066 — the review form posts Approve / Request changes, with feedback, to /api/teach-back/[id]/review", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /\/api\/teach-back\/\$\{[^}]+\}\/review/);
  assert.match(src, /method="POST"/);
  // The buttons' labels are the rtt namespace's (read by key).
  for (const [key, words] of [
    ["teachBack.approve", "Approve"],
    ["teachBack.requestChanges", "Request changes"],
  ]) {
    assert.ok(readsKey(src, key), `the form's button reads rtt.${key}`);
    assert.equal(message(`rtt.${key}`), words);
  }
  assert.match(src, /name="decision"\s+value="approved"/);
  assert.match(src, /name="decision"\s+value="changes_requested"/);
  assert.match(src, /name="feedback"/);
});

test("spec 066 — right pane links to /videos/[id] (Tier-0 video player route)", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /\/videos\/\$\{selected\.id\}/);
  assert.ok(readsKey(src, "teachBack.viewVideo"), "the link reads rtt.teachBack.viewVideo");
  assert.equal(message("rtt.teachBack.viewVideo"), "View video");
});

test("spec 066 — inline style with CSS-variable tokens, no hardcoded hex", () => {
  const src = read(PAGE_PATH);
  assert.match(src, /var\(--ink-3\)/);
  assert.match(src, /var\(--serif\)/);
  assert.match(src, /var\(--paper-2\)/);
  assert.match(src, /var\(--line\)/);
  assert.doesNotMatch(src, /#[0-9a-fA-F]{6}/);
});

test("spec 066 — selection-via-searchParam pattern (no 'use client' state)", () => {
  const src = read(PAGE_PATH);
  // The brief asks for click-to-select; we implement it via ?id=
  assert.match(src, /searchParams/);
  assert.match(src, /sp\.id|searchParams\.id/);
  assert.match(src, /selectedId/);
});
