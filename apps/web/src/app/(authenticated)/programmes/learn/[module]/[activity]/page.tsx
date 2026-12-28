// /programmes/learn/[module]/[activity] -- one workbook activity of hers
// (spec 174; plan D3, D5, E3).
//
// The codes in the address are looked up among her own releases, and
// activityState (lib/workbook) decides what she may see: the activity to work
// on, the activity read only, her own work alone (withdrawn or not completed),
// or nothing. Looking writes nothing; "Start" is a button. ?enrolment= picks
// among her own enrolments, ?error= is looked up in a fixed list, and nothing
// else from the address is used. A trainer's review is shown here as "Reviewed
// on" with their words, or as seen: never as an approval.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { db } from "@gml/db";
import { auth } from "@/auth";
import { fieldsOf, labelText, type Text } from "@gml/shared/workbook";
import { contentText, TAP, TYPED } from "@/components/workbook/content";
import { activityLine, STATE_TONE } from "@/components/workbook/ModuleSection";
import { Player, type PlayerMediaLine } from "@/components/workbook/Player";
import { LeftOnDevice } from "@/components/workbook/saving";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusChip } from "@/components/ui/StatusChip";
import { INTL_LOCALE, type Locale } from "@/i18n/config";
import { isUuid } from "@/lib/ids";
import { stampIst } from "@/lib/ist";
import { currentConsent } from "@/lib/mel/survey";
import { myParticipant } from "@/lib/programmes/participant";
import { PROGRAMME_TIME_ZONE } from "@/lib/rtt/attendance";
import { activityHref, isOpenStatus, participantWork } from "@/lib/workbook/access";
import { attemptFiles } from "@/lib/workbook/files";
import { mediaForPlayer } from "@/lib/workbook/media";
import { myNotes } from "@/lib/workbook/notes";
import { moveToNewVersion } from "@/lib/workbook/release";
import { ownReviews } from "@/lib/workbook/review";
import { activityState, workbookHome } from "@/lib/workbook/state";
import { isCode, participant } from "../../load";
import { moveAction, startAction } from "../../actions";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workbook"))("meta.home") };
}

/** What Start and Move can come back with (actions.ts). */
const ERRORS = ["not_found", "not_open", "closed", "enrolment_closed", "already_submitted", "version_unknown", "revision_conflict", "has_files"];

type Props = {
  params: Promise<{ module: string; activity: string }>;
  searchParams: Promise<{ enrolment?: string | string[]; error?: string | string[]; move?: string | string[] }>;
};

const CARD = { padding: 14, display: "grid", gap: 8, justifyItems: "start" } as const;

export default async function ActivityPage({ params, searchParams }: Props) {
  const userId = await participant("/programmes/learn");
  const at = await params;
  const sp = await searchParams;
  const picked = typeof sp.enrolment === "string" && isUuid(sp.enrolment) ? sp.enrolment : undefined;
  const work = await participantWork(db, userId);
  const row = work.find(
    (r) => isCode(r.module.code, at.module) && isCode(r.activity.code, at.activity) && (!picked || r.enrolment.id === picked),
  );
  if (!row) notFound();

  const t = await getTranslations("workbook");
  const locale = (await getLocale()) as Locale;
  const intl = INTL_LOCALE[locale];
  const when = (d: Date) => d.toLocaleString(intl, { dateStyle: "medium", timeStyle: "short", timeZone: PROGRAMME_TIME_ZONE });
  const day = (iso: string) => new Date(`${iso}T00:00:00+05:30`).toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE });
  const moduleName = contentText(locale).say((row.module.content as { title: Text }).title);
  const moduleLink = (
    <Link href={`/programmes/learn/${encodeURIComponent(row.module.code)}`} style={TAP}>
      {moduleName}
    </Link>
  );

  const a = await activityState(db, userId, row.activity.id, { enrolmentId: picked });
  if (!a) {
    // Not open yet: its title and date are on the home, and nothing else of it.
    const home = await workbookHome(db, userId);
    const later = home.enrolments
      .filter((e) => !picked || e.enrolmentId === picked)
      .flatMap((e) => e.modules.flatMap((m) => m.activities))
      .find((x) => x.activityId === row.activity.id && x.state === "not_open");
    if (!later?.opensAt) notFound();
    return (
      <div>
        <PageHeader eyebrow={moduleLink} title={contentText(locale, later.reviewed).say(later.title)} />
        <div className="page-body">
          <p style={{ fontSize: 13 }}>{activityLine(t, { module: row.module.code, code: row.activity.code, sessionPhase: later.sessionPhase, minutes: later.minutes })}</p>
          <p>{t("page.notOpen", { date: when(later.opensAt) })}</p>
          <Link href="/programmes/learn" style={TAP}>
            {t("home.back")}
          </Link>
        </div>
      </div>
    );
  }

  const def = a.version.definition;
  const { say, plain } = contentText(locale, def.reviewed);
  const enrolmentId = a.enrolment.id;
  const href = activityHref(row.module.code, row.activity.code, enrolmentId);
  const open = a.mode === "work";
  const notStarted = open && a.state === "not_started";
  const revise = open && a.state === "changes_requested";
  // Exempted, or seen on paper: she may still do it digitally.
  const editAnswers = open && (a.state === "in_progress" || a.state === "ready" || ((a.state === "exempt" || Boolean(a.paperOn)) && !a.submittedAt));
  // After sending only a private box can still be written; without one the page is only read.
  const editNotes = open && !notStarted && (editAnswers || def.parts.some((p) => p.blocks.some((b) => b.type === "note")));
  const error = sp.error === undefined ? null : typeof sp.error === "string" && ERRORS.includes(sp.error) ? sp.error : "failed";
  const english = locale !== "en" && !(def.reviewed as string[] | undefined)?.includes(locale);
  const newer = open && !notStarted && a.release.versionId !== a.version.id && !["done", "submitted", "waiting", "rejected"].includes(a.state);
  const preview = newer && sp.move === "1" ? await moveToNewVersion(db, userId, a.activity.id, { apply: false, enrolmentId }) : null;
  const notes = notStarted ? [] : await myNotes(db, userId, { activityId: a.activity.id, enrolmentId });
  const latest = work.find((r) => r.activity.id === a.activity.id && r.enrolment.id === enrolmentId)?.attempts.at(-1);
  const files = latest ? await attemptFiles(db, latest.id) : [];
  // Seen without anything sent says nothing once there is no tick and no paper completion behind it.
  const review = (await ownReviews(db as never, userId)).find((r) => r.enrolmentId === enrolmentId && r.activityId === a.activity.id && r.submissionId === (latest?.id ?? null) && (r.submissionId || a.done));
  // Why she cannot move to the new version, said beside the offer.
  const stays = preview && !preview.ok && preview.error === "has_files" ? preview.error : null;

  const formFields = (
    <>
      <input type="hidden" name="activityId" value={a.activity.id} />
      <input type="hidden" name="enrolmentId" value={enrolmentId} />
      <input type="hidden" name="module" value={row.module.code} />
      <input type="hidden" name="activity" value={row.activity.code} />
    </>
  );
  const openForm = (label: string) => (
    <form action={startAction}>
      {formFields}
      <input type="hidden" name="versionId" value={a.version.id} />
      <button type="submit" className="btn btn-primary" style={{ minHeight: 44 }}>
        {label}
      </button>
    </form>
  );

  const banner =
    a.mode === "own"
      ? t("page.own")
      : a.mode === "read"
        ? t(isOpenStatus(a.enrolment.status) ? "page.stopped" : "page.completed")
        : a.state === "exempt"
          ? [t("page.exempt"), a.exemptReason ? t("activity.reason", { reason: a.exemptReason }) : ""].join(" ")
          : revise
            ? t("page.changes")
            : null;
  // Handed in or finished: when, and what to do next.
  const finished = a.state === "submitted" || a.state === "waiting" || a.state === "done";
  const doneAt = work.find((r) => r.activity.id === a.activity.id && r.enrolment.id === enrolmentId)?.progress?.doneAt;
  const stands =
    a.release.donePolicy === "confirm" && a.state === "done" && doneAt
      ? t("page.doneOn", { date: when(doneAt) })
      : finished && a.submittedAt
        ? t(a.state === "waiting" ? "page.waiting" : "page.submitted", { date: when(a.submittedAt) })
        : a.state === "rejected"
          ? t("page.rejected")
          : null;
  const mine = finished ? (await workbookHome(db, userId)).enrolments.find((e) => e.enrolmentId === enrolmentId) : undefined;
  const next = mine?.modules.flatMap((m) => m.activities.map((x) => ({ ...x, href: activityHref(m.code, x.code, enrolmentId) }))).find((x) => x.activityId === mine.next);

  const fields = fieldsOf(def);
  /** The labels of the questions and of a table's cells, for the move preview. */
  const questions = new Map(fields.map((f): [string, Text] => [f.key, labelText(f.labels)]));
  /** A question of an earlier version may have no wording here: its text is shown, never its id. */
  const labelList = (answers: Record<string, unknown>) => {
    const entries = Object.entries(answers);
    return entries.length ? (
      <ul style={{ margin: 0, paddingLeft: 18, listStyle: "disc" }}>
        {entries.map(([id, value]) => (
          <li key={id} style={TYPED}>
            {questions.has(id) ? say(questions.get(id)!) : [t("move.earlier"), typeof value === "string" ? value : ""].filter(Boolean).join(": ")}
          </li>
        ))}
      </ul>
    ) : (
      <p style={{ margin: 0 }}>{t("move.none")}</p>
    );
  };

  /** Withdrawn or not completed: what she wrote beside its question, and nothing else of the activity. */
  const ownWork = () => {
    const rows = def.parts
      .flatMap((p) => p.blocks)
      .flatMap((b) => {
        if (b.type === "note") {
          const note = notes.find((n) => n.blockId === b.id);
          return note?.body ? [{ id: b.id, label: b.label, value: note.body, private: true }] : [];
        }
        return fields
          .filter((f) => f.block === b.id && Object.hasOwn(a.answers, f.key))
          .map((f) => {
            const v = a.answers[f.key]!;
            const value = Array.isArray(v) ? v.map((id) => f.options?.find((o) => o.id === id)).map((o, i) => (o ? plain(o.label) : v[i])).join(", ") : v;
            return { id: f.key, label: labelText(f.labels), value, private: false };
          });
      });
    return rows.length || files.length ? (
      <dl className="card" style={{ ...CARD, margin: 0, justifyItems: "stretch" }}>
        {rows.map((r) => (
          <div key={r.id}>
            <dt style={{ fontWeight: 600 }}>{say(r.label)}</dt>
            <dd style={{ ...TYPED, margin: 0 }}>{r.value}</dd>
            {r.private ? <dd style={{ margin: 0, fontSize: 12, color: "var(--ink-3)" }}>{t("client.private")}</dd> : null}
          </div>
        ))}
        {files.map((f) => (
          <div key={f.id}>
            <a href={`/api/documents/${f.id}`} target="_blank" rel="noopener noreferrer" style={{ ...TAP, overflowWrap: "anywhere" }}>
              {f.name ?? t("client.unnamedFile")}
            </a>
          </div>
        ))}
      </dl>
    ) : (
      <p>{t("page.ownEmpty")}</p>
    );
  };

  /** Text typed on this device that never reached the server. */
  const onDevice = () => {
    const blocks = def.parts.flatMap((p) => p.blocks);
    return (
      <LeftOnDevice
        userId={userId}
        activityId={a.activity.id}
        enrolmentId={enrolmentId}
        answers={a.answers}
        notes={Object.fromEntries(notes.map((n) => [n.blockId, n.body]))}
        labels={Object.fromEntries(
          blocks.flatMap((b) => (b.type === "note" ? [[b.id, plain(b.label)]] : fields.filter((f) => f.block === b.id).map((f) => [f.key, plain(labelText(f.labels))]))),
        )}
        options={Object.fromEntries(fields.flatMap((f) => (f.options ? [[f.key, Object.fromEntries(f.options.map((o) => [o.id, plain(o.label)]))]] : [])))}
      />
    );
  };

  const player = async () => {
    const media: Record<string, PlayerMediaLine> = Object.fromEntries(
      (await mediaForPlayer(db, a)).map((m) => [
        m.id,
        // A withdrawn record brings no id, caption or transcript with it.
        m.available
          ? { available: true, attribution: m.attribution, licence: m.licence, videoSubmissionId: m.videoSubmissionId, captions: m.captions, chapters: m.chapters, transcript: m.transcript }
          : { available: false, attribution: m.attribution, ...(m.withdrawnOn ? { withdrawnOn: day(m.withdrawnOn) } : {}) },
      ]),
    );
    const viewer = (await auth())?.user;
    const watermark = `${viewer?.name ?? viewer?.email ?? (await getTranslations("video"))("detail.viewer")} · ${stampIst(new Date())}`;
    const me = editAnswers && a.release.donePolicy !== "confirm" ? await myParticipant(db, userId) : null;
    return (
      <Player
        // Not the revision, and not the first attempt's 0 to 1: a re-render while she types must not start the page
        // again. A later attempt is another piece of work, and does.
        key={`${a.version.id}:${editAnswers}:${editNotes}:${Math.max(1, a.attempt)}`}
        userId={userId}
        activityId={a.activity.id}
        enrolmentId={enrolmentId}
        versionId={a.version.id}
        definition={def}
        locale={locale}
        editAnswers={editAnswers}
        editNotes={editNotes}
        policy={a.release.donePolicy}
        consentMissing={me ? !(await currentConsent(db, me.id, false)) : false}
        initial={{
          answers: a.answers,
          parts: a.parts,
          part: a.resume.part,
          video: a.resume.video,
          // Practice picks are never part of what she sent: once she cannot change her work they stay on the server.
          practice: editAnswers ? a.resume.practice : undefined,
          attempt: a.attempt,
          revision: a.revision,
        }}
        watermark={watermark}
        notes={notes.map((n) => ({ block: n.blockId, id: n.id, body: n.body, revision: n.revision }))}
        media={media}
        backHref="/programmes/learn"
        // Work sent back keeps its files on that attempt; the next one starts without.
        uploads={latest?.status === "changes_requested" ? [] : files}
      />
    );
  };

  return (
    <div>
      <PageHeader
        eyebrow={moduleLink}
        title={say(def.title)}
        subtitle={a.mode === "own" ? undefined : say(def.purpose)}
        actions={<StatusChip tone={STATE_TONE[a.state]}>{t(`state.${a.state}`)}</StatusChip>}
      />
      <div className="page-body" style={{ display: "grid", gap: 14, maxWidth: 760 }}>
        <p data-labels style={{ margin: 0, fontSize: 13, color: "var(--ink-3)" }}>
          {activityLine(t, { module: row.module.code, code: row.activity.code, sessionPhase: a.release.sessionPhase, minutes: row.activity.minutes })}
        </p>
        {english ? (
          <p data-english style={{ margin: 0, fontSize: 13 }}>
            {t("page.english")}
          </p>
        ) : null}
        {error ?? stays ? (
          <p role="alert" style={{ margin: 0, color: "var(--rust)" }}>
            {t(`errors.${error ?? stays}`)}
          </p>
        ) : null}
        {banner ? <p style={{ margin: 0 }}>{banner}</p> : null}
        {a.paperOn ? <p style={{ margin: 0 }}>{t("activity.paper", { date: a.paperOn.toLocaleDateString(intl, { dateStyle: "long", timeZone: PROGRAMME_TIME_ZONE }) })}</p> : null}
        {stands ? <p style={{ margin: 0 }}>{stands}</p> : null}
        {next ? (
          <Link href={next.href} className="btn btn-primary" style={{ minHeight: 44, justifySelf: "start" }}>
            <span>{t("page.nextActivity")}</span> <span>{contentText(locale, next.reviewed).say(next.title)}</span>
          </Link>
        ) : null}
        {review ? (
          <section className="card card-hi" style={CARD} data-review>
            <p style={{ margin: 0 }}>
              {review.seen ? t("page.seen") : t("page.reviewedOn", { date: review.at.toLocaleDateString(intl, { dateStyle: "medium", timeZone: PROGRAMME_TIME_ZONE }) })}
            </p>
            {review.comment ? (
              <>
                <h2 className="label">{t("page.feedback")}</h2>
                <p style={TYPED}>{review.comment}</p>
              </>
            ) : null}
          </section>
        ) : null}
        {a.feedback ? (
          <section className="card card-hi" style={CARD}>
            <h2 className="label">{t("page.feedback")}</h2>
            <p style={TYPED}>{a.feedback}</p>
          </section>
        ) : null}
        {revise ? openForm(t("page.revise")) : null}

        {preview?.ok ? (
          <section className="card" style={CARD}>
            <h2 style={{ margin: 0, fontSize: 15 }}>{t("move.fits")}</h2>
            {labelList(preview.moved)}
            <h2 style={{ margin: 0, fontSize: 15 }}>{t("move.left")}</h2>
            {labelList(preview.left)}
            <form action={moveAction}>
              {formFields}
              <input type="hidden" name="toVersionId" value={preview.toVersionId} />
              <button type="submit" className="btn btn-primary" style={{ minHeight: 44 }}>
                {t("move.apply")}
              </button>
            </form>
            <Link href={href} className="btn" style={{ minHeight: 44 }}>
              {t("move.keep")}
            </Link>
          </section>
        ) : newer ? (
          <section className="card" style={CARD}>
            <p style={{ margin: 0 }}>{t("move.offer")}</p>
            <Link href={`${href}&move=1`} className="btn" style={{ minHeight: 44 }}>
              {t("move.preview")}
            </Link>
          </section>
        ) : null}

        {notStarted ? (
          <section className="card" style={CARD} data-tour="learn-start">
            <p style={{ margin: 0 }}>{t("page.startHelp")}</p>
            {openForm(t("page.start"))}
          </section>
        ) : a.mode === "own" ? (
          <>
            {onDevice()}
            {ownWork()}
          </>
        ) : (
          await player()
        )}
      </div>
    </div>
  );
}
