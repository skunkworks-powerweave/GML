// The RTT half of My learning: her subjects in curriculum order, with her counts
// and "Continue", as the website's /rtt page.

import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import { continueTo, goOn } from "../core/rtt";
import type { Open } from "../native/app";
import { Button, Card, H, P } from "./kit";
import type { App } from "./useApp";

export function RttHome({ app, open }: { app: App; open: Open }) {
  const { t } = app;
  const router = useRouter();
  const home = open.account.rtt.home();
  if (!home) return null;
  const held = home.next && home.next !== "done" ? open.account.rtt.subject(home.next.subjectId) : null;
  const next = goOn(home.next, held, open.account.store.rttTicks());
  const go = continueTo(next);
  return (
    <View style={{ gap: 12 }}>
      <H>{t("rtt.programme")}</H>
      {go && next && next !== "done" ? (
        <Card>
          <P soft>{next.subjectName}</P>
          <P>{next.title}</P>
          <Button kind="primary" title={t("rtt.continue")} label={`${t("rtt.continue")}: ${next.title}`} onPress={() => router.push(go)} />
        </Card>
      ) : next === "done" ? (
        <P>{t("rtt.allDone")}</P>
      ) : null}
      {home.subjects.map((s) => (
        <Pressable key={s.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/subject/[subject]", params: { subject: s.id } })}>
          <Card>
            <H small>{s.name}</H>
            <P soft>{[s.phase, s.term, s.kept ? t("rtt.kept") : null, s.active ? null : t("rtt.retired")].filter(Boolean).join(" · ")}</P>
            {s.progress ? (
              <P soft>
                {[
                  t("rtt.lessons", { done: s.progress.lessonsDone, total: s.progress.lessonsTotal }),
                  s.progress.readingsTotal ? t("rtt.readingsCount", { done: s.progress.readingsDone, total: s.progress.readingsTotal }) : null,
                  s.progress.quizzesTotal ? t("rtt.quizzesCount", { done: s.progress.quizzesPassed, total: s.progress.quizzesTotal }) : null,
                  s.progress.sessionsMarked ? t("rtt.sessionsCount", { done: s.progress.sessionsPresent, total: s.progress.sessionsMarked }) : null,
                ]
                  .filter(Boolean)
                  .join("\n")}
              </P>
            ) : null}
          </Card>
        </Pressable>
      ))}
    </View>
  );
}
