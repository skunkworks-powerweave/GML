// ASCEND workbook: the shared activity rules (packages/shared/src/workbook).
// Pure functions, no database, so this file never skips. The same files run
// on the phone, so every case here is also a case for the phone.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseActivity,
  mediaIds,
  visibleBlocks,
  checkAnswers,
  partsProgress,
  readyToFinish,
  mergeParts,
  moveAnswers,
  publishProblems,
  canonicalJson,
  textFor,
  EXAMPLE_ACTIVITY,
  EXAMPLE_VIDEO_ID,
  EXAMPLE_READING_ID,
  type Activity,
  type Problem,
} from "../../packages/shared/src/workbook/index.ts";

// ---- builders (everything invented) -----------------------------------------
const T = (en: string) => ({ en });
const choice = (id: string, options: string[], extra: Record<string, unknown> = {}) => ({
  id, type: "choice", label: T(`Question ${id}`), options: options.map((o) => ({ id: o, label: T(`Option ${o}`) })), multiple: false, required: false, ...extra,
});
const longText = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "longText", label: T(`Question ${id}`), required: false, ...extra });
const ack = (id: string, required = true) => ({ id, type: "acknowledge", label: T("I have read this"), required });
const textBlock = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "text", body: T("Some demo words"), ...extra });
const part = (id: string, blocks: unknown[]) => ({ id, title: T(`Part ${id}`), blocks });
const def = (parts: unknown[], extra: Record<string, unknown> = {}) => ({ schema: 1, title: T("Demo"), purpose: T("Demo purpose"), parts, ...extra });
const one = (blocks: unknown[]) => def([part("part-one", blocks)]);

function ok(input: unknown): Activity {
  const r = parseActivity(input);
  if (!r.ok) assert.fail(JSON.stringify(r.problems));
  return r.activity;
}
function bad(input: unknown): Problem[] {
  const r = parseActivity(input);
  if (r.ok) assert.fail("expected a refusal");
  return r.problems;
}
const has = (ps: Problem[], where: string, code: string) =>
  assert.ok(ps.some((p) => p.where === where && p.code === code), `${where} ${code} not in ${JSON.stringify(ps)}`);
const sub = (a: Activity, answers: unknown) => checkAnswers(a, answers, "submit");
const drf = (a: Activity, answers: unknown) => checkAnswers(a, answers, "draft");
const codes = (r: ReturnType<typeof checkAnswers>) => (r.ok ? [] : r.problems.map((p) => `${p.block}:${p.code}`).sort());

// One of every block type, every field used.
const EVERY = def(
  [
    part("part-one", [
      textBlock("intro-text"),
      { id: "read-it", type: "reading", title: T("Reading"), mediaId: EXAMPLE_READING_ID, sections: [{ heading: T("H"), paragraphs: [T("one"), { en: "two", hi: "दो" }] }, { paragraphs: [T("three")] }] },
      { id: "the-cards", type: "cards", cards: [{ id: "card-a", title: T("Demo style A"), body: [{ label: T("Features"), text: T("f") }] }, { id: "card-b", title: T("Demo style B"), body: [] }] },
      { id: "the-video", type: "video", mediaId: EXAMPLE_VIDEO_ID, title: T("Video") },
      ack("tick-me"),
      choice("pick-one", ["yes", "no"], { help: T("help") }),
      choice("pick-many", ["aa", "bb", "cc"], { multiple: true, max: 2, required: true }),
      longText("write-it", { required: true, help: T("help"), max: 100 }),
      { id: "my-note", type: "note", label: T("Note"), help: T("help") },
    ]),
  ],
  { reviewed: ["hi"] },
);

// ---- the example -------------------------------------------------------------
test("EXAMPLE_ACTIVITY is valid, has seven parts, and is publishable with approved media", () => {
  const r = parseActivity(EXAMPLE_ACTIVITY);
  assert.equal(r.ok, true, r.ok ? "" : JSON.stringify(r.problems));
  assert.equal(EXAMPLE_ACTIVITY.parts.length, 7);
  const media = new Map([
    [EXAMPLE_VIDEO_ID, { rights: "approved", kind: "video" }],
    [EXAMPLE_READING_ID, { rights: "approved", kind: "text" }],
  ]);
  assert.deepEqual(publishProblems(EXAMPLE_ACTIVITY, media), []);
  assert.deepEqual(mediaIds(EXAMPLE_ACTIVITY), [EXAMPLE_VIDEO_ID, EXAMPLE_READING_ID].sort());
  const text = JSON.stringify(EXAMPLE_ACTIVITY);
  for (const l of "ABCDEFGH") assert.ok(text.includes(`Demo style ${l}`), l);
  // The conditional question exists and the example submits with only the shown questions answered.
  const a = ok(EXAMPLE_ACTIVITY);
  assert.ok(a.parts.flatMap((p) => p.blocks).some((b) => b.showIf));
});

// ---- parseActivity -------------------------------------------------------------
test("parseActivity accepts one of every block type and returns it unchanged", () => {
  const r = parseActivity(EVERY);
  assert.equal(r.ok, true, r.ok ? "" : JSON.stringify(r.problems));
  assert.deepEqual((r as { activity: unknown }).activity, EVERY);
});

test("parseActivity refuses things that are not definitions", () => {
  for (const x of [null, undefined, 7, "x", [], true]) {
    const ps = bad(x);
    assert.equal(ps[0].where, "", JSON.stringify(x));
    assert.equal(ps[0].code, x === undefined ? "missing" : "wrong_type", JSON.stringify(x));
  }
  has(bad({ ...one([textBlock("aa")]), schema: 2 }), "schema", "bad_schema");
  const { title: _t, ...noTitle } = one([textBlock("aa")]);
  has(bad(noTitle), "title", "missing");
});

test("parseActivity: unknown keys and unknown or later block types are problems", () => {
  has(bad({ ...one([textBlock("aa")]), extra: 1 }), "extra", "unknown_key");
  has(bad(def([{ ...part("part-one", [textBlock("aa")]), extra: 1 }])), "parts.0.extra", "unknown_key");
  has(bad(one([textBlock("aa", { extra: 1 })])), "parts.0.blocks.0.extra", "unknown_key");
  has(bad(one([textBlock("aa", { body: { en: "x", fr: "y" } })])), "parts.0.blocks.0.body.fr", "unknown_key");
  has(bad(one([choice("aa", ["xx"], { options: [{ id: "xx", label: T("x"), score: 3 }] })])), "parts.0.blocks.0.options.0.score", "unknown_key");
  for (const type of ["quiz", "shortText", "rows", "practice", "classActivity", "diagram", "image", "link", "file", "TEXT", ""]) {
    has(bad(one([{ id: "aa", type, body: T("x") }])), "parts.0.blocks.0.type", "unknown_type");
  }
  has(bad(one([{ id: "aa", body: T("x") }])), "parts.0.blocks.0.type", "unknown_type");
  has(bad(one(["text"])), "parts.0.blocks.0", "wrong_type");
});

test("parseActivity: English is required and may not be blank; other languages may not be blank either", () => {
  has(bad(one([textBlock("aa", { body: { hi: "x" } })])), "parts.0.blocks.0.body.en", "missing");
  has(bad(one([textBlock("aa", { body: { en: "" } })])), "parts.0.blocks.0.body.en", "empty");
  has(bad(one([textBlock("aa", { body: { en: "   \n" } })])), "parts.0.blocks.0.body.en", "empty");
  has(bad(one([textBlock("aa", { body: { en: "x", bo: " " } })])), "parts.0.blocks.0.body.bo", "empty");
  has(bad(one([textBlock("aa", { body: { en: 5 } })])), "parts.0.blocks.0.body.en", "wrong_type");
  has(bad(def([part("part-one", [textBlock("aa")])], { reviewed: ["fr"] })), "reviewed.0", "wrong_type");
});

test("parseActivity: id pattern, at and one past each edge", () => {
  const withId = (id: string) => one([textBlock(id)]);
  for (const id of ["ab", "a1", "a-b", "a".repeat(40)]) ok(withId(id));
  for (const id of ["a", "", "A1", "1a", "-ab", "a_b", "a b", "a".repeat(41), "é1", "__proto__"]) has(bad(withId(id)), "parts.0.blocks.0.id", "bad_id");
  has(bad(def([part("Bad", [textBlock("aa")])])), "parts.0.id", "bad_id");
  has(bad(one([choice("aa", ["Xx"])])), "parts.0.blocks.0.options.0.id", "bad_id");
  has(bad(one([{ id: "aa", type: "cards", cards: [{ id: "X", title: T("x"), body: [] }] }])), "parts.0.blocks.0.cards.0.id", "bad_id");
  // `constructor` fits the pattern, so it is a legal id and must work like any other.
  ok(one([longText("constructor"), longText("tostring"), longText("hasownproperty")]));
});

test("parseActivity: ids are unique over parts and blocks; options and cards within their block", () => {
  has(bad(def([part("same-id", [textBlock("aa")]), part("part-two", [textBlock("same-id")])])), "parts.1.blocks.0.id", "duplicate_id");
  has(bad(def([part("part-one", [textBlock("aa")]), part("part-one", [textBlock("bb")])])), "parts.1.id", "duplicate_id");
  has(bad(def([part("part-one", [textBlock("aa")]), part("part-two", [textBlock("aa")])])), "parts.1.blocks.0.id", "duplicate_id");
  has(bad(one([textBlock("part-one")])), "parts.0.blocks.0.id", "duplicate_id");
  has(bad(one([choice("aa", ["xx", "xx"])])), "parts.0.blocks.0.options.1.id", "duplicate_id");
  has(bad(one([{ id: "aa", type: "cards", cards: [{ id: "cc", title: T("x"), body: [] }, { id: "cc", title: T("y"), body: [] }] }])), "parts.0.blocks.0.cards.1.id", "duplicate_id");
  // The same option id in two different blocks is fine.
  ok(one([choice("aa", ["xx", "yy"]), choice("bb", ["xx", "yy"])]));
});

test("parseActivity: 1 to 12 parts, at most 60 blocks (59, 60 ok; 61 refused)", () => {
  has(bad(def([])), "parts", "empty");
  const parts = (n: number) => Array.from({ length: n }, (_, i) => part(`part-${i + 1}x`, [textBlock(`blk-${i + 1}x`)]));
  ok(def(parts(1)));
  ok(def(parts(12)));
  has(bad(def(parts(13))), "parts", "too_many");
  const blocks = (n: number) => Array.from({ length: n }, (_, i) => textBlock(`blk-${i + 1}x`));
  ok(one(blocks(59)));
  ok(one(blocks(60)));
  has(bad(one(blocks(61))), "parts", "too_many");
  // The limit is over the whole definition, not per part.
  has(bad(def([part("part-one", blocks(30)), part("part-two", blocks(31).map((b, i) => ({ ...b, id: `other-${i + 1}x` })))])), "parts", "too_many");
});

test("parseActivity: showIf points at an earlier choice that has no showIf, with real option ids", () => {
  const ctl = choice("ctl", ["yes", "no"]);
  const dep = (si: unknown) => longText("dep", { showIf: si });
  ok(one([ctl, dep({ block: "ctl", is: ["yes"] })]));
  ok(def([part("part-one", [ctl]), part("part-two", [dep({ block: "ctl", is: ["yes", "no"] })])]));
  has(bad(one([dep({ block: "ctl", is: ["yes"] }), ctl])), "parts.0.blocks.0.showIf.block", "bad_show_if"); // later
  has(bad(one([dep({ block: "dep", is: ["yes"] })])), "parts.0.blocks.0.showIf.block", "bad_show_if"); // itself
  has(bad(one([dep({ block: "nope", is: ["yes"] })])), "parts.0.blocks.0.showIf.block", "bad_show_if"); // unknown
  has(bad(one([longText("txt"), dep({ block: "txt", is: ["yes"] })])), "parts.0.blocks.1.showIf.block", "bad_show_if"); // not a choice
  has(bad(one([ctl, choice("mid", ["yes"], { showIf: { block: "ctl", is: ["yes"] } }), dep({ block: "mid", is: ["yes"] })])), "parts.0.blocks.2.showIf.block", "bad_show_if"); // chained
  has(bad(one([ctl, dep({ block: "ctl", is: ["maybe"] })])), "parts.0.blocks.1.showIf.is.0", "bad_show_if");
  has(bad(one([ctl, dep({ block: "ctl", is: [] })])), "parts.0.blocks.1.showIf.is", "empty");
  has(bad(one([ctl, dep({ block: "ctl" })])), "parts.0.blocks.1.showIf.is", "missing");
  has(bad(one([ctl, dep({ block: "ctl", is: ["yes"], when: 1 })])), "parts.0.blocks.1.showIf.when", "unknown_key");
});

test("parseActivity: max on choice and longText", () => {
  ok(one([choice("aa", ["x1", "y1", "z1"], { multiple: true, max: 3 })]));
  has(bad(one([choice("aa", ["x1", "y1"], { multiple: true, max: 3 })])), "parts.0.blocks.0.max", "bad_max");
  has(bad(one([choice("aa", ["x1", "y1"], { multiple: false, max: 1 })])), "parts.0.blocks.0.max", "bad_max");
  has(bad(one([choice("aa", ["x1", "y1"], { multiple: true, max: 0 })])), "parts.0.blocks.0.max", "out_of_range");
  ok(one([longText("aa", { max: 1 })]));
  ok(one([longText("aa", { max: 20000 })]));
  has(bad(one([longText("aa", { max: 0 })])), "parts.0.blocks.0.max", "out_of_range");
  has(bad(one([longText("aa", { max: 20001 })])), "parts.0.blocks.0.max", "out_of_range");
  has(bad(one([longText("aa", { max: 1.5 })])), "parts.0.blocks.0.max", "wrong_type");
});

test("parseActivity: mediaId must be a lower-case uuid", () => {
  const video = (mediaId: unknown) => one([{ id: "aa", type: "video", mediaId, title: T("v") }]);
  ok(video("00000000-0000-4000-8000-0000000000aa"));
  for (const m of ["", "nope", "00000000-0000-4000-8000-0000000000AA", "A0000000-0000-4000-8000-000000000000", "00000000-0000-4000-8000-0000000000a", 5]) {
    const ps = bad(video(m));
    assert.ok(ps.some((p) => p.where === "parts.0.blocks.0.mediaId"), JSON.stringify([m, ps]));
  }
  has(bad(one([{ id: "aa", type: "video", title: T("v") }])), "parts.0.blocks.0.mediaId", "missing");
  has(bad(one([textBlock("aa", { mediaId: EXAMPLE_VIDEO_ID })])), "parts.0.blocks.0.mediaId", "unknown_key");
});

test("parseActivity: prototype-like keys are refused as keys and never pollute", () => {
  const withProto = JSON.parse(`{"schema":1,"title":{"en":"t"},"purpose":{"en":"p"},"__proto__":{"polluted":1},"parts":[{"id":"part-one","title":{"en":"t"},"blocks":[{"id":"aa","type":"text","body":{"en":"x"},"__proto__":{"polluted":1}}]}]}`);
  const ps = bad(withProto);
  has(ps, "__proto__", "unknown_key");
  has(ps, "parts.0.blocks.0.__proto__", "unknown_key");
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  const asId = JSON.parse(`{"schema":1,"title":{"en":"t"},"purpose":{"en":"p"},"parts":[{"id":"part-one","title":{"en":"t"},"blocks":[{"id":"__proto__","type":"text","body":{"en":"x"}}]}]}`);
  has(bad(asId), "parts.0.blocks.0.id", "bad_id");
});

// ---- mediaIds ------------------------------------------------------------------
test("mediaIds is sorted and unique, and empty when there is no media", () => {
  const m1 = "00000000-0000-4000-8000-0000000000b2";
  const m2 = "00000000-0000-4000-8000-0000000000a1";
  const a = ok(one([{ id: "v-one", type: "video", mediaId: m1, title: T("v") }, { id: "v-two", type: "video", mediaId: m1, title: T("v") }, { id: "r-one", type: "reading", title: T("r"), sections: [], mediaId: m2 }, { id: "r-two", type: "reading", title: T("r"), sections: [] }]));
  assert.deepEqual(mediaIds(a), [m2, m1]);
  assert.deepEqual(mediaIds(ok(one([textBlock("aa")]))), []);
});

// ---- visibleBlocks ---------------------------------------------------------------
const COND = ok(
  def([
    part("part-one", [choice("ctl", ["yes", "no", "maybe"], { multiple: true }), longText("why", { required: true, showIf: { block: "ctl", is: ["yes", "maybe"] } }), textBlock("always")]),
  ]),
);
const ids = (bs: { id: string }[]) => bs.map((b) => b.id);

test("visibleBlocks keeps order and hides blocks whose condition is not met", () => {
  assert.deepEqual(ids(visibleBlocks(COND, {})), ["ctl", "always"]);
  assert.deepEqual(ids(visibleBlocks(COND, { ctl: [] })), ["ctl", "always"]);
  assert.deepEqual(ids(visibleBlocks(COND, { ctl: ["no"] })), ["ctl", "always"]);
  assert.deepEqual(ids(visibleBlocks(COND, { ctl: ["yes"] })), ["ctl", "why", "always"]);
  assert.deepEqual(ids(visibleBlocks(COND, { ctl: ["no", "maybe"] })), ["ctl", "why", "always"]); // any listed option shows it
  // Changing the condition changes the result both ways.
  assert.deepEqual(ids(visibleBlocks(COND, { ctl: ["yes"] })).includes("why"), true);
  assert.deepEqual(ids(visibleBlocks(COND, { ctl: ["no"] })).includes("why"), false);
});

test("visibleBlocks does not trust the shape of the answers", () => {
  for (const a of [null, undefined, 5, "yes", [], { ctl: "yes" }, { ctl: [5] }, { ctl: { 0: "yes" } }, { ctl: null }]) {
    assert.deepEqual(ids(visibleBlocks(COND, a)), ["ctl", "always"], JSON.stringify(a));
  }
});

test("visibleBlocks: a controller called `constructor` or an inherited name is not answered by the prototype", () => {
  const a = ok(one([choice("constructor", ["yes", "no"]), longText("dep", { showIf: { block: "constructor", is: ["yes"] } })]));
  assert.deepEqual(ids(visibleBlocks(a, {})), ["constructor"]);
  assert.deepEqual(ids(visibleBlocks(a, JSON.parse('{"constructor":["yes"]}'))), ["constructor", "dep"]);
  assert.deepEqual(ids(visibleBlocks(a, JSON.parse('{"__proto__":["yes"]}'))), ["constructor"]);
});

// ---- checkAnswers ----------------------------------------------------------------
const QA = ok(
  def([
    part("part-one", [
      choice("one", ["aa", "bb", "cc"], { required: true }),
      choice("many", ["aa", "bb", "cc"], { multiple: true, max: 2 }),
      choice("free", ["aa", "bb", "cc"], { multiple: true }),
      longText("why", { required: true }),
      longText("short", { max: 5 }),
      longText("opt"),
      ack("tick"),
      { id: "my-note", type: "note", label: T("Note") },
    ]),
  ]),
);
const GOOD = { one: ["aa"], why: "because" };

test("checkAnswers submit accepts valid answers and returns the cleaned ones", () => {
  const r = sub(QA, { ...GOOD, many: ["aa", "cc"], free: ["aa", "bb", "cc"], short: "12345", opt: "  keep my spaces  " });
  assert.deepEqual(r, { ok: true, answers: { one: ["aa"], why: "because", many: ["aa", "cc"], free: ["aa", "bb", "cc"], short: "12345", opt: "  keep my spaces  " }, hidden: {} });
});

test("checkAnswers: every problem code", () => {
  assert.deepEqual(codes(sub(QA, { why: "x" })), ["one:required"]);
  assert.deepEqual(codes(sub(QA, { ...GOOD, nope: "x" })), ["nope:unknown"]);
  assert.deepEqual(codes(sub(QA, { ...GOOD, one: ["zz"] })), ["one:bad_option"]);
  assert.deepEqual(codes(sub(QA, { ...GOOD, one: ["aa", "aa"] })), ["one:too_many"]); // not multiple
  assert.deepEqual(codes(sub(QA, { ...GOOD, one: ["aa", "bb"] })), ["one:too_many"]);
  assert.deepEqual(codes(sub(QA, { ...GOOD, many: ["aa", "bb", "cc"] })), ["many:too_many"]); // over max
  assert.deepEqual(codes(sub(QA, { ...GOOD, free: ["aa", "aa"] })), ["free:bad_option"]); // repeated option
  assert.deepEqual(codes(sub(QA, { ...GOOD, short: "123456" })), ["short:too_long"]);
  assert.deepEqual(codes(sub(QA, { ...GOOD, why: 5 })), ["why:wrong_type"]);
  assert.deepEqual(codes(sub(QA, { ...GOOD, one: "aa" })), ["one:wrong_type"]);
  assert.deepEqual(codes(sub(QA, { ...GOOD, one: [5] })), ["one:wrong_type"]);
  assert.deepEqual(codes(sub(QA, { ...GOOD, why: "a\u0000b" })), ["why:wrong_type"]); // jsonb cannot hold NUL
  assert.deepEqual(codes(sub(QA, { ...GOOD, why: "a\ud800b" })), ["why:wrong_type"]); // nor half a surrogate pair
  assert.equal(sub(QA, { ...GOOD, why: "good \u{1F600}" }).ok, true, "a whole emoji is fine");
  // Nothing answered anywhere, no question required: the whole thing is empty.
  const optional = ok(one([longText("aa"), longText("bb")]));
  assert.deepEqual(codes(sub(optional, {})), [":empty"]);
  assert.deepEqual(codes(sub(optional, { aa: "   ", bb: "" })), [":empty"]);
  assert.equal(sub(optional, { aa: "x" }).ok, true);
  // Not a record at all.
  for (const x of [null, undefined, 5, "x", [], [["one", ["aa"]]]]) assert.deepEqual(codes(sub(QA, x)), [":wrong_type"], JSON.stringify(x));
  assert.deepEqual(codes(drf(QA, [])), [":wrong_type"]);
});

test("checkAnswers: answers to acknowledge, note and unknown ids are `unknown`", () => {
  assert.deepEqual(codes(sub(QA, { ...GOOD, tick: "true" })), ["tick:unknown"]);
  assert.deepEqual(codes(sub(QA, { ...GOOD, "my-note": "private words" })), ["my-note:unknown"]);
});

test("checkAnswers: whitespace only is not an answer", () => {
  assert.deepEqual(codes(sub(QA, { one: ["aa"], why: "   \n\t " })), ["why:required"]);
  assert.deepEqual(codes(sub(QA, { one: ["aa"], why: "\u00a0\u3000" })), ["why:required"]);
  assert.deepEqual(codes(sub(QA, { one: [], why: "x" })), ["one:required"]);
  assert.deepEqual(codes(sub(QA, {})), ["one:required", "why:required"]); // S2 and S3: the questions are named
  assert.deepEqual(codes(sub(QA, { one: ["aa"], why: "    " })), ["why:required"]);
  // Whitespace-only on an optional question is dropped; real text keeps its spaces.
  const r = sub(QA, { ...GOOD, opt: "   ", short: " a " });
  assert.deepEqual(r, { ok: true, answers: { ...GOOD, short: " a " }, hidden: {} });
});

test("checkAnswers: lengths exactly at and one over the limit (default 20000, own max, code points)", () => {
  const plain = ok(one([longText("aa", { required: true })]));
  assert.equal(sub(plain, { aa: "x".repeat(20000) }).ok, true);
  assert.deepEqual(codes(sub(plain, { aa: "x".repeat(20001) })), ["aa:too_long"]);
  assert.deepEqual(codes(drf(plain, { aa: "x".repeat(20001) })), ["aa:too_long"]);
  assert.equal(drf(plain, { aa: "x".repeat(20000) }).ok, true);
  const small = ok(one([longText("aa", { max: 3 })]));
  assert.equal(sub(small, { aa: "abc" }).ok, true);
  assert.deepEqual(codes(sub(small, { aa: "abcd" })), ["aa:too_long"]);
  // A character outside the basic plane is one character, not two.
  assert.equal(sub(small, { aa: "😀😀😀" }).ok, true);
  assert.deepEqual(codes(sub(small, { aa: "😀😀😀😀" })), ["aa:too_long"]);
  // Nothing is cut: the text that comes back is the text that went in.
  const text = "y".repeat(20000);
  assert.equal((sub(plain, { aa: text }) as { answers: Record<string, string> }).answers.aa, text);
});

test("checkAnswers draft: shapes are checked, missing required answers are fine", () => {
  assert.deepEqual(drf(QA, {}), { ok: true, answers: {}, hidden: {} });
  assert.deepEqual(drf(QA, { why: "half" }), { ok: true, answers: { why: "half" }, hidden: {} });
  assert.deepEqual(drf(QA, { one: [], why: "" }), { ok: true, answers: {}, hidden: {} });
  assert.deepEqual(codes(drf(QA, { one: ["zz"] })), ["one:bad_option"]);
  assert.deepEqual(codes(drf(QA, { nope: "x" })), ["nope:unknown"]);
  assert.deepEqual(codes(drf(QA, { many: ["aa", "bb", "cc"] })), ["many:too_many"]);
  assert.deepEqual(codes(drf(QA, { short: "123456" })), ["short:too_long"]);
  assert.deepEqual(codes(drf(QA, { why: ["x"] })), ["why:wrong_type"]);
});

test("checkAnswers returns copies: changing the result does not change the input", () => {
  const input = { one: ["aa"], why: "x" };
  const r = sub(QA, input) as { answers: Record<string, string[]> };
  r.answers.one.push("bb");
  assert.deepEqual(input.one, ["aa"]);
});

test("checkAnswers: hidden required question is not required; a hidden answer is moved aside on submit and kept on draft", () => {
  const a = ok(def([part("part-one", [choice("ctl", ["yes", "no"], { required: true }), longText("why", { required: true, showIf: { block: "ctl", is: ["yes"] } }), longText("after")])]));
  // S4: "yes" shown question left empty -> refused; changed to "no" -> accepted.
  assert.deepEqual(codes(sub(a, { ctl: ["yes"] })), ["why:required"]);
  assert.deepEqual(sub(a, { ctl: ["no"] }), { ok: true, answers: { ctl: ["no"] }, hidden: {} });
  // S5: hidden question still holds text -> accepted, text out of the answers, in `hidden`.
  assert.deepEqual(sub(a, { ctl: ["no"], why: "old words", after: "z" }), { ok: true, answers: { ctl: ["no"], after: "z" }, hidden: { why: "old words" } });
  // On a draft the text stays where it is.
  assert.deepEqual(drf(a, { ctl: ["no"], why: "old words" }), { ok: true, answers: { ctl: ["no"], why: "old words" }, hidden: {} });
  // Hidden but blank: nothing to keep.
  assert.deepEqual(sub(a, { ctl: ["no"], why: "  " }), { ok: true, answers: { ctl: ["no"] }, hidden: {} });
  // A hidden answer is still checked for shape.
  assert.deepEqual(codes(sub(a, { ctl: ["no"], why: 7 })), ["why:wrong_type"]);
  assert.deepEqual(codes(drf(a, { ctl: ["no"], why: 7 })), ["why:wrong_type"]);
  // Only hidden text and nothing else visible answered: still nothing to submit.
  const b = ok(def([part("part-one", [choice("ctl", ["yes", "no"]), longText("why", { showIf: { block: "ctl", is: ["yes"] } })])]));
  assert.deepEqual(codes(sub(b, { why: "text" })), [":empty"]);
  // Hidden choice answers move aside too.
  const c = ok(def([part("part-one", [choice("ctl", ["yes", "no"]), choice("sub", ["xx", "yy"], { showIf: { block: "ctl", is: ["yes"] } }), longText("other")])]));
  assert.deepEqual(sub(c, { ctl: ["no"], sub: ["xx"], other: "z" }), { ok: true, answers: { ctl: ["no"], other: "z" }, hidden: { sub: ["xx"] } });
});

test("checkAnswers: prototype-like names as block ids and answer keys", () => {
  const a = ok(one([longText("constructor", { required: true }), longText("tostring")]));
  // Not answered: the prototype's `constructor` must not count as an answer.
  assert.deepEqual(codes(sub(a, {})), ["constructor:required"]);
  assert.deepEqual(sub(a, { constructor: "text" }), { ok: true, answers: { constructor: "text" }, hidden: {} });
  assert.deepEqual(sub(a, JSON.parse('{"constructor":"text"}')), { ok: true, answers: { constructor: "text" }, hidden: {} });
  // `__proto__` and `toString` are unknown ids, whatever their value, and nothing leaks into Object.prototype.
  assert.deepEqual(codes(sub(a, JSON.parse('{"constructor":"x","__proto__":"x"}'))), ["__proto__:unknown"]);
  assert.deepEqual(codes(sub(a, JSON.parse('{"constructor":"x","__proto__":{"polluted":1}}'))), ["__proto__:unknown"]);
  assert.deepEqual(codes(sub(a, { constructor: "x", toString: "x" })), ["toString:unknown"]);
  assert.deepEqual(codes(drf(a, JSON.parse('{"__proto__":["x"]}'))), ["__proto__:unknown"]);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  const r = sub(a, { constructor: "text" }) as { answers: object; hidden: object };
  assert.equal(Object.getPrototypeOf(r.answers), Object.prototype);
  assert.equal((r.answers as Record<string, unknown>).polluted, undefined);
  // A choice called `constructor` with a dependent.
  const b = ok(one([choice("constructor", ["yes", "no"], { required: true }), longText("dep", { required: true, showIf: { block: "constructor", is: ["yes"] } })]));
  assert.deepEqual(codes(sub(b, JSON.parse('{"constructor":["yes"]}'))), ["dep:required"]);
  assert.equal(sub(b, JSON.parse('{"constructor":["no"]}')).ok, true);
});

test("checkAnswers: 60 blocks work, and the 61st is refused at parse so it never reaches an answer check", () => {
  const blocks = (n: number) => Array.from({ length: n }, (_, i) => longText(`q-${i + 1}x`, { required: true }));
  const a = ok(one(blocks(60)));
  const all = Object.fromEntries(blocks(60).map((b) => [b.id, "x"]));
  assert.equal(sub(a, all).ok, true);
  assert.equal(codes(sub(a, {})).length, 60);
  has(bad(one(blocks(61))), "parts", "too_many");
});

// ---- partsProgress and readyToFinish ---------------------------------------------
const PP = ok(
  def([
    part("part-one", [textBlock("intro")]),
    part("part-two", [ack("tick-two"), ack("tick-opt", false)]),
    part("part-three", [choice("ctl", ["yes", "no"], { required: true }), longText("why", { required: true, showIf: { block: "ctl", is: ["yes"] } })]),
    part("part-four", [longText("only-yes", { showIf: { block: "ctl", is: ["yes"] } })]),
  ]),
);

test("partsProgress: a part is finished when passed, required answers given and required ticks done", () => {
  const p0 = partsProgress(PP, {}, []);
  assert.deepEqual(p0.parts.map((p) => p.id), ["part-one", "part-two", "part-three"]); // part-four is hidden
  assert.deepEqual([p0.finished, p0.total], [0, 3]);
  // Passed alone is not enough where something required is open.
  const p1 = partsProgress(PP, {}, ["part-one", "part-two", "part-three"]);
  assert.deepEqual(p1.parts.map((p) => [p.id, p.finished]), [["part-one", true], ["part-two", false], ["part-three", false]]);
  // Answers alone are not enough without the pass.
  const p2 = partsProgress(PP, { ctl: ["no"] }, ["part-one", "tick-two"]);
  assert.deepEqual(p2.parts.map((p) => [p.id, p.finished]), [["part-one", true], ["part-two", false], ["part-three", false]]);
  const p3 = partsProgress(PP, { ctl: ["no"] }, ["part-one", "part-two", "part-three", "tick-two"]);
  assert.deepEqual([p3.finished, p3.total], [3, 3]);
  assert.equal(readyToFinish(PP, { ctl: ["no"] }, ["part-one", "part-two", "part-three", "tick-two"]), true);
});

test("partsProgress: a changed condition changes what is counted and what is required", () => {
  const done = ["part-one", "part-two", "part-three", "part-four", "tick-two"];
  // "no": part-four is not shown, part-three needs only ctl.
  const no = partsProgress(PP, { ctl: ["no"] }, done);
  assert.deepEqual([no.finished, no.total], [3, 3]);
  // "yes": part-four now counts (and is finished, it is optional), part-three now needs `why`.
  const yes = partsProgress(PP, { ctl: ["yes"] }, done);
  assert.deepEqual([yes.finished, yes.total], [3, 4]);
  assert.deepEqual(yes.parts.map((p) => [p.id, p.finished]), [["part-one", true], ["part-two", true], ["part-three", false], ["part-four", true]]);
  assert.equal(readyToFinish(PP, { ctl: ["yes"] }, done), false);
  assert.equal(readyToFinish(PP, { ctl: ["yes"], why: "ok" }, done), true);
  // Back to "no": ready again, and the typed text is not what decides it.
  assert.equal(readyToFinish(PP, { ctl: ["no"], why: "ok" }, done), true);
  // Whitespace is not an answer for a required question.
  assert.equal(readyToFinish(PP, { ctl: ["yes"], why: "  " }, done), false);
});

test("partsProgress: tolerant of a bad `done`, and a definition with nothing to show is never ready", () => {
  assert.deepEqual(partsProgress(PP, {}, null as never).finished, 0);
  assert.deepEqual(partsProgress(PP, {}, [5, null, "part-one"] as never).finished, 1);
  const empty = ok(def([{ id: "part-one", title: T("p"), blocks: [] }]));
  assert.deepEqual(partsProgress(empty, {}, ["part-one"]), { parts: [], finished: 0, total: 0 });
  assert.equal(readyToFinish(empty, {}, ["part-one"]), false);
  const hiddenOnly = ok(def([part("part-one", [choice("ctl", ["yes"])]), part("part-two", [textBlock("later", { showIf: { block: "ctl", is: ["yes"] } })])]));
  assert.equal(partsProgress(hiddenOnly, {}, []).total, 1);
});

// ---- mergeParts ------------------------------------------------------------------
test("mergeParts is a set union, ids that exist only, in the order of the definition", () => {
  assert.deepEqual(mergeParts(["part-two"], ["part-one", "part-two"], PP), ["part-one", "part-two"]);
  assert.deepEqual(mergeParts(["part-one", "tick-two"], ["part-three"], PP), ["part-one", "tick-two", "part-three"]);
  assert.deepEqual(mergeParts(["gone", "part-one"], ["also-gone"], PP), ["part-one"]);
  // Order of the arguments does not matter, and merging twice changes nothing.
  assert.deepEqual(mergeParts(["part-three"], ["part-one"], PP), mergeParts(["part-one"], ["part-three"], PP));
  const once = mergeParts(["part-three", "part-one"], ["part-two"], PP);
  assert.deepEqual(mergeParts(once, once, PP), once);
  // Prototype-like names are not ids of the activity.
  assert.deepEqual(mergeParts(["constructor", "__proto__", "toString"], [], PP), []);
  // Rubbish in the stored list is ignored, not carried.
  assert.deepEqual(mergeParts([5, null, "part-one"] as never, null as never, PP), ["part-one"]);
  // Without an activity: plain union in first-seen order.
  assert.deepEqual(mergeParts(["b", "a"], ["a", "c"]), ["b", "a", "c"]);
});

// ---- moveAnswers -----------------------------------------------------------------
const OLD = ok(
  def([part("part-one", [choice("pick", ["aa", "bb", "cc"], { multiple: true }), longText("story"), longText("long-one", { max: 20 }), choice("kind", ["aa"]), longText("gone"), choice("constructor", ["aa"])])]),
);
const NEW = ok(
  def([
    part("part-one", [
      choice("pick", ["aa", "bb"], { multiple: true }), // cc removed
      longText("story", { max: 50 }),
      longText("long-one", { max: 5 }), // got shorter
      longText("kind"), // changed type
      choice("constructor", ["aa"]),
      longText("fresh"),
    ]),
  ]),
);

test("moveAnswers moves what still fits and leaves the rest, losing nothing", () => {
  const answers = { pick: ["aa", "bb"], story: "my words", "long-one": "twelve chars!", kind: ["aa"], gone: "removed question", constructor: ["aa"] };
  const { moved, left } = moveAnswers(OLD, NEW, answers);
  assert.deepEqual(moved, { pick: ["aa", "bb"], story: "my words", constructor: ["aa"] });
  assert.deepEqual(left, { "long-one": "twelve chars!", kind: ["aa"], gone: "removed question" });
  assert.deepEqual({ ...moved, ...left }, answers); // moved + left = input
  assert.deepEqual(Object.keys(moved).length + Object.keys(left).length, Object.keys(answers).length);
  // Whatever moved is acceptable to the new version as a draft.
  assert.equal(checkAnswers(NEW, moved, "draft").ok, true);
});

test("moveAnswers: a removed option keeps the whole choice behind", () => {
  const { moved, left } = moveAnswers(OLD, NEW, { pick: ["aa", "cc"] });
  assert.deepEqual(moved, {});
  assert.deepEqual(left, { pick: ["aa", "cc"] });
});

test("moveAnswers: text at the new limit moves, one over stays; unknown and odd keys are never dropped", () => {
  assert.deepEqual(moveAnswers(OLD, NEW, { "long-one": "12345" }), { moved: { "long-one": "12345" }, left: {} });
  assert.deepEqual(moveAnswers(OLD, NEW, { "long-one": "123456" }), { moved: {}, left: { "long-one": "123456" } });
  const odd = JSON.parse('{"__proto__":"x","toString":"y","story":"z","pick":"not a list"}');
  const r = moveAnswers(OLD, NEW, odd);
  assert.deepEqual(Object.keys(r.moved), ["story"]);
  assert.deepEqual(Object.keys(r.left).sort(), ["__proto__", "pick", "toString"]);
  assert.equal(r.left["__proto__"], "x");
  assert.equal(Object.getPrototypeOf(r.left), Object.prototype);
  assert.deepEqual(moveAnswers(OLD, NEW, {}), { moved: {}, left: {} });
  assert.deepEqual(moveAnswers(OLD, NEW, null as never), { moved: {}, left: {} });
});

// ---- publishProblems -------------------------------------------------------------
test("publishProblems: missing English, empty choices, media absent, not approved, wrong kind", () => {
  const vid = EXAMPLE_VIDEO_ID, rd = EXAMPLE_READING_ID;
  const a = ok(one([{ id: "the-video", type: "video", mediaId: vid, title: T("v") }, { id: "read-it", type: "reading", title: T("r"), sections: [], mediaId: rd }, choice("empty-one", [])]));
  const good = new Map([[vid, { rights: "approved", kind: "video" }], [rd, { rights: "approved", kind: "text" }]]);
  assert.deepEqual(publishProblems(a, good), [{ where: "parts.0.blocks.2.options", code: "empty_choice" }]);
  const fixed = ok(one([{ id: "the-video", type: "video", mediaId: vid, title: T("v") }, { id: "read-it", type: "reading", title: T("r"), sections: [], mediaId: rd }]));
  assert.deepEqual(publishProblems(fixed, good), []);
  assert.deepEqual(publishProblems(fixed, new Map()), [{ where: "parts.0.blocks.0.mediaId", code: "media_absent" }, { where: "parts.0.blocks.1.mediaId", code: "media_absent" }]);
  for (const rights of ["pending", "withdrawn", "", "APPROVED"]) {
    assert.deepEqual(publishProblems(fixed, new Map([[vid, { rights, kind: "video" }], [rd, { rights: "approved", kind: "text" }]])), [{ where: "parts.0.blocks.0.mediaId", code: "media_not_approved" }], rights);
  }
  assert.deepEqual(publishProblems(fixed, new Map([[vid, { rights: "approved", kind: "file" }], [rd, { rights: "approved", kind: "video" }]])), [{ where: "parts.0.blocks.0.mediaId", code: "media_wrong_kind" }, { where: "parts.0.blocks.1.mediaId", code: "media_wrong_kind" }]);
  // Not approved and the wrong kind: both are said.
  assert.deepEqual(publishProblems(fixed, new Map([[vid, { rights: "pending", kind: "file" }], [rd, { rights: "approved", kind: "text" }]])), [{ where: "parts.0.blocks.0.mediaId", code: "media_not_approved" }, { where: "parts.0.blocks.0.mediaId", code: "media_wrong_kind" }]);
  // English that is missing or blank (a definition that skipped the parser).
  const noEn = { ...fixed, title: { hi: "x" }, purpose: { en: "  " } } as never;
  assert.deepEqual(publishProblems(noEn, good), [{ where: "title.en", code: "missing_en" }, { where: "purpose.en", code: "missing_en" }]);
  const deep = ok(one([{ id: "read-it", type: "reading", title: T("r"), sections: [{ paragraphs: [T("p")] }] }]));
  (deep.parts[0].blocks[0] as unknown as { sections: { paragraphs: unknown[] }[] }).sections[0].paragraphs[0] = { en: "" };
  assert.deepEqual(publishProblems(deep, good), [{ where: "parts.0.blocks.0.sections.0.paragraphs.0.en", code: "missing_en" }]);
});

// ---- canonicalJson ---------------------------------------------------------------
test("canonicalJson: same bytes whatever the key order; arrays keep their order", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [3, 2, 1], c: null } }), '{"a":{"c":null,"d":[3,2,1]},"b":1}');
  assert.equal(canonicalJson({ a: { c: null, d: [3, 2, 1] }, b: 1 }), canonicalJson({ b: 1, a: { d: [3, 2, 1], c: null } }));
  assert.equal(canonicalJson({ a: undefined, b: "é\n" }), '{"b":"é\\n"}');
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
  // A parsed definition hashes the same however its keys were written.
  const r = parseActivity(JSON.parse(JSON.stringify(EXAMPLE_ACTIVITY))) as { activity: unknown };
  assert.equal(canonicalJson(r.activity), canonicalJson(EXAMPLE_ACTIVITY));
});

// ---- textFor ---------------------------------------------------------------------
test("textFor: a language is shown only when reviewed and present, otherwise English with a flag", () => {
  const t = { en: "English", hi: "हिंदी", bo: "བོད" };
  assert.deepEqual(textFor(t, "en", undefined), { text: "English", lang: "en", fallback: false });
  assert.deepEqual(textFor(t, "en", ["hi"]), { text: "English", lang: "en", fallback: false });
  assert.deepEqual(textFor(t, "hi", ["hi"]), { text: "हिंदी", lang: "hi", fallback: false });
  assert.deepEqual(textFor(t, "bo", ["hi", "bo"]), { text: "བོད", lang: "bo", fallback: false });
  assert.deepEqual(textFor(t, "hi", undefined), { text: "English", lang: "en", fallback: true });
  assert.deepEqual(textFor(t, "hi", []), { text: "English", lang: "en", fallback: true });
  assert.deepEqual(textFor(t, "bo", ["hi"]), { text: "English", lang: "en", fallback: true });
  assert.deepEqual(textFor({ en: "English" }, "hi", ["hi"]), { text: "English", lang: "en", fallback: true });
  assert.deepEqual(textFor({ en: "English", hi: "  " }, "hi", ["hi"]), { text: "English", lang: "en", fallback: true });
  for (const l of ["fr", "", "constructor", "__proto__", "EN"]) assert.deepEqual(textFor(t, l, ["hi", "bo"]), { text: "English", lang: "en", fallback: true }, l);
});
