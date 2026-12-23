// My record: a teacher's RTT learning, quizzes and ASCEND assessments, then
// enrolments with attendance and phases, finished workbook activities and
// assignments. The last copy, read only. Never an answer.

import { View } from "react-native";
import type { Text } from "@gml/shared/workbook";
import { when } from "../core/words";
import { word } from "../ui/ascend";
import { Card, H, P, Screen } from "../ui/kit";
import { Banners } from "../ui/parts";
import { months, useApp } from "../ui/useApp";
import { useFetched, whyNot } from "../ui/useOnline";

export default function Record() {
  const app = useApp();
  const { t, open, online } = app;
  const got = useFetched(open, online, (o) => o.account.ascend.refresh());
  if (!open) return null;
  const record = app.lock ? null : open.account.ascend.me()?.record;
  const day = (iso: string) => when(iso, months(t));
  const learning = record?.learning;
  // Under their own headings, never among the workbook.
  const taken = [
    { key: "record.quizzes" as const, list: record?.quizzes ?? [] },
    { key: "record.assessments" as const, list: record?.assessments ?? [] },
  ].filter((x) => x.list.length);
  return (
    <Screen>
      <Banners app={app} />
      {!record ? (
        app.lock ? null : <P live>{t(whyNot(got))}</P>
      ) : !learning?.subjects.length && !taken.length && !record.programmes.length && !record.workbook.length && !record.assignments.length ? (
        <P>{t("record.none")}</P>
      ) : null}
      {learning ? <H small>{t("record.learning")}</H> : null}
      {learning ? <P soft>{learning.subjects.length ? t("record.lessonsSummary", { done: learning.lessonsDone, total: learning.lessonsTotal }) : t("record.noSubjects")}</P> : null}
      {learning?.subjects.map((s) => (
        <Card key={s.id}>
          <P>{s.name}</P>
          <P soft>{`${s.phase} · ${s.term}`}</P>
          {s.lessonsTotal ? <P soft>{t("rtt.lessons", { done: s.lessonsDone, total: s.lessonsTotal })}</P> : null}
          {s.readingsTotal ? <P soft>{t("rtt.readingsCount", { done: s.readingsDone, total: s.readingsTotal })}</P> : null}
          {s.quizzesTotal ? <P soft>{t("rtt.quizzesCount", { done: s.quizzesPassed, total: s.quizzesTotal })}</P> : null}
          {s.modulesTotal ? <P soft>{t("record.modules", { done: s.modulesCompleted, total: s.modulesTotal })}</P> : null}
          {s.sessionsMarked ? <P soft>{t("rtt.sessionsCount", { done: s.sessionsPresent, total: s.sessionsMarked })}</P> : null}
        </Card>
      ))}
      {taken.map(({ key, list }) => (
        <View key={key} style={{ gap: 8 }}>
          <H small>{t(key)}</H>
          {list.map((q, i) => (
            <Card key={i}>
              <P>{q.title}</P>
              <P soft>{`${t(q.passed ? "rtt.passed" : "quiz.notPassed")} · ${t("record.tries", { count: q.attempts, date: day(q.lastAt) })}`}</P>
            </Card>
          ))}
        </View>
      ))}
      {record?.programmes.map((p) => (
        <Card key={p.enrolmentId}>
          <H small>{p.programmeName}</H>
          <P soft>{`${p.cohortLabel} · ${word(t, p.status)}`}</P>
          <P>{t("record.attended", { attended: p.attended, held: p.held })}</P>
          {p.phases.map((ph) => (
            <P key={ph.label} soft>{`${ph.label}: ${word(t, ph.status)}`}</P>
          ))}
        </Card>
      ))}
      {record?.workbook.length ? <H small>{t("record.workbook")}</H> : null}
      {record?.workbook.map((w, i) => (
        <Card key={i}>
          <P>{app.say(w.title as Text, w.reviewed)}</P>
          <P soft>{t("record.version", { version: w.versionNo, date: day(w.date) })}</P>
        </Card>
      ))}
      {record?.assignments.length ? <H small>{t("record.assignments")}</H> : null}
      {record?.assignments.map((a) => (
        <Card key={a.id}>
          <P>{a.title}</P>
          <P soft>{`${word(t, a.status)} · ${day(a.at)}`}</P>
        </Card>
      ))}
      {learning ? <P soft>{t("record.website")}</P> : null}
    </Screen>
  );
}
