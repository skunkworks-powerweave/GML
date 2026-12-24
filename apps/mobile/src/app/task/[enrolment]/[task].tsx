// One ordinary task (F16 R6; plan F9): her text, a link, photos or PDFs, its
// state and the feedback. It is written and sent without a network. Where the
// text was changed on another device both versions are shown and she chooses.

import { useEffect, useState } from "react";
import { Share } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import type { AttachError } from "../../../core/uploads";
import { taskStatus } from "../../../core/words";
import { addFile, discardChange, emit, removeFile } from "../../../native/app";
import { Banner, Button, Card, confirm, Field, H, P, Row, Screen } from "../../../ui/kit";
import { Banners, OpenFile, refusedText, Unsent } from "../../../ui/parts";
import { dueText, stateKey } from "../../../ui/Tasks";
import { useApp } from "../../../ui/useApp";

/** The server's limit (DRAFT_MAX in the sync contract). */
const MAX = 20_000;

export default function TaskScreen() {
  const { enrolment, task: id } = useLocalSearchParams<{ enrolment: string; task: string }>();
  const app = useApp();
  const { t, open, online } = app;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<AttachError | null>(null);
  // Also when GML did not take something: the other version is what it holds now.
  const notTaken = open?.account.store.kept().length ?? 0;
  useEffect(() => {
    if (open) void open.account.ascend.refresh().then(emit);
  }, [online, open?.account, notTaken]);
  if (!open) return null;
  const { store, engine } = open.account;
  const spot = { enrolment, task: id };
  const shown = app.lock ? null : store.taskShown(spot);
  if (!shown) {
    return (
      <Screen>
        <Banners app={app} />
        {app.lock ? <Unsent app={app} open={open} /> : <P live>{t("tasks.gone")}</P>}
      </Screen>
    );
  }
  const { task, body, linkUrl, files, editable, refused, choose } = shown;
  const status = taskStatus(store, spot, { online, sending: engine.sending, blocked: Boolean(open.runner.blocked) });
  // The sending that went with refused words says only "an earlier change": the first reason is the telling one.
  const elsewhere = refused.some((r) => r.refused === "changed_elsewhere");
  const why = elsewhere ? "changed_elsewhere" : refused[0]?.refused;
  // Her refused words. Where the task takes no work now they are not in any box, so they are shown.
  const last = refused.at(-1)?.change;
  const mine = editable ? body : last && (last.kind === "task" || last.kind === "taskSubmit") ? [last.body, last.linkUrl].filter(Boolean).join("\n\n") : "";
  const other = task.latest;
  const send = () =>
    confirm(t("tasks.sendAsk"), t("tasks.send"), t("cancel"), () => {
      store.taskSend(spot);
      void open.runner.now();
    });
  const attach = async () => {
    setBusy(true);
    setFailed(null);
    setFailed(await addFile(open, spot));
    setBusy(false);
  };
  return (
    <Screen>
      <Stack.Screen options={{ title: task.programmeName }} />
      <Banners app={app} />
      <H>{task.title}</H>
      <P soft>{[task.dueOn ? dueText(t, task.dueOn) : null, t(stateKey(task))].filter(Boolean).join(" · ")}</P>
      <P soft>{t(task.requiresReview ? "tasks.reviewed" : "tasks.notReviewed")}</P>
      {task.instructions ? <P>{task.instructions}</P> : null}
      {task.feedback ? (
        <Card>
          <H small>{t("activity.feedback")}</H>
          <P>{task.feedback}</P>
        </Card>
      ) : null}
      {status && status !== "received" ? <P live>{t(`status.${status}`)}</P> : null}
      {why ? (
        <Banner>
          <P>{t("refused.title")}</P>
          <P>{refusedText(t, why)}</P>
          {!editable && mine ? <P>{mine}</P> : null}
          {elsewhere ? (
            <>
              <P soft>{t("tasks.other")}</P>
              <P>{other?.body ?? ""}</P>
              {other?.linkUrl ? <P>{other.linkUrl}</P> : null}
              {editable ? (
                <>
                  <Button title={t("tasks.keepMine")} onPress={() => store.taskDraft(spot, body, linkUrl, true)} />
                  <Button title={t("tasks.useOther")} onPress={() => confirm(t("tasks.useOtherAsk"), t("tasks.useOther"), t("cancel"), () => store.taskDraft(spot, other?.body ?? "", other?.linkUrl ?? "", true))} />
                </>
              ) : null}
            </>
          ) : null}
          <Row>
            {mine ? <Button title={t("share")} onPress={() => void Share.share({ message: mine })} /> : null}
            <Button kind="danger" title={t("refused.remove")} onPress={() => confirm(t("refused.removeConfirm"), t("refused.remove"), t("cancel"), () => refused.forEach((r) => discardChange(open, r.change.id)))} />
          </Row>
        </Banner>
      ) : null}
      {editable ? (
        <>
          <Field label={t("tasks.answer")} multiline maxLength={MAX} value={body} onChangeText={(text) => store.taskDraft(spot, text, linkUrl)} />
          <P soft>{t("activity.counter", { count: body.length, max: MAX })}</P>
          <Field label={t("tasks.link")} keyboardType="url" autoCapitalize="none" autoCorrect={false} maxLength={500} value={linkUrl} onChangeText={(link) => store.taskDraft(spot, body, link)} />
        </>
      ) : (
        <>
          {body ? <P>{body}</P> : null}
          {linkUrl ? <P>{linkUrl}</P> : null}
        </>
      )}
      {files.map((f) => {
        const name = f.name ?? t("upload.unnamed");
        return (
          <Card key={f.id}>
            <P>{f.pending ? t("upload.notSent", { name }) : name}</P>
            {f.pending ? null : <OpenFile app={app} from="documents" id={f.id} title={name} type={f.type} />}
            {editable ? <Button title={t("upload.remove")} label={`${t("upload.remove")}: ${name}`} onPress={() => confirm(t("upload.removeConfirm"), t("upload.remove"), t("cancel"), () => removeFile(open, spot, f.id))} /> : null}
          </Card>
        );
      })}
      {editable ? (
        <>
          <P soft>{t("upload.limits")}</P>
          {store.again(spot) ? <P soft>{t("upload.again")}</P> : null}
          <Button title={t("upload.add")} disabled={busy} onPress={() => void attach()} />
          {failed ? <P bad live>{t(`upload.${failed}`)}</P> : null}
          <Button kind="primary" title={t("tasks.send")} disabled={choose || shown.sending !== null || !(body.trim() || linkUrl.trim() || files.length)} onPress={send} />
        </>
      ) : null}
    </Screen>
  );
}
