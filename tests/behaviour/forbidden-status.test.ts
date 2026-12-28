// A role refusal is a real 403: the proxy marks it, the page throws forbidden(), forbidden.tsx shows it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SRC_DIR } from "./_ui.js";

const page = () => import("../../apps/web/src/app/forbidden/page.tsx");

test("a role refusal throws the 403 interrupt; the option that allows it is on", async () => {
  process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS = "true"; // what next.config's authInterrupts sets
  const { default: Forbidden } = await page();
  await assert.rejects(Forbidden({ searchParams: Promise.resolve({ gate: "role" }) }), { digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
  assert.match(readFileSync(join(SRC_DIR, "..", "next.config.ts"), "utf8"), /authInterrupts: true/);
  assert.match(readFileSync(join(SRC_DIR, "proxy.ts"), "utf8"), /target\.search = "\?gate=role"/);
});
