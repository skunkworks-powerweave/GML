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
  type Block,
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
  for (const type of ["quiz", "matrix", "TEXT", ""]) {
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

// ==== Phase 4 blocks (CONTRACT_PHASE4.md) =====================================================================
// A namespace import, so that a helper that is missing fails the test that needs it and no other.
import * as W from "../../packages/shared/src/workbook/index.ts";

const IMG = "00000000-0000-4000-8000-0000000000b1";
const PDF = "00000000-0000-4000-8000-0000000000b2";
const opt = (id: string) => ({ id, label: T(`Option ${id}`) });
const col = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: T(`Column ${id}`), ...extra });
const named = (id: string) => ({ id, label: T(`Row ${id}`) });
const many = <X>(n: number, make: (i: number) => X) => Array.from({ length: n }, (_, i) => make(i));
const table = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "rows", label: T(`Table ${id}`), columns: [col("who"), col("when", { max: 20 })], rows: [named("goals"), named("roles")], ...extra });
const slots = (id: string, n: number, extra: Record<string, unknown> = {}) => ({ id, type: "rows", label: T(`List ${id}`), columns: [col("way")], slots: n, ...extra });
const shortText = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "shortText", label: T(`Question ${id}`), required: false, ...extra });
const item = (id: string, extra: Record<string, unknown> = {}) => ({ id, prompt: T(`Prompt ${id}`), options: [opt("aa"), opt("bb")], ...extra });
const practice = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "practice", label: T("Practice"), items: [item("q1", { correct: ["aa"], explanation: T("Because") }), item("q2")], ...extra });
const step = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: T(`Step ${id}`), ...extra });
const role = (id: string) => ({ id, label: T(`Role ${id}`), text: T("What the role does") });
const classActivity = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "classActivity", title: T("In class"), steps: [step("one", { minutes: 5 }), step("two")], group: T("Pairs"), materials: T("Cards"), roles: [role("lead")], ...extra });
const levels = (...counts: number[]) => counts.map((n) => ({ boxes: many(n, (i) => T(`Box ${i}`)) }));
const diagram = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "diagram", title: T("Diagram"), levels: levels(1, 2), explanation: T("The top leads to two."), ...extra });
const image = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "image", mediaId: IMG, alt: T("A drawing"), caption: T("Caption"), ...extra });
const fileBlock = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "file", mediaId: PDF, title: T("Worksheet"), ...extra });
const link = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "link", url: "https://example.org/film?x=1#t", title: T("Film"), source: T("Example"), ...extra });
const upload = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: "upload", label: T("Your drawing"), help: T("Photo or PDF"), ...extra });
const grouped = (id: string, groups: unknown[]) => choice(id, ["aa", "bb", "cc"], { multiple: true, groups });
const group = (id: string, options: string[]) => ({ id, label: T(`Group ${id}`), options });
const wordList = (id: string, words = ["glad", "calm"]) => ({ id, label: T(`Family ${id}`), words: words.map(T) });
const noteWith = (words: unknown[]) => ({ id: "felt", type: "note", label: T("How did you feel?"), words });

const NEW_BLOCKS = def([
  part("part-one", [
    grouped("feel", [group("up", ["aa", "bb"]), group("down", ["cc"])]),
    noteWith([wordList("joy"), wordList("fear", ["worried"])]),
    shortText("short", { required: true, help: T("help"), max: 40 }),
    table("plan", { help: T("help"), minRows: 1 }),
    slots("ways", 4, { minRows: 0 }),
    practice("try-it", { help: T("help") }),
    classActivity("in-class"),
    diagram("shape"),
    image("drawing"),
    fileBlock("sheet"),
    link("film"),
    upload("photo"),
  ]),
]);

test("every Phase 4 block, grouped choices and word lists parse and are returned unchanged", () => {
  const r = parseActivity(NEW_BLOCKS);
  assert.equal(r.ok, true, r.ok ? "" : JSON.stringify(r.problems));
  assert.deepEqual((r as { activity: unknown }).activity, NEW_BLOCKS);
});

test("the limits of each new block are accepted at the edge and refused beyond it", () => {
  ok(
    one([
      shortText("aa", { max: 1000 }),
      table("bb", { columns: many(6, (i) => col(`col-${i}`, { max: 2000 })), rows: many(12, (i) => named(`row-${i}`)), minRows: 12 }),
      slots("cc", 15, { minRows: 15 }),
      practice("dd", { items: many(12, (i) => item(`item-${i}`)) }),
      diagram("ee", { levels: levels(6, 1, 1, 1, 1, 1, 1, 6) }),
    ]),
  );
  const cases: [string, unknown[], string, string][] = [
    ["a short answer of no characters", [shortText("aa", { max: 0 })], "0.max", "out_of_range"],
    ["a short answer over the ceiling", [shortText("aa", { max: 1001 })], "0.max", "out_of_range"],
    ["a short answer without required", [shortText("aa", { required: undefined })], "0.required", "missing"],
    ["no columns", [table("aa", { columns: [] })], "0.columns", "empty"],
    ["seven columns", [table("aa", { columns: many(7, (i) => col(`col-${i}`)) })], "0.columns", "too_many"],
    ["a column over the ceiling", [table("aa", { columns: [col("who", { max: 2001 })] })], "0.columns.0.max", "out_of_range"],
    ["no rows", [table("aa", { rows: [] })], "0.rows", "empty"],
    ["thirteen rows", [table("aa", { rows: many(13, (i) => named(`row-${i}`)) })], "0.rows", "too_many"],
    ["no slots", [slots("aa", 0)], "0.slots", "out_of_range"],
    ["sixteen slots", [slots("aa", 16)], "0.slots", "out_of_range"],
    ["half a slot", [slots("aa", 1.5)], "0.slots", "wrong_type"],
    ["neither rows nor slots", [table("aa", { rows: undefined })], "0.rows", "missing"],
    ["both rows and slots", [table("aa", { slots: 2 })], "0.slots", "rows_or_slots"],
    ["minRows below nothing", [table("aa", { minRows: -1 })], "0.minRows", "out_of_range"],
    ["minRows above the rows", [table("aa", { minRows: 3 })], "0.minRows", "out_of_range"],
    ["minRows above the slots", [slots("aa", 2, { minRows: 3 })], "0.minRows", "out_of_range"],
    ["a row id twice", [table("aa", { rows: [named("goals"), named("goals")] })], "0.rows.1.id", "duplicate_id"],
    ["a column id twice", [table("aa", { columns: [col("who"), col("who")] })], "0.columns.1.id", "duplicate_id"],
    ["a row id with a dot", [table("aa", { rows: [{ id: "a.b", label: T("x") }] })], "0.rows.0.id", "bad_id"],
    ["a column id with a dot", [table("aa", { columns: [{ id: "a.b", label: T("x") }] })], "0.columns.0.id", "bad_id"],
    ["no items", [practice("aa", { items: [] })], "0.items", "empty"],
    ["thirteen items", [practice("aa", { items: many(13, (i) => item(`item-${i}`)) })], "0.items", "too_many"],
    ["an item id twice", [practice("aa", { items: [item("q1"), item("q1")] })], "0.items.1.id", "duplicate_id"],
    ["an option twice in an item", [practice("aa", { items: [item("q1", { options: [opt("aa"), opt("aa")] })] })], "0.items.0.options.1.id", "duplicate_id"],
    ["an empty list of right answers", [practice("aa", { items: [item("q1", { correct: [] })] })], "0.items.0.correct", "empty"],
    ["a score on an item", [practice("aa", { items: [item("q1", { score: 1 })] })], "0.items.0.score", "unknown_key"],
    ["a step id twice", [classActivity("aa", { steps: [step("one"), step("one")] })], "0.steps.1.id", "duplicate_id"],
    ["a role id twice", [classActivity("aa", { roles: [role("lead"), role("lead")] })], "0.roles.1.id", "duplicate_id"],
    ["a step of no minutes", [classActivity("aa", { steps: [step("one", { minutes: 0 })] })], "0.steps.0.minutes", "out_of_range"],
    ["one level", [diagram("aa", { levels: levels(1) })], "0.levels", "out_of_range"],
    ["nine levels", [diagram("aa", { levels: levels(1, 1, 1, 1, 1, 1, 1, 1, 1) })], "0.levels", "too_many"],
    ["a level of no boxes", [diagram("aa", { levels: levels(1, 0) })], "0.levels.1.boxes", "empty"],
    ["seven boxes", [diagram("aa", { levels: levels(1, 7) })], "0.levels.1.boxes", "too_many"],
    ["a diagram with no words for it", [diagram("aa", { explanation: undefined })], "0.explanation", "missing"],
    ["a picture with no alt", [image("aa", { alt: undefined })], "0.alt", "missing"],
    ["an alt without English", [image("aa", { alt: { hi: "x" } })], "0.alt.en", "missing"],
    ["a media name that is no id", [fileBlock("aa", { mediaId: "@sheet" })], "0.mediaId", "bad_id"],
    ["a second upload", [upload("aa"), upload("bb")], "1.type", "too_many"],
    ["a required upload", [upload("aa", { required: true })], "0.required", "unknown_key"],
    ["an option in no group", [grouped("aa", [group("up", ["aa", "bb"])])], "0.groups", "missing"],
    ["an option in two groups", [grouped("aa", [group("up", ["aa", "bb"]), group("down", ["bb", "cc"])])], "0.groups.1.options.0", "duplicate_id"],
    ["a group with an option that is not there", [grouped("aa", [group("up", ["aa", "bb", "cc", "zz"])])], "0.groups.0.options.3", "bad_option"],
    ["a group id twice", [grouped("aa", [group("up", ["aa", "bb"]), group("up", ["cc"])])], "0.groups.1.id", "duplicate_id"],
    ["an empty group", [grouped("aa", [group("up", ["aa", "bb", "cc"]), group("down", [])])], "0.groups.1.options", "empty"],
    ["a word list id twice", [noteWith([wordList("joy"), wordList("joy")])], "0.words.1.id", "duplicate_id"],
    ["a word list with no words", [noteWith([wordList("joy", [])])], "0.words.0.words", "empty"],
  ];
  for (const [label, blocks, at, code] of cases) {
    const ps = bad(one(blocks));
    assert.ok(ps.some((p) => p.where === `parts.0.blocks.${at}` && p.code === code), `${label}: ${code} at ${at} not in ${JSON.stringify(ps)}`);
  }
});

test("a link is https with no user name or password in it, and nothing else", () => {
  const good = ["https://example.org", "https://www.youtube.com/watch?v=abc_123", "https://youtu.be/AbC-12", "https://example.org:8443/a/b?c=d&e=@f#g", "https://example.org/a@b", "HTTPS://EXAMPLE.ORG/x"];
  for (const url of good) ok(one([link("aa", { url })]));
  const refused = [
    "http://example.org", "javascript:alert(1)", "data:text/html,x", "//example.org", "example.org", "https://", "https:///x", "https:example.org",
    "https://user@example.org", "https://user:secret@example.org/x", "https://example.org@evil.example", "https://exa mple.org",
    "https://good.example\\@evil.example", "https://good.example\t.evil", " https://example.org", "https://example.org\n", "https://example.org/a b",
  ];
  for (const url of refused) has(bad(one([link("aa", { url })])), "parts.0.blocks.0.url", "wrong_type");
});

const FIELDS = () =>
  ok(
    one([
      choice("pick", ["yes", "no"], { required: true }),
      choice("some", ["aa", "bb", "cc"], { multiple: true }),
      longText("long"),
      shortText("short"),
      table("plan"),
      slots("ways", 2),
      textBlock("words"), practice("try-it"), classActivity("in-class"), diagram("shape"), image("drawing"), fileBlock("sheet"), link("film"), upload("photo"), ack("tick"),
      { id: "constructor", type: "note", label: T("Note") },
    ]),
  );

test("fieldsOf names every key an activity can be answered with, in order, with its limit and its way in words", () => {
  const fields = W.fieldsOf(FIELDS());
  assert.deepEqual(
    fields.map((f) => [f.key, f.block, f.part, f.type, f.required, f.max]),
    [
      ["pick", "pick", "part-one", "choice", true, 1],
      ["some", "some", "part-one", "choice", false, 3],
      ["long", "long", "part-one", "text", false, 20000],
      ["short", "short", "part-one", "text", false, 300],
      ["plan.goals.who", "plan", "part-one", "text", false, 500],
      ["plan.goals.when", "plan", "part-one", "text", false, 20],
      ["plan.roles.who", "plan", "part-one", "text", false, 500],
      ["plan.roles.when", "plan", "part-one", "text", false, 20],
      ["ways.r1.way", "ways", "part-one", "text", false, 500],
      ["ways.r2.way", "ways", "part-one", "text", false, 500],
    ],
  );
  assert.deepEqual(fields[5]!.labels, [T("Table plan"), T("Row goals"), T("Column when")]);
  assert.deepEqual(fields[9]!.labels.map((l) => l.en), ["List ways", "2", "Column way"]);
  assert.deepEqual([fields[1]!.multiple, fields[1]!.options!.map((o) => o.id)], [true, ["aa", "bb", "cc"]]);
  const a = FIELDS();
  assert.deepEqual(a.parts[0]!.blocks.filter(W.isQuestion).map((b) => b.id), ["pick", "some", "long", "short", "plan", "ways"]);
});

test("labelText joins the way in words, in a language only when every part of it has it", () => {
  assert.deepEqual(W.labelText([{ en: "Plan", hi: "योजना" }, { en: "1", hi: "1", bo: "1" }]), { en: "Plan – 1", hi: "योजना – 1" });
  assert.deepEqual(W.labelText([{ en: "Why?" }]), { en: "Why?" });
  const slot = W.fieldsOf(ok(one([{ ...slots("ways", 1), label: { en: "List", hi: "सूची" }, columns: [{ id: "way", label: { en: "Way", hi: "तरीक़ा" } }] }])))[0]!;
  assert.equal(W.labelText(slot.labels).hi, "सूची – 1 – तरीक़ा");
});

test("a table on a screen: the named rows all; of the numbered ones those up to the last used one and one empty one", () => {
  const [plan, ways] = ok(one([table("plan"), slots("ways", 4)])).parts[0]!.blocks as Extract<Block, { type: "rows" }>[];
  const named = W.tableRows(plan!, {}, true, 1);
  assert.deepEqual(named.rows.map((r) => [r.id, r.name?.en, r.number, r.cells.map((c) => c.key)]), [
    ["goals", "Row goals", undefined, ["plan.goals.who", "plan.goals.when"]],
    ["roles", "Row roles", undefined, ["plan.roles.who", "plan.roles.when"]],
  ]);
  assert.equal(named.more, null);
  const numbered = (answers: unknown, answering = true, opened = 1, kept?: (key: string) => boolean) => {
    const t = W.tableRows(ways!, answers, answering, opened, kept);
    return [t.rows.map((r) => r.number), t.more];
  };
  assert.deepEqual(numbered({}), [[1], 2]);
  assert.deepEqual(numbered({}, true, 2), [[1, 2], 3], "Add a row");
  assert.deepEqual(numbered({ "ways.r2.way": "x" }), [[1, 2, 3], 4], "a row with something in it, those before it, and one more");
  assert.deepEqual(numbered({ "ways.r4.way": "x" }), [[1, 2, 3, 4], null], "never more than the table has");
  assert.deepEqual(numbered({ "ways.r2.way": "  \n " }), [[1], 2], "blank text is not use");
  assert.deepEqual(numbered({}, true, 1, (key) => key === "ways.r2.way"), [[1, 2, 3], 4], "a cell with a saved or conflicting text beside it is use");
  assert.deepEqual(numbered({}, false), [[1], null], "to read: no empty row is offered");
  assert.deepEqual(numbered({ "ways.r2.way": "x" }, false, 4), [[1, 2], null]);
  for (const answers of [null, [], "ways.r3.way", JSON.parse('{"__proto__":{"ways.r3.way":"x"}}')]) assert.deepEqual(numbered(answers), [[1], 2]);
});

test("the check page's cards: a table of one column once with its rows; anything else one card for each answer", () => {
  const single = { id: "steps", type: "rows", label: T("Numbered"), columns: [{ id: "way", label: T("Way") }], rows: [{ id: "home", label: T("At home") }, { id: "work", label: T("At work") }] };
  const blocks = ok(one([single, slots("ways", 3), table("plan"), longText("why")])).parts[0]!.blocks;
  const seen = (answers: unknown) => W.checkCards(blocks, answers).map((c) => [c.key, c.block.id, c.title.en, c.lines.map((l) => [l.key, l.name?.en, l.number])]);
  assert.deepEqual(seen({ "steps.work.way": "x", "ways.r1.way": "y", "ways.r3.way": "z", "plan.goals.who": "p", why: "w" }), [
    ["steps", "steps", "Numbered", [["steps.work.way", "At work", undefined]]],
    ["ways", "ways", "List ways", [["ways.r1.way", undefined, 1], ["ways.r3.way", undefined, 3]]],
    ["plan.goals.who", "plan", "Table plan – Row goals – Column who", [["plan.goals.who", undefined, undefined]]],
    ["why", "why", "Question why", [["why", undefined, undefined]]],
  ]);
  assert.deepEqual(seen({}), [
    ["steps", "steps", "Numbered", [["steps", undefined, undefined]]],
    ["ways", "ways", "List ways", [["ways", undefined, undefined]]],
    ["plan", "plan", "Table plan", [["plan", undefined, undefined]]],
    ["why", "why", "Question why", [["why", undefined, undefined]]],
  ]);
});

test("cells: a key that is not of the activity is refused by name, whatever it looks like", () => {
  const a = FIELDS();
  const hostile = JSON.parse(
    '{"__proto__":"x","a.b":"x","a.b.c.d":"x","plan":"x","plan.goals":"x","plan.goals.who.more":"x","plan.nope.who":"x","plan.goals.nope":"x","ways.r3.way":"x","ways.r0.way":"x","ways.r01.way":"x","constructor.r1.way":"x","constructor":"x","toString":"x","try-it":"x","photo":"x","tick":"x","in-class":"x"}',
  ) as Record<string, unknown>;
  for (const mode of ["draft", "submit"] as const) {
    const r = checkAnswers(a, hostile, mode);
    assert.equal(r.ok, false);
    const unknown = codes(r).filter((c) => c.endsWith(":unknown"));
    assert.deepEqual(unknown, Object.keys(hostile).map((k) => `${k}:unknown`).sort(), mode);
  }
});

test("cells and short answers: their own limits, characters counted, nothing cut", () => {
  const a = FIELDS();
  const good = { "plan.goals.who": "a".repeat(500), "plan.goals.when": "😀".repeat(20), short: "b".repeat(300) };
  assert.deepEqual(drf(a, good), { ok: true, answers: good, hidden: {} });
  assert.deepEqual(codes(drf(a, { "plan.goals.who": "a".repeat(501), "plan.goals.when": "😀".repeat(21), short: "b".repeat(301) })), ["plan.goals.when:too_long", "plan.goals.who:too_long", "short:too_long"]);
  for (const v of [["x"], 1, null, { en: "x" }, "a\u0000b", "\ud800"]) assert.deepEqual(codes(drf(a, { "ways.r1.way": v })), ["ways.r1.way:wrong_type"], JSON.stringify(v));
});

test("submit: a table counts rows, not cells; too few is `required` on the table; a hidden table keeps its cells aside", () => {
  const a = ok(
    one([
      choice("pick", ["yes", "no"]),
      table("plan", { minRows: 2 }),
      slots("ways", 3, { minRows: 1, showIf: { block: "pick", is: ["yes"] } }),
    ]),
  );
  assert.deepEqual(codes(sub(a, {})), ["plan:required"]);
  assert.deepEqual(codes(sub(a, { "plan.goals.who": "x", "plan.goals.when": "y" })), ["plan:required"]);
  assert.deepEqual(codes(sub(a, { "plan.goals.who": "x", "plan.roles.who": "  " })), ["plan:required"]);
  const two = { "plan.goals.who": "x", "plan.roles.when": "y" };
  assert.deepEqual(sub(a, two), { ok: true, answers: two, hidden: {} });
  assert.deepEqual(sub(a, { ...two, pick: ["no"], "ways.r2.way": "kept" }), { ok: true, answers: { ...two, pick: ["no"] }, hidden: { "ways.r2.way": "kept" } });
  assert.deepEqual(codes(sub(a, { ...two, pick: ["yes"] })), ["ways:required"]);
  // A cell that is refused is not also missing.
  assert.deepEqual(codes(sub(a, { "plan.goals.who": "x", "plan.roles.when": "y".repeat(21) })), ["plan.roles.when:too_long"]);
  const none = ok(one([table("plan"), slots("ways", 2), shortText("short")]));
  assert.deepEqual(codes(sub(none, {})), [":empty"]);
  assert.deepEqual(codes(sub(ok(one([shortText("short", { required: true })])), { short: " " })), ["short:required"]);
});

test("progress: a part with a table is finished when minRows is reached; practice, class steps and the rest never hold it back", () => {
  const a = ok(
    def([
      part("part-one", [table("plan", { minRows: 2 }), shortText("short", { required: true })]),
      part("part-two", [practice("try-it"), classActivity("in-class"), diagram("shape"), image("drawing"), fileBlock("sheet"), link("film"), upload("photo"), slots("ways", 2)]),
    ]),
  );
  const passed = ["part-one", "part-two"];
  const finished = (answers: unknown) => partsProgress(a, answers, passed).parts.map((p) => p.finished);
  assert.deepEqual(finished({}), [false, true]);
  assert.deepEqual(finished({ short: "x", "plan.goals.who": "x", "plan.goals.when": "y" }), [false, true]);
  assert.deepEqual(finished({ short: "x", "plan.goals.who": "x", "plan.roles.who": "y" }), [true, true]);
  assert.deepEqual(finished({ "plan.goals.who": "x", "plan.roles.who": "y" }), [false, true]);
  assert.equal(readyToFinish(a, { short: "x", "plan.goals.who": "x", "plan.roles.who": "y" }, passed), true);
});

test("moving: a cell moves when the new version has its row and column; everything else is left, nothing lost", () => {
  const from = ok(one([table("plan"), slots("ways", 3), shortText("short"), shortText("turns"), longText("shrinks")]));
  const to = ok(
    one([
      table("plan", { columns: [col("who", { max: 4 })], rows: [named("goals"), named("vision")] }),
      slots("ways", 2),
      shortText("short"),
      longText("turns"),
      shortText("shrinks"),
    ]),
  );
  const answers = {
    "plan.goals.who": "four", "plan.goals.when": "gone column", "plan.roles.who": "gone row", "ways.r2.way": "stays", "ways.r3.way": "gone slot",
    short: "stays", turns: "another kind now", shrinks: "another kind too",
  };
  const { moved, left } = moveAnswers(from, to, answers);
  assert.deepEqual(moved, { "plan.goals.who": "four", "ways.r2.way": "stays", short: "stays" });
  assert.deepEqual({ ...moved, ...left }, answers);
  assert.deepEqual(moveAnswers(from, to, { "plan.goals.who": "five!" }), { moved: {}, left: { "plan.goals.who": "five!" } });
});

test("answerLines: one line for each question; a table only its filled cells, or itself once when it has none", () => {
  const a = FIELDS();
  const lines = W.answerLines(a.parts[0]!.blocks, { "plan.roles.who": "x", "plan.goals.who": " " });
  assert.deepEqual(lines.map((l) => [l.key, l.block.id]), [["pick", "pick"], ["some", "some"], ["long", "long"], ["short", "short"], ["plan.roles.who", "plan"], ["ways", "ways"]]);
  assert.deepEqual(lines.at(-1)!.labels, [T("List ways")]);
});

test("publishProblems: pictures and PDFs are approved media of kind file with their content type; practice names real options", () => {
  const a = ok(one([image("drawing"), fileBlock("sheet")]));
  const media = (img: Record<string, unknown> = {}, pdf: Record<string, unknown> = {}) =>
    new Map([
      [IMG, { rights: "approved", kind: "file", mimeType: "image/png", ...img }],
      [PDF, { rights: "approved", kind: "file", mimeType: "application/pdf", ...pdf }],
    ]);
  const wrong = (n: number) => [{ where: `parts.0.blocks.${n}.mediaId`, code: "media_wrong_kind" }];
  assert.deepEqual(publishProblems(a, media()), []);
  assert.deepEqual(publishProblems(a, media({ mimeType: "image/jpeg" })), []);
  for (const mimeType of ["application/pdf", "image/svg+xml", "text/html", "", null, undefined]) assert.deepEqual(publishProblems(a, media({ mimeType })), wrong(0), String(mimeType));
  assert.deepEqual(publishProblems(a, media({ kind: "text" })), wrong(0));
  assert.deepEqual(publishProblems(a, media({}, { mimeType: "image/png" })), wrong(1));
  assert.deepEqual(publishProblems(a, media({ rights: "pending" })), [{ where: "parts.0.blocks.0.mediaId", code: "media_not_approved" }]);
  assert.deepEqual(publishProblems(a, new Map()).map((p) => p.code), ["media_absent", "media_absent"]);
  assert.deepEqual(mediaIds(a), [IMG, PDF]);

  const p = ok(one([practice("try-it", { items: [item("q1", { correct: ["aa", "zz"] }), item("q2", { options: [] })] })]));
  assert.deepEqual(publishProblems(p, new Map()), [
    { where: "parts.0.blocks.0.items.0.correct.1", code: "bad_option" },
    { where: "parts.0.blocks.0.items.1.options", code: "empty_choice" },
  ]);

  const d = ok(one([diagram("shape"), image("drawing")]));
  const blocks = d.parts[0]!.blocks as unknown as { levels?: { boxes: unknown[] }[]; explanation?: unknown; alt?: unknown }[];
  blocks[0]!.levels![0]!.boxes[0] = { en: "" };
  blocks[0]!.explanation = { en: " " };
  blocks[1]!.alt = { hi: "x" };
  assert.deepEqual(publishProblems(d, media()).map((x) => x.where), ["parts.0.blocks.0.levels.0.boxes.0.en", "parts.0.blocks.0.explanation.en", "parts.0.blocks.1.alt.en"]);
});

// ---- the property: no text is ever lost -------------------------------------------------------------------------

type Known = { kind: "text" | "choice"; max: number; limit: number; options: string[] };
type Made = { id: string; type: string; showIf?: { block: string; is: string[] }; required?: boolean; minRows?: number; keys: [string, Known][] };

/** A seeded generator, so that a failing run can be run again. */
function random(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const chance = (p: number) => next() < p;
  const pick = <X>(xs: readonly X[]) => xs[int(0, xs.length - 1)]!;
  return { int, chance, pick };
}
type Random = ReturnType<typeof random>;

/** A random activity, and beside it what it can be answered with, worked out here and not by the code under test. */
function randomActivity(r: Random) {
  const made: Made[] = [];
  const blocks: Record<string, unknown>[] = [];
  const controllers: { id: string; options: string[] }[] = [];
  const n = r.int(1, 8);
  for (let i = 0; i < n; i++) {
    const id = `b-${i}`;
    const showIf = controllers.length && r.chance(0.5) ? (() => { const c = r.pick(controllers); return { block: c.id, is: c.options.filter((_, k) => k === 0 || r.chance(0.5)) }; })() : undefined;
    const type = r.pick(["choice", "longText", "shortText", "rows", "slots", "practice", "text", "note"]);
    const more = showIf ? { showIf } : {};
    if (type === "choice") {
      const options = many(r.int(2, 4), (k) => `o-${k}`);
      const multiple = r.chance(0.5);
      const max = multiple && r.chance(0.5) ? r.int(1, options.length) : undefined;
      const required = r.chance(0.3);
      blocks.push(choice(id, options, { ...more, multiple, required, ...(max ? { max } : {}) }));
      made.push({ id, type, showIf, required, keys: [[id, { kind: "choice", max: 0, limit: multiple ? (max ?? options.length) : 1, options }]] });
      if (!showIf) controllers.push({ id, options });
    } else if (type === "longText" || type === "shortText") {
      const max = r.chance(0.6) ? r.int(1, 12) : undefined;
      const required = r.chance(0.3);
      blocks.push({ ...(type === "longText" ? longText(id) : shortText(id)), ...more, required, ...(max ? { max } : {}) });
      made.push({ id, type, showIf, required, keys: [[id, { kind: "text", max: max ?? (type === "longText" ? 20000 : 300), limit: 0, options: [] }]] });
    } else if (type === "rows" || type === "slots") {
      const columns = many(r.int(1, 3), (k) => col(`c-${k}`, r.chance(0.5) ? { max: r.int(1, 12) } : {}));
      const count = r.int(1, 4);
      const rowIds = many(count, (k) => (type === "rows" ? `row-${k}` : `r${k + 1}`));
      const minRows = r.chance(0.5) ? 0 : r.int(1, count);
      const shape = type === "rows" ? { rows: rowIds.map(named) } : { rows: undefined, slots: count };
      blocks.push({ ...table(id), ...shape, ...more, columns, minRows });
      const keys = rowIds.flatMap((row) => columns.map((c): [string, Known] => [`${id}.${row}.${c.id}`, { kind: "text", max: (c as { max?: number }).max ?? 500, limit: 0, options: [] }]));
      made.push({ id, type: "rows", showIf, minRows, keys });
    } else {
      blocks.push(type === "practice" ? { ...practice(id), ...more } : type === "text" ? textBlock(id, more) : { id, type: "note", label: T("Note"), ...more });
      made.push({ id, type, showIf, keys: [] });
    }
  }
  return { activity: ok(one(JSON.parse(JSON.stringify(blocks)))), made, known: new Map(made.flatMap((b) => b.keys)) };
}

function randomAnswers(r: Random, { made, known }: ReturnType<typeof randomActivity>): Record<string, unknown> {
  const entries: [string, unknown][] = [];
  for (const [key, k] of known) {
    if (!r.chance(0.7)) continue;
    const good = r.chance(0.96);
    let v: unknown;
    if (k.kind === "text") v = good ? r.pick(["", "  ", "a", "text", "my words"]).slice(0, k.max) : r.pick<unknown>(["x".repeat(k.max + 1), 7, ["a"], null, "a\u0000"]);
    else v = good ? k.options.filter(() => r.chance(0.5)).slice(0, k.limit) : r.pick<unknown>([["nope"], [k.options[0]!, k.options[0]!], k.options.concat("o-0"), "o-0", [1]]);
    entries.push([key, v]);
  }
  const tableId = made.find((b) => b.type === "rows")?.id ?? "b-0";
  const hostile = ["__proto__", "constructor", "a.b", "a.b.c.d", `${tableId}.zz.c-0`, `${tableId}.r99.c-0`, `${tableId}.row-0.nope`, `${tableId}.`, "b-99"];
  if (r.chance(0.1)) entries.push([r.pick(hostile), r.pick(["kept?", "", ["o-0"]])]);
  return Object.fromEntries(entries);
}

test("property: whatever the activity and the answers, submitting never loses a text", () => {
  const nonBlank = (v: unknown) => (typeof v === "string" ? v.trim() !== "" : Array.isArray(v) && v.length > 0);
  const valid = (k: Known | undefined, v: unknown) => {
    if (!k) return false;
    if (k.kind === "text") return typeof v === "string" && !v.includes("\u0000") && Array.from(v).length <= k.max;
    return Array.isArray(v) && v.every((x) => k.options.includes(x as string)) && v.length <= k.limit && new Set(v).size === v.length;
  };
  const seen = { ok: 0, refused: 0, hidden: 0 };
  for (let seed = 1; seed <= 3000; seed++) {
    const r = random(seed);
    const at = randomActivity(r);
    const input = randomAnswers(r, at);
    const entries = Object.entries(input);
    const invalid = entries.filter(([k, v]) => !valid(at.known.get(k), v)).map(([k]) => k);
    const filledIn = entries.filter(([k, v]) => !invalid.includes(k) && nonBlank(v));
    const chosen = (id: string) => (filledIn.find(([k]) => k === id)?.[1] ?? []) as string[];
    const shown = new Set(at.made.filter((b) => !b.showIf || chosen(b.showIf.block).some((o) => b.showIf!.is.includes(o))).map((b) => b.id));
    // What is given or refused counts as there; a row counts once.
    const there = (key: string) => invalid.includes(key) || filledIn.some(([k]) => k === key);
    const lacking = at.made
      .filter((b) => shown.has(b.id))
      .filter((b) => (b.type === "rows" ? new Set(b.keys.filter(([k]) => there(k)).map(([k]) => k.split(".")[1])).size < b.minRows! : b.required && !there(b.id)))
      .map((b) => b.id);
    const blockOf = (key: string) => at.made.find((b) => b.keys.some(([k]) => k === key))!.id;
    const mine = filledIn.filter(([k]) => shown.has(blockOf(k)));
    const expectOk = !invalid.length && !lacking.length && mine.length > 0;

    const draft = drf(at.activity, input);
    assert.equal(draft.ok, !invalid.length, `seed ${seed}`);
    if (draft.ok) assert.deepEqual(draft.answers, Object.fromEntries(filledIn), `seed ${seed}`);

    const result = sub(at.activity, input);
    assert.equal(result.ok, expectOk, `seed ${seed}: ${JSON.stringify([input, result])}`);
    if (result.ok) {
      seen.ok++;
      if (Object.keys(result.hidden).length) seen.hidden++;
      // Every text is in exactly one of the two, as it was typed, and nothing else is.
      assert.deepEqual(result.answers, Object.fromEntries(mine), `seed ${seed}`);
      assert.deepEqual(result.hidden, Object.fromEntries(filledIn.filter(([k]) => !shown.has(blockOf(k)))), `seed ${seed}`);
      assert.deepEqual({ ...result.answers, ...result.hidden }, Object.fromEntries(filledIn), `seed ${seed}`);
    } else {
      seen.refused++;
      // Nothing is handed on, and every entry that cannot be kept is named.
      const named = result.problems.map((p) => p.block);
      for (const k of invalid) assert.ok(named.includes(k), `seed ${seed}: ${k} is not named`);
      assert.deepEqual(result.problems.filter((p) => p.code === "required").map((p) => p.block), lacking, `seed ${seed}`);
    }
    // And a move to any other activity loses nothing either.
    const to = randomActivity(random(seed + 100_000)).activity;
    const { moved, left } = moveAnswers(at.activity, to, input);
    assert.deepEqual(Object.fromEntries([...Object.entries(moved), ...Object.entries(left)].sort()), Object.fromEntries(Object.entries(input).sort()), `seed ${seed}`);
    assert.equal(drf(to, moved).ok, true, `seed ${seed}`);
  }
  assert.ok(seen.ok > 700 && seen.refused > 700 && seen.hidden > 50, JSON.stringify(seen));
});
