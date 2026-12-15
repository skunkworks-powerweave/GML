// The words of the "your video is ready" notification (apps/worker/src/notify-ready.ts): the worker
// has no message catalogue, so the three interface languages are written out there. One per language,
// English for anything else, none empty, and nothing in them that names a video, a caption or a person.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readyText, READY_TEXT } from "../../apps/worker/src/notify-ready.ts";

test("readyText picks the recipient's language and falls back to English", () => {
  assert.equal(readyText("hi"), READY_TEXT.hi);
  assert.equal(readyText("bo"), READY_TEXT.bo);
  for (const other of ["en", null, undefined, "", "fr", "HI"]) assert.equal(readyText(other), READY_TEXT.en);
  const subjects = new Set(Object.values(READY_TEXT).map((t) => t.subject));
  assert.equal(subjects.size, 3, "three different texts");
  for (const t of Object.values(READY_TEXT)) {
    assert.ok(t.subject.length > 5 && t.body.length > 5);
    assert.ok(t.subject.length <= 200, "fits notifications.subject");
    assert.doesNotMatch(`${t.subject} ${t.body}`, /[{}<>]|https?:/, "plain text only");
  }
});
