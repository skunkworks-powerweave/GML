// One activity (plan F9, F11): one part at a time, Back and Next, and on the
// last step the check before Submit, or "Mark as done". The same rules as the
// website (packages/shared). The server decides everything again.

import { useEffect, useState } from "react";
import { View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { checkAnswers, checkCards, fieldsOf, isQuestion, labelText, partsProgress, visibleParts, type AnswerProblem } from "@gml/shared/workbook";
import type { VersionResponse } from "@gml/shared/api-contracts/app/versions";
import { blockOfCopy, forPhone } from "../../../core/blocks";
import { CHECK, changeFirst, isOf, may, start, statusOf, stepOf, when } from "../../../core/words";
import { BlockView, Copies, type Kit } from "../../../ui/Block";
import { Banner, Button, Card, confirm, H, P, Row, Screen } from "../../../ui/kit";
import { Banners, Unsent } from "../../../ui/parts";
import { months, useApp } from "../../../ui/useApp";

export default function ActivityScreen() {
  const params = useLocalSearchParams<{ enrolment: string; activity: string }>();
  const app = useApp();
  const router = useRouter();
  const { t, open, online } = app;
  const place = { enrolment: params.enrolment, activity: params.activity };
  const store = open?.account.store;
  const record = store?.activity(place);
  const version = store?.versionFor(place) ?? null;
  const stored = store?.content(place) ?? null;
  /** What may not be kept is fetched for the screen while there is a network. */
  const [live, setLive] = useState<VersionResponse | null>(null);
  const wantsLive = online && Boolean(record?.version) && (!stored || stored.media.some((m) => m.available && !m.offlineAllowed));
  useEffect(() => {
    let current = true;
    if (wantsLive) void open?.account.engine.live(place).then((v) => current && v && setLive(v));
    return () => {
      current = false;
    };
  }, [wantsLive, record?.version?.hash, place.enrolment, place.activity]);
  const [step, setStep] = useState<string | null>(null);
  const [problems, setProblems] = useState<AnswerProblem[]>([]);
  const [unfinished, setUnfinished] = useState(false);

  if (!open || !store) return null;
  const title = record ? app.say(record.title) : "";
  // Which programme this is stays in sight, for a person who is in two (F14 row 8).
  const programme = store.enrolments().find((e) => e.id === place.enrolment)?.programmeName;
  const header = (
    <>
      <Stack.Screen options={{ title }} />
      {programme ? <P soft>{programme}</P> : null}
    </>
  );
  if (app.lock || !record || !record.version) {
    return (
      <Screen>
        {header}
        <Banners app={app} />
        {!record ? <P>{t("activity.gone")}</P> : !record.version ? <P>{record.opensAt ? t("learning.opens", { date: when(record.opensAt, months(t)) }) : t("state.not_open")}</P> : null}
        <Unsent app={app} open={open} of={place} all />
      </Screen>
    );
  }
  const content = online && live && live.id === version ? live : stored;
  if (!content) {
    return (
      <Screen>
        {header}
        <Banners app={app} />
        <H>{title}</H>
        <P>{t("activity.notOnPhone")}</P>
        <Unsent app={app} open={open} of={place} all />
      </Screen>
    );
  }

  const { definition, unknown } = forPhone(content.definition);
  const say = (x: Parameters<typeof app.say>[0]) => app.say(x, definition.reviewed);
  const answers = store.screen(place);
  const work = record.work;
  const waiting = store.waiting().filter((r) => isOf(r, place));
  const { queued, notStarted, editing, answering, noting } = may(store, place);
  const kit: Kit = { app, open, place, definition, unknown, media: content.media, answers, editing, answering, noting };
  const copies = store.copies().filter((c) => c.enrolmentId === place.enrolment && c.activityId === place.activity);

  const shown = visibleParts(definition, answers);
  const asks = shown.at(-1)?.blocks.some(isQuestion);
  const steps = [...shown.map((p) => p.part.id), ...(answering && asks ? [CHECK] : [])];
  const index = stepOf(store, place, steps, step);
  const at = steps[index];
  const part = shown[index];
  const last = index === steps.length - 1;
  const go = (to: string) => {
    setStep(to);
    setProblems([]);
    setUnfinished(false);
    if (noting && to !== CHECK) store.position(place, { part: to });
  };
  const next = () => {
    if (editing && part) store.tick(place, part.part.id);
    go(steps[index + 1]!);
  };

  const fields = new Map(fieldsOf(definition).map((f) => [f.key, f]));
  const blocks = shown.flatMap((p) => p.blocks);
  const labelOf = (key: string) => {
    const field = fields.get(key);
    if (field) return say(labelText(field.labels));
    const b = blocks.find((x) => x.id === key);
    return b && "label" in b ? say(b.label) : "";
  };
  const words = (key: string) => {
    const v = answers[key];
    if (!Array.isArray(v)) return v ?? "";
    const options = fields.get(key)?.options;
    return v.map((id) => options?.find((o) => o.id === id)).map((o, i) => (o ? say(o.label) : v[i])).join(", ");
  };
  /** Where a question is asked. */
  const partOf = (key: string) => shown.find((p) => p.blocks.some((b) => b.id === (fields.get(key)?.block ?? key)))?.part.id ?? steps[0]!;
  const refused = store.kept().some((r) => isOf(r, place));
  /** Her files, also those still on their way: what the check page lists is what is submitted. */
  const files = store.attached(place);
  const upload = blocks.find((b) => b.type === "upload");
  const unchanged = changeFirst(store, place);
  const submit = () => {
    const check = checkAnswers(definition, answers, "submit");
    if (!check.ok) return setProblems(check.problems);
    setProblems([]);
    setStep(at!); // she stays here, whatever becomes of an older refusal
    store.submit(place, answers, files.map((f) => f.id));
    void open.runner.now();
  };
  const finish = () => {
    const passed = [...store.done(place), ...(part ? [part.part.id] : [])];
    if (partsProgress(definition, {}, passed).parts.some((p) => !p.finished)) return setUnfinished(true);
    if (part) store.tick(place, part.part.id);
    store.finish(place);
    void open.runner.now();
  };

  const status = statusOf(store, place, { online, sending: open.account.engine.sending, blocked: Boolean(open.runner.blocked) });
  const statusText = status ? t(`status.${status}`, { date: work?.submittedAt ? when(work.submittedAt, months(t)) : "" }) : "";
  const onCheck = answering && last;
  const loose = copies.filter((c) => !blocks.some((b) => b.id === blockOfCopy(c, definition)));
  const problem = (p: AnswerProblem) => {
    if (p.code === "empty") return t("activity.nothing");
    const table = p.code === "required" ? blocks.find((b) => b.id === p.block && b.type === "rows") : undefined;
    const rows = table?.type === "rows" ? table.minRows : undefined;
    return rows
      ? t("activity.problemRows", { question: labelOf(p.block), count: rows })
      : t(p.code === "required" ? "activity.notAnswered" : "activity.checkAnswer", { question: labelOf(p.block) });
  };

  return (
    <Screen key={at} onRefresh={() => void open.runner.now()}>
      {header}
      <Banners app={app} />
      <P soft>{t(`state.${record.state}`)}</P>
      {record.state === "exempt" && record.exemptReason ? <P soft>{t("activity.reason", { reason: record.exemptReason })}</P> : null}
      {record.state === "rejected" ? <P>{t("activity.rejected")}</P> : null}
      {statusText ? <P live={!onCheck || !queued}>{statusText}</P> : null}
      {record.mode === "own" ? <P soft>{t("activity.own")}</P> : record.mode === "read" ? <P soft>{t("activity.closed")}</P> : null}
      {queued === "sent" ? <P soft>{t("activity.sent")}</P> : queued === "queued" ? <P soft>{t("activity.queued")}</P> : null}
      {work?.feedback ? (
        <Card>
          <H small>{t("activity.feedback")}</H>
          <P>{work.feedback}</P>
        </Card>
      ) : null}
      {app.locale !== "en" && !(definition.reviewed as string[] | undefined)?.includes(app.locale) ? <P soft>{t("activity.english")}</P> : null}
      <Unsent app={app} open={open} of={place} />

      {notStarted ? (
        <>
          <H>{say(definition.title)}</H>
          <P>{say(definition.purpose)}</P>
          <Button
            kind="primary"
            title={t("activity.start")}
            onPress={() => {
              start(store, place, steps[0]!);
              setStep(steps[0]!);
              void open.runner.now();
            }}
          />
        </>
      ) : record.mode === "own" && !shown.length ? (
        Object.entries(answers).map(([key]) => <P key={key}>{words(key)}</P>)
      ) : (
        <>
          <P soft>{t("activity.partOf", { current: index + 1, total: steps.length })}</P>
          {part ? (
            <View style={{ gap: 12 }}>
              <H>{say(part.part.title)}</H>
              {part.blocks.map((b) => (
                <BlockView key={b.id} kit={kit} block={b} copies={copies} />
              ))}
            </View>
          ) : null}
          {loose.length ? (
            <View style={{ gap: 8 }}>
              <H small>{t("copy.other")}</H>
              <Copies kit={kit} copies={loose} />
            </View>
          ) : null}

          {onCheck ? (
            <View style={{ gap: 8 }}>
              <H>{t("activity.check")}</H>
              {checkCards(blocks, answers).map((card) => (
                <Card key={card.key}>
                  <P soft>{say(card.title)}</P>
                  {card.lines.map((line) => {
                    const row = line.name ? say(line.name) : line.number !== undefined ? t("block.rowNumber", { number: line.number }) : null;
                    return (
                      <View key={line.key}>
                        {row ? <P soft>{row}</P> : null}
                        <P>{words(line.key) || t("activity.blank")}</P>
                      </View>
                    );
                  })}
                </Card>
              ))}
              {files.length ? (
                <Card>
                  {upload ? <P soft>{say(upload.label)}</P> : null}
                  {files.map((f) => (
                    <P key={f.id}>{f.pending ? t("upload.notSent", { name: f.name ?? t("upload.unnamed") }) : (f.name ?? t("upload.unnamed"))}</P>
                  ))}
                </Card>
              ) : null}
              {Object.keys(answers).some((key) => !blocks.some((b) => b.id === (fields.get(key)?.block ?? key))) ? <P soft>{t("activity.submitHidden")}</P> : null}
              {problems.length ? (
                <Banner>
                  <H small>{t("activity.problems")}</H>
                  {problems.map((p, i) => (
                    <Button key={i} title={problem(p)} onPress={() => go(partOf(p.block))} />
                  ))}
                </Banner>
              ) : null}
              <P soft>{t("activity.submitHelp")}</P>
              {refused ? <P bad>{t("activity.refusedFirst")}</P> : null}
              {unchanged ? <P>{t("activity.changeFirst")}</P> : null}
              <Button kind="primary" title={t("activity.submit")} disabled={queued !== null || unchanged} onPress={submit} />
              {/* The top of the page says it too, out of her sight when she has just pressed the button. */}
              {queued && statusText ? <P live>{statusText}</P> : null}
            </View>
          ) : null}
          {editing && record.donePolicy === "confirm" && last ? (
            <View style={{ gap: 8 }}>
              {unfinished ? <P bad>{t("activity.unfinished")}</P> : null}
              <Button kind="primary" title={t("activity.markDone")} disabled={waiting.some((r) => r.change.kind === "finish")} onPress={finish} />
            </View>
          ) : null}

          <Row>
            {index > 0 ? <Button title={t("activity.back")} onPress={() => go(steps[index - 1]!)} /> : null}
            {!last ? <Button kind="primary" title={t("activity.next")} onPress={next} /> : null}
            <Button title={t("activity.leave")} onPress={() => router.back()} />
          </Row>
        </>
      )}
    </Screen>
  );
}
