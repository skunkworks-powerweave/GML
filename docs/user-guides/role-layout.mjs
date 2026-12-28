// The form of the role guides (content/roles.mjs): page 1 the role in one minute, then the list of jobs, one job on
// one page, at the end a checklist, words, questions and answers. Every `.sheet` is exactly one page, so the page
// numbers in the list are known before the PDF exists; build.mjs checks both.
import { ROLE_GUIDES, WHO } from "./content/roles.mjs";

/** The help number of GML, printed on page 1 once it is decided. Empty: a line to write it on. */
const HELP_PHONE = process.env.GUIDES_HELP_PHONE ?? "";

const PHONE = { w: 105, h: 290, x: 8, top: 9, bottom: 12 }; // as wide as a phone needs it; prints 1:1 on A4
const BOOK = { w: 148, h: 250, x: 10, top: 10, bottom: 12 };
const A4 = { w: 210, h: 297, x: 16, top: 14, bottom: 15 };

export const ROLE_CSS = `
:root{--navy:#172a50;--teal:#167d80;--teal-deep:#0f6467;--tint:#e8f3f3;--line:#d5dbe4;--ink:#18233a;--slate:#4f5b70;--amber:#fbf0df;--mark:#c2410c}
*{box-sizing:border-box}
body{margin:0;font-family:"Instrument Sans","Segoe UI",Arial,sans-serif;font-size:12.8pt;line-height:1.35;color:var(--ink);background:#fff}
h1,h2,h3{font-family:"Newsreader",Georgia,serif;font-weight:500;color:var(--navy);line-height:1.15;margin:0}
h1{font-size:27pt;margin:0 0 2mm}
h2{font-size:20pt;margin:0 0 2.5mm}
h3{font-size:14pt;margin:3.5mm 0 1mm}
p{margin:0 0 2.5mm}
a{color:var(--teal-deep)}
.sheet{break-after:page;overflow:hidden}
.phone>.sheet:last-child,.book>.sheet:last-child{break-after:auto}
.brand{font-size:11pt;font-weight:700;color:var(--teal-deep);margin-bottom:1.5mm}
.lead{color:var(--slate)}
.box{border-radius:2.5mm;padding:2.4mm 3.5mm;margin:0 0 2.6mm}
.box>b:first-child{display:block;color:var(--navy)}
.box p{margin:0}
.can{background:var(--tint)}
.cannot{background:#f3f4f7}
.box ul{margin:0;padding-left:5.5mm}
.box li{margin:0 0 .6mm}
.see{background:var(--tint);border-left:1.4mm solid var(--teal)}
.no{border:1px solid var(--line)}
.no p+p{margin-top:1.3mm}
.note{background:var(--amber);border-left:1.4mm solid #d99a47}
.write{border-bottom:1.5px solid var(--slate);height:8mm;margin:0 0 1mm}
.top{display:flex;justify-content:space-between;font-size:10.5pt;color:var(--slate);margin-bottom:2mm}
.top a{font-weight:700}
.when{color:var(--slate)}
ol.do{list-style:none;margin:0 0 2.5mm;padding:0;counter-reset:s}
ol.do li{position:relative;padding-left:8mm;margin:0 0 1.7mm;counter-increment:s}
ol.do li::before{content:counter(s) ".";position:absolute;left:0;top:0;font-weight:700;color:var(--teal-deep)}
.n{display:inline-block;min-width:5.2mm;height:5.2mm;line-height:5.2mm;border-radius:50%;background:var(--mark);color:#fff;font-size:10pt;font-weight:700;text-align:center}
.side{display:flex;gap:4mm;align-items:flex-start}
.side ol{flex:1}
.pics{display:flex;gap:3mm;justify-content:center;margin:0 0 3mm}
.pics img{display:block;border:1px solid var(--line);border-radius:2mm}
.list h3:first-of-type{margin-top:1mm}
.phone .list h3{margin:2.2mm 0 0;font-size:13pt}
.phone .list a{padding:.75mm 0}
.list a{display:flex;justify-content:space-between;gap:3mm;color:var(--ink);text-decoration:none;border-bottom:1px solid var(--line);padding:1.05mm 0}
.list a span:last-child{color:var(--teal-deep);font-weight:700}
.tick{list-style:none;margin:0;padding:0}
.tick li{padding-left:8mm;position:relative;margin:0 0 1.5mm}
.tick li::before{content:"";position:absolute;left:0;top:1mm;width:4mm;height:4mm;border:1.5px solid var(--teal-deep);border-radius:.8mm}
table{width:100%;border-collapse:collapse}
th,td{border-bottom:1px solid var(--line);padding:1.5mm 2mm 1.5mm 0;text-align:left;vertical-align:top}
th{color:var(--navy)}
.a4{font-size:12pt;line-height:1.33}
.a4 td,.a4 th{padding:1.5mm 2.5mm 1.5mm 0}
.a4 h2{margin-top:2mm}
.qa p{margin:0 0 2.8mm}
.qa b{display:block;color:var(--navy)}
`;

const sheet = (id, cls, html) => `<section class="sheet ${cls}" id="${id}">${html}</section>`;

function roleGuide(g, { md: plain, picture }) {
  const jobs = g.groups.flatMap(([group, list]) => list.map((j) => ({ ...j, group })));
  const phonePage = g.page === "phone";
  const byTitle = new Map(jobs.map((j) => [j.t, j.id]));
  /** After "see" or "go to", bold words that are the title of a job lead to its page; (1) becomes the sign in the picture. */
  const md = (s) =>
    plain(s)
      .replace(/((?:[Ss]ee|go to) )<strong>([^<]+)<\/strong>/g, (all, see, t) => (byTitle.has(t) ? `${see}<a href="#j-${byTitle.get(t)}"><strong>${t}</strong></a>` : all))
      .replace(/\((\d(?:, \d)*)\)/g, (_, n) => n.split(", ").map((x) => `<span class="n">${x}</span>`).join(" "));
  const ul = (list) => `<ul>${list.map((s) => `<li>${md(s)}</li>`).join("")}</ul>`;

  // The list is cut into pages by the weight of its lines.
  const perLine = phonePage ? 34 : 50;
  const room = phonePage ? 40 : 27;
  const lists = [[]];
  let used = 3;
  for (const [group, list] of g.groups) {
    // A chapter stays together: it goes to the next page if it doesn't fit.
    const height = 1.9 + list.reduce((sum, j) => sum + (j.t.length > perLine ? 1.8 : 1), 0);
    if (used + height > room) lists.push([]), (used = 2);
    lists.at(-1).push(`<h3>${md(group)}</h3>`, ...list);
    used += height;
  }
  const pageOf = new Map(jobs.map((j, i) => [j.id, 1 + lists.length + i + 1]));
  const line = (href, t, n) => `<a href="#${href}"><span>${md(t)}</span><span>${n}</span></a>`;
  const end = 1 + lists.length + jobs.length;

  const one = sheet("top", "minute", `<div class="brand">Golden Mile Learning</div><h1>${md(g.title)}</h1><p class="lead">${md(g.lead)}</p>
    <h2>Your role in one minute</h2><p>${md(g.minute.text)}</p>
    <div class="box can"><b>You can</b>${ul(g.minute.can)}</div><div class="box cannot"><b>You can't</b>${ul(g.minute.cannot)}</div>
    <div class="box note"><b>Who helps you?</b><p>${md(g.minute.help)}</p>${HELP_PHONE && g.minute.phone === "team" ? `<p><strong>${HELP_PHONE}</strong></p>` : `<div class="write"></div>`}</div>`);
  const list = lists.map((items, i) =>
    sheet(i ? `list-${i + 1}` : "list", "list", `<h2>I want to …${i ? " (more)" : ""}</h2>${i ? "" : "<p class=\"when\">Press a line. It brings you to the page.</p>"}${items.map((j) => (typeof j === "string" ? j : line(`j-${j.id}`, j.t, pageOf.get(j.id)))).join("")}${
      i === lists.length - 1 ? `<h3>At the end</h3>${line("check", "Your checklist", end + 1)}${line("words", "Words you will meet", end + 2)}${line("qa", "Questions and answers", end + 3)}` : ""}`));
  const pages = jobs.map((j) => {
    const steps = `<ol class="do">${j.do.map((s) => `<li>${md(s)}</li>`).join("")}</ol>`;
    const pics = j.shots.map((s) => picture(s, { count: j.shots.length, phonePage }));
    const beside = !phonePage && pics.length && pics.every((p) => p.phone);
    const shown = pics.map((p) => p.html).join("");
    return sheet(`j-${j.id}`, "job", `<div class="top"><span>${md(j.group)}</span><a href="#list">Back to the list</a></div><h2>${md(j.t)}</h2>
      <p class="when"><strong>When?</strong> ${md(j.when)}</p>
      ${beside ? `<div class="side">${steps}<div class="pics">${shown}</div></div>` : `${steps}${shown ? `<div class="pics">${shown}</div>` : ""}`}
      ${j.note ? `<div class="box note"><b>Important</b><p>${md(j.note)}</p></div>` : ""}
      <div class="box see"><b>You should see</b><p>${md(j.see)}</p></div>
      <div class="box no"><b>If it doesn't work</b>${j.no.map(([a, b]) => `<p><strong>${md(a)}</strong><br>${md(b)}</p>`).join("")}</div>`);
  });
  const back = `<div class="top"><span></span><a href="#list">Back to the list</a></div>`;
  const last = [
    sheet("check", "ticks", `${back}<h2>Your checklist</h2>${g.check.map(([h, items]) => `<h3>${md(h)}</h3><ul class="tick">${items.map((s) => `<li>${md(s)}</li>`).join("")}</ul>`).join("")}`),
    sheet("words", "words", `${back}<h2>Words you will meet</h2><table>${g.words.map(([w, m]) => `<tr><th>${md(w)}</th><td>${md(m)}</td></tr>`).join("")}</table>`),
    sheet("qa", "qa", `${back}<h2>Questions and answers</h2>${g.qa.map(([q, a]) => `<p><b>${md(q)}</b>${md(a)}</p>`).join("")}`),
  ];
  return `<div class="${phonePage ? "phone" : "book"}">${[one, ...list, ...pages, ...last].join("\n")}</div>`;
}

function whoGuide({ md }) {
  const table = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td>${i ? md(c) : `<strong>${md(c)}</strong>`}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  return [
    sheet("roles", "a4", `<div class="brand">Golden Mile Learning</div><h1>Who does what</h1><p class="lead">All roles on the platform, on two pages. Each role has a guide of its own.</p>
      <div class="box can"><b>Two programmes, one platform</b><p>${md("**ASCEND** is the training for school leaders in Leh and Kargil. **RTT** is the refresher training for teachers. One person can be in both, with one login.")}</p></div>
      ${table(["Role", "Programme", "What this person does", "What this person sees"], WHO.roles)}
      <h3>Good to know</h3><div class="box note"><ul><li>${md("A **private note** can be read only by the person who wrote it. No role at GML can open it.")}</li><li>${md("Nobody ever asks you for your password. Don't give it to anybody.")}</li><li>${md("A code is given to one person, personally. Never in a chat group.")}</li></ul></div>`),
    sheet("cycle", "a4", `<h2>One training, from the first list to the report</h2>
      ${table(["Step", "Who", "What happens"], WHO.cycle.map(([a, b, c], i) => [`${i + 1}. ${a}`, b, c]))}
      <h2 style="margin-top:7mm">Whom do I ask?</h2>${table(["Something is wrong", "Ask"], WHO.ask)}`),
  ].join("\n");
}

export const ROLE_BOOKS = [
  { ...WHO, size: A4, sheets: 2, render: whoGuide },
  ...ROLE_GUIDES.map((g) => ({ file: g.file, title: g.title, size: g.page === "phone" ? PHONE : BOOK, render: (h) => roleGuide(g, h) })),
];
