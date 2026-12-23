// One RTT subject (F16 R2): modules and lessons, readings, quizzes, interactive
// modules and sessions. Reading only: ticks, quizzes, PDFs and videos are on the
// website for now. A web link opens in the phone's browser.

import { Linking, Pressable, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { webHost } from "../../core/rtt";
import { when } from "../../core/words";
import { Button, Card, H, P, Screen } from "../../ui/kit";
import { Banners } from "../../ui/parts";
import { months, useApp, type App } from "../../ui/useApp";
import { missing, useOpened } from "../../ui/useOpened";

function WebLink({ t, title, url }: { t: App["t"]; title: string; url: string | null }) {
  const site = webHost(url);
  if (!site) return null;
  return (
    <>
      <P soft>{t("block.otherSite", { host: site })}</P>
      <P soft>{t("block.needsInternet")}</P>
      <Button title={t("block.open", { title })} onPress={() => void Linking.openURL(url!).catch(() => {})} />
    </>
  );
}

export default function SubjectScreen() {
  const { subject: id } = useLocalSearchParams<{ subject: string }>();
  const app = useApp();
  const router = useRouter();
  const { t, open, online } = app;
  const got = useOpened(open, online, id, (rtt) => rtt.openSubject(id));
  if (!open) return null;
  const { rtt } = open.account;
  const subject = app.lock ? null : rtt.subject(id);
  const state = (done: boolean) => t(done ? "rtt.done" : "rtt.notDone");
  return (
    <Screen>
      <Stack.Screen options={{ title: subject?.name ?? "" }} />
      <Banners app={app} />
      <P soft>{t("rtt.programme")}</P>
      {!subject ? (
        app.lock ? null : <P live>{t(missing(got, "rtt.gone"))}</P>
      ) : (
        <>
          <H>{subject.name}</H>
          <P soft>{[subject.code, subject.phase, subject.term, subject.taughtIn].filter(Boolean).join(" · ")}</P>
          {subject.modules.map((m) => (
            <View key={m.id} style={{ gap: 8 }}>
              <H small>{t("rtt.module", { number: m.sequence, title: m.title })}</H>
              {m.id === subject.resumeModuleId ? <P soft>{t("rtt.resume")}</P> : null}
              {m.description ? <P soft>{m.description}</P> : null}
              {m.lessons.map((l) => (
                <Pressable key={l.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/lesson/[subject]/[lesson]", params: { subject: id, lesson: l.id } })}>
                  <Card>
                    <P>{l.title}</P>
                    <P soft>{`${state(l.done)} · ${t(rtt.onPhone(l.id) ? "kept.all" : "kept.none")}`}</P>
                  </Card>
                </Pressable>
              ))}
            </View>
          ))}
          {subject.readings.length ? <H small>{t("rtt.readings")}</H> : null}
          {subject.readings.map((r) => (
            <Card key={r.id}>
              <P>{r.title}</P>
              <P soft>{state(r.done)}</P>
              {r.kind === "pdf" ? <P soft>{t("rtt.pdf")}</P> : null}
              <WebLink t={t} title={r.title} url={r.url} />
            </Card>
          ))}
          {subject.assessments.length ? <H small>{t("rtt.quizzes")}</H> : null}
          {subject.assessments.map((q) => (
            <Card key={q.id}>
              <P>{q.title}</P>
              {q.bestScore !== null ? <P soft>{t("rtt.best", { score: q.bestScore })}</P> : null}
              {q.passed ? <P soft>{t("rtt.passed")}</P> : null}
              <P soft>{t("rtt.onWebsite")}</P>
            </Card>
          ))}
          {subject.scorm.length ? <H small>{t("rtt.scorm")}</H> : null}
          {subject.scorm.map((x) => (
            <Card key={x.id}>
              <P>{x.title}</P>
              <P soft>{t("rtt.onWebsite")}</P>
            </Card>
          ))}
          {subject.sessions.length ? <H small>{t("rtt.sessions")}</H> : null}
          {subject.sessions.map((s) => (
            <Card key={s.id}>
              <P>{s.title}</P>
              <P soft>{[s.scheduledAt ? when(s.scheduledAt, months(t)) : null, s.type, s.attendance ? t(`rtt.${s.attendance}`) : null].filter(Boolean).join(" · ")}</P>
              <WebLink t={t} title={s.title} url={s.link} />
            </Card>
          ))}
          <P soft>{t("rtt.ticks")}</P>
          <P soft>{t("rtt.website")}</P>
        </>
      )}
    </Screen>
  );
}
