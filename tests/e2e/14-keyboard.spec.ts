// The pages of the workbook, the assessments and the tasks without a mouse, at 360 and 1280 pixels: one main heading,
// the Tab key reaches every control, and whoever has the focus shows it and is not behind a fixed bar (WCAG 2.1.1,
// 2.4.7, 2.4.11). At 320 pixels, a 1280 pixel screen at 400 %, nothing scrolls sideways (1.4.10). It opens pages and
// writes nothing. Run it after 09, 12 and 13, which make what the pages show.
import { expect, test, type Page } from "@playwright/test";
import { signIn, type Key } from "./support";
import { fresh, signInAs } from "./workbook-support";

/** Marks every control that can be used now, and keeps how it looks without the focus. Returns how many there are. */
const mark = (page: Page) =>
  page.evaluate(() => {
    const plain = new CSSStyleSheet();
    plain.replaceSync("*, *::before, *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, plain];
    const look = (el: Element) => {
      const s = getComputedStyle(el);
      return [s.outline, s.boxShadow, s.border, s.backgroundColor, s.textDecoration].join(";");
    };
    const looks = (el: HTMLElement) => [el, el.closest("label"), (el as HTMLInputElement).labels?.[0]].map((e) => (e ? look(e) : "")).join("|");
    Object.assign(window, { looks });
    (document.activeElement as HTMLElement | null)?.blur();
    let n = 0;
    const groups = new Set<string>();
    for (const el of document.querySelectorAll<HTMLElement>("#main-content :is(a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex='0'], video[controls])")) {
      if (el.matches(":disabled, [tabindex='-1']") || !el.checkVisibility({ visibilityProperty: true })) continue;
      // Tab stops once in a group of radio buttons; the arrow keys do the rest.
      if (el instanceof HTMLInputElement && el.type === "radio") {
        const all = [...document.querySelectorAll<HTMLInputElement>(`input[type=radio][name="${CSS.escape(el.name)}"]`)].filter((r) => r.form === el.form);
        const key = `${all.indexOf(all[0]!)} ${el.name} ${el.form ? [...document.forms].indexOf(el.form) : ""}`;
        if (groups.has(key) || (all.some((r) => r.checked) && !el.checked)) continue;
        groups.add(key);
      }
      el.dataset.kb = String(n++);
      el.dataset.kbLook = looks(el);
    }
    return n;
  });

/** What has the focus: its number, a name for the report, whether it shows the focus, whether it can be seen. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const shown = [el, el.closest("label"), (el as HTMLInputElement).labels?.[0]].filter((e): e is HTMLElement => !!e);
    const covered = !shown.some((e) =>
      [...e.getClientRects()].some((r) =>
        [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]].some(([x, y]) => {
          const at = document.elementFromPoint(r.left + r.width * x!, r.top + r.height * y!);
          return !!at && (e.contains(at) || at.contains(e));
        }),
      ),
    );
    return {
      n: el.dataset.kb ?? null,
      name: `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.innerText ?? el.getAttribute("name") ?? "").trim().slice(0, 40)}"`,
      plain: el.dataset.kbLook === (window as unknown as { looks: (e: HTMLElement) => string }).looks(el),
      covered,
    };
  });

async function byKeyboard(page: Page, path: string, name: string): Promise<string[]> {
  await page.goto(path);
  await page.locator("h1").first().waitFor();
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const out: string[] = [];
  const h1 = await page.locator("h1").count();
  if (h1 !== 1) out.push(`${name}: ${h1} main headings`);
  const wanted = await mark(page);
  const reached = new Set<string>();
  for (let i = 0; i < wanted + 150 && reached.size < wanted; i++) {
    await page.keyboard.press("Tab");
    const f = await focused(page);
    if (!f || f.n === null || reached.has(f.n)) continue;
    reached.add(f.n);
    if (f.plain) out.push(`${name}: the focus does not show on ${f.name}`);
    if (f.covered) out.push(`${name}: ${f.name} has the focus and cannot be seen`);
  }
  const lost = await page.evaluate((seen) => [...document.querySelectorAll<HTMLElement>("[data-kb]")].filter((e) => !seen.includes(e.dataset.kb!)).map((e) => `${e.tagName.toLowerCase()} "${(e.innerText || e.getAttribute("name") || "").trim().slice(0, 40)}"`), [...reached]);
  if (lost.length) out.push(`${name}: Tab does not reach ${lost.slice(0, 4).join(", ")} (${lost.length} of ${wanted})`);
  const size = page.viewportSize()!;
  if (size.width === 360) {
    await page.setViewportSize({ width: 320, height: size.height });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    if (wide > 320) out.push(`${name}: ${wide} pixels wide at 320`);
    await page.setViewportSize(size);
  }
  return out;
}

const first = async (page: Page, at: string, links: string) => {
  await page.goto(at);
  const href = await page.locator(links).first().getAttribute("href");
  return new URL(href!, page.url()).pathname;
};

for (const width of [360, 1280]) {
  const viewport = { width, height: 800 };

  test(`a participant's pages at ${width}`, async ({ browser }) => {
    test.setTimeout(300_000);
    const page = await fresh(browser, viewport);
    await signInAs(page, "stanzin2");
    const module = await first(page, "/programmes/learn", "#main-content a[href^='/programmes/learn/']");
    const activity = await first(page, module.split("/").slice(0, 4).join("/"), "#main-content a[href^='/programmes/learn/']");
    const quiz = await first(page, "/programmes/assessments", "#main-content a[href^='/programmes/assessments/']");
    const task = await first(page, "/programmes/assignments", "#main-content a[href^='/programmes/assignments/']").catch(() => null);
    const found: string[] = [];
    for (const path of ["/programmes", "/programmes/learn", module.split("/").slice(0, 4).join("/"), activity, "/programmes/notes", "/programmes/assessments", `/programmes/assessments/${quiz.split("/")[3]}/history`, "/programmes/assignments", ...(task ? [task] : []), "/record", "/inbox"])
      found.push(...(await byKeyboard(page, path, `${path.replace(/[0-9a-f-]{36}/g, "id")} ${width}`)));
    expect(found).toEqual([]);
  });

  test(`a trainer's page at ${width}`, async ({ browser }) => {
    const page = await fresh(browser, viewport);
    await signIn(page, "stanzin");
    expect(await byKeyboard(page, "/programmes/cohort-workbook", `cohort workbook ${width}`)).toEqual([]);
  });

  test(`an administrator's pages at ${width}`, async ({ browser }) => {
    test.setTimeout(300_000);
    const page = await fresh(browser, viewport);
    await signIn(page, "progadmin" satisfies Key);
    const activity = await first(page, "/admin/programmes/workbook", "#main-content a[href^='/admin/programmes/workbook/']:not([href*='/module/']):not([href$='/media']):not([href$='/progress'])");
    const module = await first(page, "/admin/programmes/workbook", "#main-content a[href*='/workbook/module/']");
    const quiz = await first(page, "/admin/quizzes", "#main-content a[href^='/admin/quizzes/']");
    const found: string[] = [];
    for (const path of ["/admin/programmes/workbook", activity, module, "/admin/programmes/workbook/media", "/admin/programmes/workbook/progress", "/admin/quizzes", ...["", "/approve", "/report", "/results"].map((p) => quiz.split("/").slice(0, 4).join("/") + p)])
      found.push(...(await byKeyboard(page, path, `${path.replace(/[0-9a-f-]{36}/g, "id")} ${width}`)));
    expect(found).toEqual([]);
  });
}
