// One RTT lesson (F16 R3). Its text is drawn as the website draws it: plain
// text with the author's line breaks, never as markup, and nothing in it opens.

import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Button, H, P, Row, Screen } from "../../../ui/kit";
import { Banners } from "../../../ui/parts";
import { RttTick } from "../../../ui/RttTick";
import { useApp } from "../../../ui/useApp";
import { missing, useOpened } from "../../../ui/useOpened";

export default function LessonScreen() {
  const { subject, lesson } = useLocalSearchParams<{ subject: string; lesson: string }>();
  const app = useApp();
  const router = useRouter();
  const { t, open, online } = app;
  const got = useOpened(open, online, `${subject}/${lesson}`, (rtt) => rtt.openLesson(subject, lesson));
  if (!open) return null;
  const view = app.lock ? null : open.account.rtt.lesson(subject, lesson);
  const kept = view?.kept;
  const to = (id: string) => router.replace({ pathname: "/lesson/[subject]/[lesson]", params: { subject, lesson: id } });
  return (
    <Screen>
      <Stack.Screen options={{ title: view?.subjectName ?? "" }} />
      <Banners app={app} />
      <P soft>{t("rtt.programme")}</P>
      {!view ? (
        // The whole subject gone says so (F14 row 11).
        app.lock ? null : <P live>{t(missing(got, open.account.rtt.subject(subject) ? "rtt.lessonGone" : "rtt.gone"))}</P>
      ) : (
        <>
          <H>{view.title}</H>
          <P soft>{`${t("rtt.module", { number: view.moduleSequence, title: view.moduleTitle })} · ${t("rtt.position", { number: view.position, total: view.total })}`}</P>
          {!kept ? (
            <P live>{t(missing(got, "rtt.lessonGone"))}</P>
          ) : (
            <>
              {kept.video ? <P soft>{t("rtt.video")}</P> : null}
              {kept.body ? <P>{kept.body}</P> : <P soft>{t("rtt.noBody")}</P>}
            </>
          )}
          <RttTick app={app} open={open} item="lesson" id={lesson} title={view.title} done={view.done} can={Boolean(open.account.rtt.home()?.subjects.find((s) => s.id === subject)?.progress)} />
          <Row>
            {view.previousId ? <Button title={t("rtt.previous")} onPress={() => to(view.previousId!)} /> : null}
            {view.nextId ? <Button kind="primary" title={t("activity.next")} onPress={() => to(view.nextId!)} /> : null}
          </Row>
          <Button title={t("rtt.backToSubject")} onPress={() => router.dismissTo({ pathname: "/subject/[subject]", params: { subject } })} />
        </>
      )}
    </Screen>
  );
}
