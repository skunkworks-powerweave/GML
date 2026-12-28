// Builds the PDFs from content/*.mjs and the screenshots.
// Run: node docs/user-guides/build.mjs  (see README.md)
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { GUIDES } from "./content/guides.mjs";
import { ROLE_BOOKS, ROLE_CSS } from "./role-layout.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const require = createRequire(join(repo, "tests/e2e/package.json"));
const { chromium } = require("@playwright/test");

const OUT = process.env.GUIDES_OUT ?? "D:/GML/lx/ws/user-guides";
const SCREENS = join(OUT, "screens");
const HTML = process.env.GUIDES_TMP ?? "D:/GML/.tmp/guides/html";
mkdirSync(HTML, { recursive: true });
const manifest = JSON.parse(readFileSync(join(SCREENS, "manifest.json"), "utf8"));

// The app's own faces, as next/font downloaded them; without a build, system fonts are used.
function fonts() {
  const dir = join(repo, "apps/web/.next/static");
  const css = ["chunks", "css"].flatMap((d) =>
    existsSync(join(dir, d)) ? readdirSync(join(dir, d)).filter((f) => f.endsWith(".css")).map((f) => join(dir, d, f)) : [],
  );
  const faces = css.flatMap((f) => readFileSync(f, "utf8").match(/@font-face\{font-family:(Instrument Sans|Newsreader);[^}]*\}/g) ?? []);
  return [...new Set(faces)]
    .map((face) => face.replace(/url\(\.\.\/media\/([^)]+)\)/g, (_, n) => `url("${pathToFileURL(join(dir, "media", n)).href}")`))
    .join("\n");
}

const CSS = `
:root{--navy:#172a50;--teal:#167d80;--teal-deep:#0f6467;--tint:#eef6f6;--line:#d5dbe4;--ink:#18233a;--slate:#4f5b70;--amber:#fbf0df}
*{box-sizing:border-box}
body{margin:0;font-family:"Instrument Sans","Segoe UI",Arial,sans-serif;font-size:11pt;line-height:1.45;color:var(--ink);background:#fff}
h1,h2,h3{font-family:"Newsreader",Georgia,serif;font-weight:500;color:var(--navy);line-height:1.2;break-after:avoid}
h1{font-size:25pt;margin:0 0 2mm}
h2{font-size:17pt;margin:6mm 0 3mm;padding-bottom:1.5mm;border-bottom:2px solid var(--teal)}
h3{font-size:13.5pt;margin:0 0 2mm}
p{margin:0 0 2.5mm}
ul,ol{margin:0 0 3mm;padding-left:6mm}
li{margin:0 0 1mm}
a{color:var(--teal-deep)}
.brand{font-size:11pt;font-weight:700;color:var(--teal-deep);margin-bottom:1mm}
.lead{font-size:12pt;color:var(--slate)}
.note{background:var(--amber);border-left:4px solid #d99a47;padding:2.5mm 3.5mm;margin:0 0 3mm;break-inside:avoid}
.tip{background:var(--tint);border-left:4px solid var(--teal);padding:2.5mm 3.5mm;margin:0 0 3mm;break-inside:avoid}
.toc{border:1px solid var(--line);border-radius:3mm;padding:3mm 5mm;margin:4mm 0}
.toc ol{list-style:none;padding:0;margin:0;columns:2;column-gap:8mm;font-size:11pt}
.toc ol.one{columns:1}
.toc li{break-inside:avoid;margin:0;line-height:1.3}
.toc li.sec{font-weight:700;margin-top:1.5mm}
.toc a{text-decoration:none;color:var(--ink)}
table{width:100%;border-collapse:collapse;margin:0 0 3mm;font-size:11pt}
th,td{border:1px solid var(--line);padding:1.4mm 2.2mm;text-align:left;vertical-align:top}
th{background:var(--tint);color:var(--navy);font-weight:700}
tr{break-inside:avoid}
table.kv th{width:34mm}
.item{margin:0 0 7mm}
.item table{break-inside:avoid}
.test+.test{break-before:page}
.test th,.test td{padding:1mm 2mm;line-height:1.35}
.test ol,.test ul{margin:0;padding-left:5mm}
.test li{margin:0}
.item h3 .num{display:inline-block;background:var(--navy);color:#fff;font-family:"Instrument Sans","Segoe UI",sans-serif;font-size:11pt;font-weight:700;border-radius:2mm;padding:0 2.2mm;margin-right:2mm}
.shots{display:flex;gap:5mm;align-items:flex-start;justify-content:center;margin:0 0 2mm;break-inside:avoid}
figure{margin:0;break-inside:avoid;text-align:center}
figure img{border:1px solid var(--line);border-radius:2mm;display:block;margin:0 auto}
figcaption{font-size:11pt;color:var(--slate);margin-top:1mm;text-align:left}
.result{border:1.5px solid var(--navy);border-radius:2mm;padding:2mm 3mm;font-size:11pt;break-inside:avoid}
.result div+div{margin-top:2.5mm}
.page{break-before:page}
.kbd{border:1px solid var(--line);border-bottom-width:2px;border-radius:1.2mm;padding:0 1.5mm;font-weight:700}
`;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Content is plain text with two marks: **button or screen name** and line breaks as arrays.
export const md = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

const missing = new Set();

/** A screenshot sized so its text stays readable: about 0.22 mm per screen pixel, never wider than the page. */
function figure(name, caption, { maxW = 176, maxH = 110 } = {}) {
  const m = manifest[name];
  // Left out, reported and the build fails at the end: the Help panel shots need the PDFs to exist first.
  if (!m) return missing.add(name), "";
  const perPx = m.phone ? 0.2 : 0.22;
  let w = Math.min(maxW, m.w * perPx);
  if ((w * m.h) / m.w > maxH) w = (maxH * m.w) / m.h;
  return `<figure style="width:${w.toFixed(1)}mm"><img src="${pathToFileURL(join(SCREENS, `${name}.png`)).href}" style="width:${w.toFixed(1)}mm" alt="${esc(caption)}"><figcaption>${md(caption)}</figcaption></figure>`;
}

/** [[name, caption]...]: phone shots sit side by side, desktop shots one under another. */
export function shots(list = [], opts) {
  const phones = list.filter(([n]) => manifest[n]?.phone);
  const wide = list.filter(([n]) => !manifest[n]?.phone);
  const row = phones.length
    ? `<div class="shots">${phones.map(([n, c]) => figure(n, c, { ...opts, maxW: 176 / Math.max(2, phones.length) - 3, maxH: 125 })).join("")}</div>`
    : "";
  return wide.map(([n, c]) => `<div class="shots">${figure(n, c, opts)}</div>`).join("") + row;
}

/** One test, one page: where a long table leaves too little room, its pictures are made smaller. */
function fitTests() {
  const PAGE = 985; // 265 mm of printable height in px, less a little slack
  for (const test of document.querySelectorAll(".test")) {
    const head = test.previousElementSibling?.tagName === "H2" ? test.previousElementSibling.offsetHeight + 36 : 0;
    const pictures = [...test.querySelectorAll("figure, figure img")].map((el) => [el, parseFloat(el.style.width)]);
    for (let k = 0.97; k > 0.45 && test.offsetHeight + head > PAGE; k -= 0.03) {
      for (const [el, mm] of pictures) el.style.width = `${(mm * k).toFixed(1)}mm`;
    }
  }
}

/** A picture of a role guide: how wide it may stand on its page. fitSheets makes it smaller where a page is full. */
function rolePicture(name, { count, phonePage }) {
  const m = manifest[name];
  if (!m) return missing.add(name), { html: "", phone: false };
  // A whole screen of a phone is tall; a part of one may be wider.
  const tall = m.h / m.w > 1.5;
  const w = m.phone ? (phonePage ? (count > 1 ? 43 : tall ? 60 : 74) : tall ? 48 : 58) : Math.min(126, m.w * 0.17);
  return { phone: Boolean(m.phone), html: `<img src="${pathToFileURL(join(SCREENS, `${name}.png`)).href}" style="width:${w}mm" alt="">` };
}

/** Role guides: one sheet, one page. Says which sheet does not fit even with small pictures. */
function fitSheets(room) {
  const full = [];
  for (const sheet of document.querySelectorAll(".sheet")) {
    const pictures = [...sheet.querySelectorAll("img")].map((el) => [el, parseFloat(el.style.width)]);
    for (let k = 0.98; k > 0.44 && sheet.offsetHeight > room; k -= 0.02) for (const [el, mm] of pictures) el.style.width = `${(mm * k).toFixed(1)}mm`;
    if (sheet.offsetHeight > room) full.push(`${sheet.id} +${Math.round(sheet.offsetHeight - room)}px`);
  }
  return { full, sheets: document.querySelectorAll(".sheet").length };
}

async function buildRoles(browser, faces, secrets, books) {
  const px = (mm) => (mm * 96) / 25.4;
  const report = [];
  const wrong = [];
  for (const g of books) {
    const s = g.size;
    const page = await browser.newPage({ viewport: { width: Math.round(px(s.w - 2 * s.x)), height: 1000 } });
    await page.emulateMedia({ media: "print" });
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(g.title)}</title><style>${faces}\n${ROLE_CSS}</style></head><body>${g.render({ md, picture: rolePicture })}</body></html>`;
    check(g.file, html, secrets);
    const src = join(HTML, g.file.replace(/\.pdf$/, ".html"));
    writeFileSync(src, html);
    await page.goto(pathToFileURL(src).href, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    const fit = await page.evaluate(fitSheets, px(s.h - s.top - s.bottom) - 4);
    const dead = await page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute("href")).filter((h) => !document.getElementById(h.slice(1))));
    if (fit.full.length || dead.length) {
      wrong.push(`${g.file}: too full: ${fit.full.join(", ") || "-"}; dead links: ${dead.join(", ") || "-"}`);
      continue;
    }
    const pdf = await page.pdf({
      path: join(OUT, g.file), width: `${s.w}mm`, height: `${s.h}mm`, printBackground: true, displayHeaderFooter: true, headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font-family:Arial,sans-serif;font-size:8px;color:#4f5b70;padding:0 ${s.x}mm;display:flex;justify-content:space-between"><span>${esc(g.title)} &middot; invented people in all pictures</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
      margin: { top: `${s.top}mm`, bottom: `${s.bottom}mm`, left: `${s.x}mm`, right: `${s.x}mm` }, outline: true, tagged: true,
    });
    // The numbers in the list are right only if each sheet became one page.
    const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
    if (pages !== fit.sheets) throw new Error(`${g.file}: ${fit.sheets} sheets, ${pages} pages`);
    report.push(`${g.file}  ${pages} pages  ${(pdf.length / 1e6).toFixed(1)} MB`);
    await page.close();
  }
  if (wrong.length) throw new Error(wrong.join("\n"));
  return report;
}

async function build() {
  const faces = fonts();
  const secrets = readSecrets();
  const browser = await chromium.launch({ channel: process.env.GUIDES_CHANNEL });
  // Lay out as printed (A4 less the margins, 96 px per inch) so block heights can be measured.
  const page = await browser.newPage({ viewport: { width: 673, height: 1000 } });
  await page.emulateMedia({ media: "print" });
  const picked = (g) => !only.length || only.some((o) => g.file.includes(o));
  // Name parts, to build some guides only: node docs/user-guides/build.mjs Quick
  const only = process.argv.slice(2);
  const report = await buildRoles(browser, faces, secrets, ROLE_BOOKS.filter(picked));
  for (const g of GUIDES.filter(picked)) {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(g.title)}</title><style>${faces}\n${CSS}</style></head><body>${g.render({ md, shots, esc })}</body></html>`;
    check(g.file, html, secrets);
    const src = join(HTML, g.file.replace(/\.pdf$/, ".html"));
    writeFileSync(src, html);
    await page.goto(pathToFileURL(src).href, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(fitTests);
    const broken = await page.evaluate(() => ({
      images: [...document.images].filter((i) => !i.complete || !i.naturalWidth).map((i) => i.src),
      links: [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute("href")).filter((h) => !document.getElementById(h.slice(1))),
    }));
    if (broken.images.length || broken.links.length) throw new Error(`${g.file}: ${JSON.stringify(broken)}`);
    await page.pdf({
      path: join(OUT, g.file),
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font-family:Arial,sans-serif;font-size:9px;color:#4f5b70;padding:0 16mm;display:flex;justify-content:space-between"><span>${esc(g.title)} &middot; practice data only</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      margin: { top: "15mm", bottom: "17mm", left: "16mm", right: "16mm" },
      outline: true,
      tagged: true,
    });
    report.push(`${g.file}  ${(statSync(join(OUT, g.file)).size / 1e6).toFixed(1)} MB`);
  }
  await browser.close();
  console.log(report.join("\n"));
  if (missing.size) {
    console.log(`MISSING screenshots (left out): ${[...missing].join(", ")}`);
    process.exitCode = 1;
  }
}

/** Every password, code and login in the local UAT files: none may reach a guide. */
function readSecrets() {
  const out = [];
  const walk = (v, k = "") => {
    if (v && typeof v === "object") return Object.entries(v).forEach(([key, val]) => walk(val, key));
    if (typeof v === "string" && /pass|email|secret|code|mentorship|observation|admin/i.test(k) && v.length >= 6) out.push(v);
  };
  // Both local copies: the owner's and the stakeholders'.
  for (const root of ["D:/GML/lx/uat", "D:/GML/lx/stake", "D:/GML/ascend/uat", "D:/GML/ascend/cycle1/uat"]) {
    for (const f of ["state/accounts.json", "state/lx-accounts.json", "state/ascend-accounts.json", "remote/tester-accounts.json"]) {
      if (existsSync(`${root}/${f}`)) walk(JSON.parse(readFileSync(`${root}/${f}`, "utf8")));
    }
    if (existsSync(`${root}/remote/access-codes.json`)) out.push(...Object.values(JSON.parse(readFileSync(`${root}/remote/access-codes.json`, "utf8"))));
    if (existsSync(`${root}/state/.env`)) out.push(...[...readFileSync(`${root}/state/.env`, "utf8").matchAll(/^(?:GATE_PASSWORD_\w+|SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY)=['"]?(.+?)['"]?\s*$/gm)].map((m) => m[1]));
  }
  return out.filter((s) => s.length >= 8);
}

function check(file, html, secrets) {
  const text = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/src="file:[^"]*"/g, "");
  const bad = /localhost|127\.0\.0\.1|\.test\b|ngrok-free|supabase|:320\d/i.exec(text);
  if (bad) throw new Error(`${file}: private detail '${bad[0]}'`);
  if (secrets.some((s) => text.includes(s))) throw new Error(`${file}: a password, code or login is in the text`);
}

await build();
