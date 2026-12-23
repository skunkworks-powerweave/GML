// My learning: her programmes, modules and activities, current ones first.

import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import type { Text } from "@gml/shared/workbook";
import { onPhone, statusOf, when } from "../../core/words";
import type { Key } from "../../i18n";
import { Card, H, P, Screen } from "../../ui/kit";
import { Banners, Unsent } from "../../ui/parts";
import { months, useApp } from "../../ui/useApp";

export default function Learning() {
  const app = useApp();
  const router = useRouter();
  const { t, open, online } = app;
  if (!open) return null;
  const { store, engine } = open.account;
  const refresh = () => void open.runner.now();
  const records = new Map(store.activities().map((a) => [`${a.enrolmentId}/${a.id}`, a]));
  const enrolments = [...store.enrolments()].sort((a, b) => Number(b.workbook?.current ?? false) - Number(a.workbook?.current ?? false));

  return (
    <Screen onRefresh={refresh} refreshing={engine.sending}>
      <Banners app={app} />
      {app.lock ? (
        <Unsent app={app} open={open} />
      ) : !records.size ? (
        <P>{t(store.lastContact() ? "learning.empty" : "learning.first")}</P>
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
    </Screen>
  );
}
