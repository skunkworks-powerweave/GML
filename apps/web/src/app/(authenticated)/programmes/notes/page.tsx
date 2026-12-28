// /programmes/notes -- her private notes and saved copies (spec 174; plan G1).
// By module, each beside the question it came from. Only the signed-in author's
// rows are ever read (lib/workbook/notes); nothing here is a staff page.

import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import type { Text } from "@gml/shared/workbook";
import { contentText, TAP, TYPED } from "@/components/workbook/content";
import { DeleteCopy, NoteEditor } from "@/components/workbook/NotesClient";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { activityHref } from "@/lib/workbook/access";
import { myNotes, mySavedCopies } from "@/lib/workbook/notes";
import { activityState, workbookHome, type HomeActivity, type HomeModule } from "@/lib/workbook/state";
import { participant } from "../learn/load";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbook"))("meta.notes") };
}

type Note = Awaited<ReturnType<typeof myNotes>>[number];
type Copy = Awaited<ReturnType<typeof mySavedCopies>>[number];
type State = Awaited<ReturnType<typeof activityState>>;

export default async function NotesPage() {
  const userId = await participant("/programmes/notes");
  const [notes, copies, home] = await Promise.all([myNotes(db, userId), mySavedCopies(db, userId), workbookHome(db, userId)]);
  const t = await getTranslations("workbook");
  const locale = await getLocale();

  // One group for each activity of each enrolment, in the order of her home.
  const key = (x: { activityId: string; enrolmentId: string }) => `${x.enrolmentId}:${x.activityId}`;
  const groups = new Map<string, { activityId: string; enrolmentId: string; cohortLabel: string; title?: Text; reviewed?: string[]; notes: Note[]; copies: Copy[] }>();
  const groupOf = (x: Note | Copy) => {
    let g = groups.get(key(x));
    if (!g) {
      g = { activityId: x.activityId, enrolmentId: x.enrolmentId, cohortLabel: x.cohortLabel, title: x.activityTitle, reviewed: x.reviewed, notes: [], copies: [] };
      groups.set(key(x), g);
    }
    return g;
  };
  for (const n of notes) groupOf(n).notes.push(n);
  for (const c of copies) groupOf(c).copies.push(c);

  const listed = new Map<string, { module: HomeModule; activity: HomeActivity }>(
    home.enrolments.flatMap((e) => e.modules.flatMap((m) => m.activities.map((a) => [`${e.enrolmentId}:${a.activityId}`, { module: m, activity: a }] as const))),
  );
  type Group = NonNullable<ReturnType<typeof groups.get>> & { state: State };
  const sections = new Map<string, { module: HomeModule | null; items: Group[] }>();
  // shortcut: one look per activity with a note or a copy; her own are few.
  for (const [k, g] of groups) {
    const m = listed.get(k)?.module;
    const id = m ? `${g.enrolmentId}:${m.moduleId}` : "other";
    let section = sections.get(id);
    if (!section) sections.set(id, (section = { module: m ?? null, items: [] }));
    section.items.push({ ...g, state: await activityState(db, userId, g.activityId, { enrolmentId: g.enrolmentId }) });
  }
  const code = (s: { module: HomeModule | null }) => s.module?.code ?? "~";
  const ordered = [...sections.values()].sort((a, b) => code(a).localeCompare(code(b), undefined, { numeric: true }));

  const item = (g: Group) => {
    const { say, plain } = contentText(locale, g.reviewed);
    // The wording of the version the text was written on, never an id.
    const label = (known?: Text) => (known ? say(known) : t("move.earlier"));
    const words = (v: unknown, options: Record<string, Text> = {}) =>
      Array.isArray(v) ? v.map((x) => (Object.hasOwn(options, String(x)) ? plain(options[String(x)]!) : t("notes.goneChoice"))).join(", ") : String(v);
    const at = listed.get(key(g));
    const mode = g.state?.mode;
    return (
      <article key={key(g)} className="card" style={{ padding: 14, display: "grid", gap: 14 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>
          {g.title ? say(g.title) : null}
          {home.enrolments.length > 1 ? <span style={{ fontSize: 12, color: "var(--ink-3)" }}> ({g.cohortLabel})</span> : null}
        </h3>
        {at && mode ? (
          <Link href={activityHref(at.module.code, at.activity.code, g.enrolmentId)} style={TAP} data-tour="notes-open">
            {t("notes.open")}
          </Link>
        ) : null}
        {g.notes.map((n) => (
          <NoteEditor
            key={n.id}
            userId={userId}
            activityId={g.activityId}
            enrolmentId={g.enrolmentId}
            versionId={g.state?.version.id ?? ""}
            block={n.blockId}
            id={n.id}
            body={n.body}
            revision={n.revision}
            editable={mode === "work" || mode === "read"}
            label={label(n.label)}
          />
        ))}
        {g.copies.length ? (
          <section style={{ display: "grid", gap: 10 }} data-tour="notes-copies">
            <h4 style={{ margin: 0, fontSize: 14 }}>{t("notes.savedCopies")}</h4>
            <p style={{ margin: 0, fontSize: 13, color: "var(--ink-3)" }}>{t("notes.savedCopyHelp")}</p>
            {g.copies.map((c) => (
              <div key={c.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 10, display: "grid", gap: 6 }}>
                <p style={{ margin: 0, fontSize: 13 }}>{t(`notes.reason.${c.reason}`)}</p>
                {c.kind === "note" ? (
                  <div>
                    <p style={{ margin: 0, fontWeight: 600 }}>{label(c.labels[c.blockId ?? ""])}</p>
                    <p style={TYPED}>{String(c.payload.body ?? "")}</p>
                  </div>
                ) : (
                  <dl style={{ margin: 0 }}>
                    {Object.entries(c.payload).map(([id, v]) => (
                      <div key={id}>
                        <dt style={{ fontWeight: 600 }}>{label(c.labels[id])}</dt>
                        <dd style={{ ...TYPED, margin: 0 }}>{words(v, c.options[id])}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <DeleteCopy id={c.id} />
              </div>
            ))}
          </section>
        ) : null}
      </article>
    );
  };

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href="/programmes/learn" style={TAP}>
            {t("home.back")}
          </Link>
        }
        title={t("notes.title")}
        subtitle={t("client.private")}
      />
      <div className="page-body" style={{ display: "grid", gap: 16, maxWidth: 760 }}>
        {ordered.length === 0 ? <EmptyState title={t("notes.empty")} /> : null}
        {ordered.map((s) => (
          <section key={code(s) + (s.items[0]?.enrolmentId ?? "")} style={{ display: "grid", gap: 10 }} data-tour="notes-module">
            <h2 style={{ margin: 0, fontSize: 17 }}>{s.module ? contentText(locale, s.module.reviewed).say(s.module.title) : t("notes.other")}</h2>
            {s.items.map(item)}
          </section>
        ))}
      </div>
    </div>
  );
}
