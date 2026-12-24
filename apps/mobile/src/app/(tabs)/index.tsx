// My learning: her programmes, modules and activities, current ones first. A
// person in RTT too chooses which programme is shown (F16 R1).

import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import type { Text } from "@gml/shared/workbook";
import { programmeShown, type Programme } from "../../core/rtt";
import { onPhone, statusOf, when } from "../../core/words";
import type { Key } from "../../i18n";
import { emit } from "../../native/app";
import { StaffWork } from "../../ui/ascend";
import { Intro } from "../../ui/Intro";
import { Card, H, P, Screen, Tick } from "../../ui/kit";
import { Banners, Unsent } from "../../ui/parts";
import { Assessments } from "../../ui/Quizzes";
import { RttHome } from "../../ui/RttHome";
import { TaskList } from "../../ui/Tasks";
import { useOpened } from "../../ui/useOpened";
import { useFetched } from "../../ui/useOnline";
import { months, useApp } from "../../ui/useApp";

export default function Learning() {
  const app = useApp();
  const router = useRouter();
  const { t, open, online } = app;
  // The RTT list also when a sync run could not finish: a subject that is no longer hers leaves (F14 row 11).
  useOpened(open, online, "rtt", (rtt) => rtt.refresh());
  // Her assessments come with sessions and My record; a copy a minute old is enough.
  useFetched(open, online, (o) => o.account.ascend.refresh(60_000));
  if (!open) return null;
  const { store, engine } = open.account;
  // Not in front of work that has not arrived. A full phone cannot remember that she has left it.
  if (!store.setting("intro") && !app.lock && !store.full && !store.unsent()) return <Intro app={app} open={open} />;
  const refresh = () => {
    void open.runner.now();
    void open.account.ascend.refresh().then(emit);
  };
  const records = new Map(store.activities().map((a) => [`${a.enrolmentId}/${a.id}`, a]));
  const enrolments = [...store.enrolments()].sort((a, b) => Number(b.workbook?.current ?? false) - Number(a.workbook?.current ?? false));

  const { programme, both } = programmeShown(enrolments, open.account.rtt.home(), store.setting<Programme>("programme"));
  const choose = (to: Programme) => (store.set("programme", to), emit());

  return (
    <Screen onRefresh={refresh} refreshing={engine.sending}>
      <Banners app={app} />
      {!app.lock && both ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={t("programme.switch")} style={{ gap: 8 }}>
          <Tick one title={enrolments.find((e) => e.workbook)!.programmeName} on={programme === "ascend"} onPress={() => choose("ascend")} />
          <Tick one title={t("rtt.programme")} on={programme === "rtt"} onPress={() => choose("rtt")} />
        </View>
      ) : null}
      {app.lock ? (
        <Unsent app={app} open={open} />
      ) : programme === "rtt" ? (
        <RttHome app={app} open={open} />
      ) : !records.size ? (
        <>
          <P>{t(store.lastContact() ? "learning.empty" : "learning.first")}</P>
          <StaffWork t={t} open={open} />
        </>
      ) : (
        enrolments.map((e) =>
          e.workbook ? (
            <View key={e.id} style={{ gap: 12 }}>
              <H>{e.programmeName}</H>
              {!e.workbook.current ? <P soft>{t("learning.earlier", { cohort: e.cohortLabel })}</P> : null}
              {e.workbook.modules.map((module) => (
                <View key={module.id} style={{ gap: 8 }}>
                  <H small>{app.say(module.title as Text, module.reviewed)}</H>
                  {module.counts ? <P soft>{t("learning.count", { done: module.counts.done, required: module.counts.required })}</P> : null}
                  {module.activities.map((id) => {
                    const a = records.get(`${e.id}/${id}`);
                    if (!a) return null;
                    const status = statusOf(store, { enrolment: e.id, activity: id }, { online, sending: engine.sending, blocked: Boolean(open.runner.blocked) });
                    // shortcut: each redraw reads the kept content of every activity; keep the answer by version if a long list stutters.
                    const kept = onPhone(store, { enrolment: e.id, activity: id }, (media) => open.downloads.ready(media) !== null);
                    return (
                      <Pressable
                        key={id}
                        accessibilityRole="button"
                        onPress={() => router.push({ pathname: "/activity/[enrolment]/[activity]", params: { enrolment: e.id, activity: id } })}
                      >
                        <Card>
                          <H small>{app.say(a.title, a.reviewed)}</H>
                          <P soft>{`${t(a.required ? "learning.required" : "learning.optional")} · ${t(`state.${a.state}` as Key)}`}</P>
                          <P soft>{t(`kept.${kept}`)}</P>
                          {status && status !== "synced" ? <P>{t(`status.${status}`, { date: a.work?.submittedAt ? when(a.work.submittedAt, months(t)) : "" })}</P> : null}
                        </Card>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          ) : null,
        )
      )}
      {app.lock || (both && programme !== "ascend") ? null : <Assessments app={app} open={open} />}
      {app.lock ? null : <TaskList app={app} open={open} ascend={both ? programme === "ascend" : undefined} />}
    </Screen>
  );
}
