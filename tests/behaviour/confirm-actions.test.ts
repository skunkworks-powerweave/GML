// The "are you sure?" box on consequential buttons: a press asks, Cancel sends nothing, yes sends once.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { mount, hostElements, textOf, SRC_DIR } from "./_ui.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

type El = { type: unknown; props: Record<string, any> };

/** Component (not host) elements of one type in a returned tree. */
function find(node: unknown, type: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => find(n, type, out));
  else if (node && typeof node === "object" && "props" in node) {
    const el = node as El;
    if (el.type === type) out.push(el);
    find(el.props.children, type, out);
  }
  return out;
}

async function pressed(valid: boolean) {
  const { SubmitButton } = await import("../../apps/web/src/components/SubmitButton.tsx");
  const { ConfirmDialog } = await import("../../apps/web/src/components/ui/ConfirmDialog.tsx");
  const m = mount(SubmitButton as (p: any) => unknown, { action: "consentWithdraw", children: "Withdraw" }, { intl: "en", client: true });
  const button = hostElements(m.tree).find((e) => e.type === "button")!;
  const sent: unknown[] = [];
  const node = { form: { reportValidity: () => valid, requestSubmit: (b: unknown) => sent.push(b) } };
  (button.props.ref as { current: unknown }).current = node;
  let prevented = false;
  (button.props.onClick as (e: unknown) => void)({ preventDefault: () => (prevented = true) });
  m.rerender();
  return { m, node, sent, prevented, dialogs: () => find(m.tree, ConfirmDialog) };
}

test("a press asks first and sends nothing; Cancel closes the box and still sends nothing", async () => {
  const p = await pressed(true);
  assert.equal(p.prevented, true, "the form must not be sent by the first press");
  assert.equal(p.dialogs()[0]!.props.action, "consentWithdraw");
  p.dialogs()[0]!.props.onClose();
  p.m.rerender();
  assert.equal(p.dialogs().length, 0);
  assert.equal(p.sent.length, 0);
});

test("yes sends the form once, with the pressed button as submitter", async () => {
  const p = await pressed(true);
  p.dialogs()[0]!.props.onConfirm();
  assert.deepEqual(p.sent, [p.node]);
});

test("a form with a missing field is not asked about", async () => {
  const p = await pressed(false);
  assert.equal(p.dialogs().length, 0);
});

test("the button waits for the page to be interactive, so no press skips the question", async () => {
  const { SubmitButton } = await import("../../apps/web/src/components/SubmitButton.tsx");
  const m = mount(SubmitButton as (p: any) => unknown, { action: "userRole", children: "Set role" }, { intl: "en" });
  assert.equal(hostElements(m.tree).find((e) => e.type === "button")!.props.disabled, true);
});

test("the box: Cancel comes first (it gets the focus) and does not confirm", async () => {
  const { ConfirmDialog } = await import("../../apps/web/src/components/ui/ConfirmDialog.tsx");
  const calls: string[] = [];
  const m = mount(ConfirmDialog as (p: any) => unknown, { action: "consentWithdraw", onClose: () => calls.push("close"), onConfirm: () => calls.push("yes") }, { intl: "en" });
  const [cancel, ok] = hostElements(m.tree).filter((e) => e.type === "button");
  assert.equal(textOf(cancel), "Cancel");
  (cancel!.props.onClick as () => void)();
  assert.deepEqual(calls, ["close"]);
  (ok!.props.onClick as () => void)();
  assert.deepEqual(calls, ["close", "close", "yes"]);
  assert.match(textOf(m.tree), /cannot be undone/);
});

test("a button with its own handler: a click only asks; yes runs the handler", async () => {
  const { ConfirmButton, ConfirmDialog } = await import("../../apps/web/src/components/ui/ConfirmDialog.tsx");
  let ran = 0;
  const m = mount(ConfirmButton as (p: any) => unknown, { action: "quizSubmit", onConfirm: () => (ran += 1), children: "Submit" }, { intl: "en" });
  (hostElements(m.tree).find((e) => e.type === "button")!.props.onClick as () => void)();
  m.rerender();
  assert.equal(ran, 0);
  find(m.tree, ConfirmDialog)[0]!.props.onConfirm();
  assert.equal(ran, 1);
});

test("every question in the catalogue is asked by some button", () => {
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : n.endsWith(".tsx") && files.push(join(d, n))));
  walk(SRC_DIR);
  const source = files.map((f) => readFileSync(f, "utf8")).join("\n");
  const keys = Object.keys((loadMessages("en") as unknown as { confirm: Record<string, unknown> }).confirm).filter((k) => k !== "cancel");
  const unused = keys.filter((k) => !new RegExp(`(ask|action)=(\\{[^}]*)?"${k}"`).test(source));
  assert.deepEqual(unused, []);
});
