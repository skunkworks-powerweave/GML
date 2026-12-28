// What several screens show: the banners, what is written and not yet received,
// and the download of one video or picture.

import { Share, View } from "react-native";
import { useRouter } from "expo-router";
import { fieldsOf, labelText } from "@gml/shared/workbook";
import type { Place, Queued, Value } from "../core/store";
import { notReceived, stillThere, when } from "../core/words";
import type { Key } from "../i18n";
import { discardChange, type Open } from "../native/app";
import { Banner, Button, Card, confirm, H, P, Row } from "./kit";
import { months, type App } from "./useApp";

export function Banners({ app }: { app: App }) {
  const { t, open, online, lock, clock } = app;
  const router = useRouter();
  const blocked = open?.runner.blocked;
  return (
    <>
      {!online ? <P soft live>{t("sync.offline")}</P> : null}
      {open?.account.store.full ? (
        <Banner>
          <P>{t("error.full")}</P>
        </Banner>
      ) : null}
      {blocked === "signin" ? (
        <Banner>
          <P>{t("signIn.ended")}</P>
          <Button title={t("signIn.again")} onPress={() => router.push("/sign-in")} />
        </Banner>
      ) : null}
      {blocked === "password" ? (
        <Banner>
          <P>{t("password.banner")}</P>
        </Banner>
      ) : null}
      {blocked === "update" ? (
        <Banner>
          <P>{t("update.banner")}</P>
        </Banner>
      ) : null}
      {lock ? (
        <Banner>
          <P>{t(lock === "account" ? "locked.account" : lock === "clock" ? "locked.clock" : "locked.expired")}</P>
        </Banner>
      ) : null}
    </>
  );
}

export const refusedText = (t: App["t"], error: string) => {
  const known = ["closed", "enrolment_closed", "no_consent", "revision_conflict", "depends_failed", "already_submitted", "too_old", "invalid_answers", "too_many", "no_file", "changed_elsewhere", "too_long", "invalid_link", "empty", "not_open"];
  return t((known.includes(error) ? `refused.${error}` : "refused.other") as Key);
};

/** The words of her change, with the question they answer when that is on the phone. */
export function textOf(app: App, open: Open, row: Queued): string {
  const c = row.change;
  if (c.kind === "note") return c.body;
  if (c.kind === "task" || c.kind === "taskSubmit") return [c.body, c.linkUrl].filter(Boolean).join("\n\n");
  if (c.kind === "file" || c.kind === "fileRemove") return c.name ?? app.t("upload.unnamed");
  if (c.kind !== "answers" && c.kind !== "submit") return "";
  const content = "activityId" in c ? open.account.store.content({ enrolment: c.enrolmentId, activity: c.activityId }) : null;
  const fields = new Map(content?.definition.parts.length ? fieldsOf(content.definition).map((f) => [f.key, f]) : []);
  return Object.entries(c.answers as Record<string, Value>)
    .map(([key, v]) => {
      const field = fields.get(key);
      const words = Array.isArray(v) ? v.map((id) => (field?.options?.some((o) => o.id === id) ? app.say(field.options.find((o) => o.id === id)!.label, content!.definition.reviewed) : id)).join(", ") : v;
      return field ? `${app.say(labelText(field.labels), content!.definition.reviewed)}\n${words}` : words;
    })
    .join("\n\n");
}

const KIND: Partial<Record<Queued["change"]["kind"], Key>> = {
  note: "unsent.note",
  noteDelete: "unsent.deleteNote",
  finish: "unsent.done",
  parts: "unsent.parts",
  submit: "unsent.submit",
  file: "unsent.file",
  fileRemove: "unsent.fileRemove",
  rttTick: "unsent.tick",
  task: "unsent.task",
  taskSubmit: "unsent.submit",
};

/**
 * What she wrote or did and GML has not received. Readable and copyable also when everything else is locked. On an
 * activity's own screen only what was refused; `all` where that screen cannot show the activity.
 */
export function Unsent({ app, open, of, all = !of }: { app: App; open: Open; of?: Place; all?: boolean }) {
  const { t } = app;
  const { store } = open.account;
  const router = useRouter();
  const rows = notReceived(store, of ?? null, all);
  // A quiz is not in the queue: she sends it from its own screen.
  const quizzes = of ? [] : store.quizzesWaiting();
  if (!rows.length && !quizzes.length) return of ? null : <P soft>{t("unsent.none")}</P>;
  return (
    <View style={{ gap: 8 }}>
      <H small>{t(all ? "unsent.title" : "refused.title")}</H>
      {quizzes.map((q) => (
        <Card key={q.slug}>
          <P>{q.sent ? q.title : t("quiz.waiting", { title: q.title })}</P>
          <P soft>{t(q.sent ? "quiz.mayHave" : "quiz.fromItsScreen")}</P>
          {app.lock ? null : <Button title={t("quiz.open")} label={`${t("quiz.open")}: ${q.title}`} onPress={() => router.push({ pathname: "/quiz/[slug]", params: q.subject ? { slug: q.slug, subject: q.subject } : { slug: q.slug } })} />}
        </Card>
      ))}
      {rows.map((row) => {
        const text = of && !all && stillThere(store, of, row) ? "" : textOf(app, open, row);
        const kind = KIND[row.change.kind];
        const file = row.change.kind === "file" || row.change.kind === "fileRemove";
        return (
          <Card key={row.seq}>
            {row.title ? <P soft>{app.say(row.title)}</P> : null}
            {kind ? <P soft>{t(kind)}</P> : null}
            {row.refused ? <P bad>{refusedText(t, row.refused)}</P> : null}
            {text ? <P>{text}</P> : null}
            {row.change.kind === "rttTick" ? <P>{t(row.change.done ? "rtt.done" : "rtt.notDone")}</P> : null}
            <Row>
              {text && !file ? <Button title={t("share")} onPress={() => void Share.share({ message: text })} /> : null}
              {row.refused ? (
                <Button
                  kind="danger"
                  title={t("refused.remove")}
                  onPress={() => confirm(t(file ? "refused.removeFileConfirm" : "refused.removeConfirm"), t("refused.remove"), t("cancel"), () => discardChange(open, row.change.id))}
                />
              ) : null}
            </Row>
          </Card>
        );
      })}
    </View>
  );
}

/** Opens a picture or PDF on a screen of its own; one that is kept here also without a network. */
export function OpenFile({ app, from, id, title, type, kept = false }: { app: App; from: "media" | "documents"; id: string; title: string; type?: string; kept?: boolean }) {
  const router = useRouter();
  const can = app.online || kept;
  return (
    <>
      <Button title={app.t("block.open", { title })} disabled={!can} onPress={() => router.push({ pathname: "/file/[from]/[id]", params: { from, id, title, type: type ?? "" } })} />
      {can ? null : <P soft>{app.t("block.needsInternet")}</P>}
    </>
  );
}

export const megabytes = (bytes: number) => Math.max(0.1, bytes / 1_048_576).toFixed(1);

export const whyFailed = (error: string): Key => (["no_space", "wifi", "network", "checksum", "not_ready"].includes(error) ? (`download.${error}` as Key) : "download.failed");

export function Download({ app, open, mediaId }: { app: App; open: Open; mediaId: string }) {
  const { t } = app;
  const { downloads } = open;
  const info = open.account.store.media().find((m) => m.id === mediaId);
  const state = downloads.state(mediaId);
  const get = (title: Key) => <Button kind="primary" title={t(title)} onPress={() => void downloads.start(mediaId)} />;
  const remove = <Button title={t("download.remove")} onPress={() => downloads.remove(mediaId)} />;
  const size = info?.download ? <P soft>{t("sync.size", { size: megabytes(info.download.bytes) })}</P> : null;
  if (state.is === "downloading")
    return (
      <Row>
        <P live>{t("content.downloading", { percent: state.percent })}</P>
        <Button title={t("download.pause")} onPress={() => downloads.pause(mediaId)} />
        {remove}
      </Row>
    );
  if (state.is === "done" || state.is === "update")
    return (
      <Row>
        <P>{t(app.lock ? "content.expired" : state.is === "done" ? "content.available" : "content.update")}</P>
        {state.is === "update" ? get("download.get") : null}
        {remove}
        {app.clock && !app.lock ? <P soft>{t("sync.until", { date: when(new Date(Date.now() + Math.max(0, app.clock.allow - app.clock.elapsed)).toISOString(), months(t)) })}</P> : null}
      </Row>
    );
  if (!info?.offlineAllowed || !info.download) return info?.offlineAllowed ? <P soft>{t("download.not_ready")}</P> : null;
  if (state.is === "queued")
    return (
      <Row>
        <P>{t("download.queued")}</P>
        <Button title={t("download.pause")} onPress={() => downloads.pause(mediaId)} />
        {remove}
      </Row>
    );
  if (state.is === "none")
    return (
      <Row>
        {size}
        {get("download.get")}
      </Row>
    );
  const why = state.is === "failed" ? whyFailed(state.error) : null;
  return (
    <Row>
      <P bad={state.is === "failed"}>{why ? t(why) : t("content.paused")}</P>
      {size}
      {get("download.resume")}
      {remove}
    </Row>
  );
}
