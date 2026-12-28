// Chapters as an administrator types them: one on each line, "1:30 English | Hindi | Bhoti".

import type { Chapter } from "@/lib/workbook/media";

const LINE = /^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\s+(.+)$/;

/** Null when a line cannot be read. No lines: no chapters. */
export function parseChapters(source: string): Chapter[] | null {
  const out: Chapter[] = [];
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = LINE.exec(line);
    if (!m) return null;
    const [en, hi, bo] = m[4]!.split("|").map((s) => s.trim());
    if (!en) return null;
    out.push({ start: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), title: { en, ...(hi ? { hi } : {}), ...(bo ? { bo } : {}) } });
  }
  return out;
}

export function chapterLines(chapters: Chapter[]): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return chapters
    .map(({ start, title }) => {
      const s = Math.floor(start);
      const time = s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
      // A missing Hindi title keeps its place, so that a Bhoti one does not move into it.
      const titles = [title.en, title.hi ?? "", title.bo ?? ""];
      while (!titles.at(-1)) titles.pop();
      return `${time} ${titles.join(" | ")}`;
    })
    .join("\n");
}
