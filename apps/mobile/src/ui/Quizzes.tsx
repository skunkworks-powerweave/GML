// Her ASCEND assessments on My learning (F16 R7). From the last copy of
// bootstrap; a practice quiz is done on the website. An RTT quiz is listed with
// its subject.

import { View } from "react-native";
import { useRouter } from "expo-router";
import type { Open } from "../native/app";
import { Button, Card, H, P } from "./kit";
import type { App } from "./useApp";

export function Assessments({ app, open }: { app: App; open: Open }) {
  const { t } = app;
  const router = useRouter();
  const list = open.account.ascend.me()?.assessments ?? [];
  if (!list.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <H small>{t("record.assessments")}</H>
      {list.map((q) => (
        <Card key={q.slug}>
          <P>{q.title}</P>
          <P soft>{`${q.programmeName} · ${q.attempts ? t(q.passed ? "quiz.taken" : "quiz.takenNotPassed", { count: q.attempts }) : t("quiz.notTaken")}`}</P>
          {q.practice ? (
            <P soft>{t("rtt.onWebsite")}</P>
          ) : q.canTake || open.account.store.quiz(q.slug) ? (
            <Button title={t("quiz.take")} label={`${t("quiz.take")}: ${q.title}`} onPress={() => router.push({ pathname: "/quiz/[slug]", params: { slug: q.slug } })} />
          ) : null}
        </Card>
      ))}
    </View>
  );
}
