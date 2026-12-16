// Every **name** in the guides should be a string the app actually shows.
import { readFileSync, readdirSync } from "node:fs";
const shown = [];
const walk = (v) => (v && typeof v === "object" ? Object.values(v).forEach(walk) : typeof v === "string" && shown.push(v));
const L = "apps/web/src/i18n/locales";
walk(JSON.parse(readFileSync(`${L}/en.json`, "utf8")));
for (const f of readdirSync(`${L}/en`)) walk(JSON.parse(readFileSync(`${L}/en/${f}`, "utf8")));
// Entity labels, form names and MEL wording live in code.
for (const d of ["apps/web/src/admin/entities", "packages/shared/src/mel", "apps/web/src/lib/tour/defs"]) {
  for (const f of readdirSync(d)) if (/\.(ts|tsx|json)$/.test(f)) shown.push(readFileSync(`${d}/${f}`, "utf8"));
}
const text = shown.join("\n").toLowerCase();
const misses = new Map();
for (const f of ["docs/user-guides/content/guides.mjs", "docs/user-guides/content/tests.mjs"]) {
  for (const m of readFileSync(f, "utf8").matchAll(/\*\*([^*\n]{2,60}?)\*\*/g)) {
    const name = m[1].trim().replace(/[.:]$/, "");
    if (!text.includes(name.toLowerCase()) && !text.includes(name.toLowerCase().replace(/ \(.*\)$/, ""))) misses.set(name, (misses.get(name) ?? 0) + 1);
  }
}
console.log(`${misses.size} names not found in the app's wording:`);
console.log([...misses].map(([n, c]) => `${n} (${c})`).join(" | "));
