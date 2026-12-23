// Me: who is signed in, the language, and signing out. What has not reached GML
// is never removed without her saying so twice.

import { useState } from "react";
import { useRouter } from "expo-router";
import { when } from "../../core/words";
import { LOCALE_NAMES, LOCALES } from "../../i18n";
import { emit, setLocale, signOut } from "../../native/app";
import { Banner, Button, confirm, H, P, Screen, Tick } from "../../ui/kit";
import { NotifySwitch } from "../../ui/NotifySwitch";
import { Banners, Unsent } from "../../ui/parts";
import { months, useApp } from "../../ui/useApp";
import { useFetched } from "../../ui/useOnline";

export default function Me() {
  const app = useApp();
  const { t, open, locale } = app;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notSent, setNotSent] = useState(false);
  const router = useRouter();
  useFetched(open, app.online, (o) => o.account.ascend.refresh());
  if (!open) return null;
  const kept = open.account.ascend.me();
  const { user, store } = open.account;
  const unsent = store.unsent();
  const end = app.clock && !app.lock ? new Date(Date.now() + Math.max(0, app.clock.allow - app.clock.elapsed)).toISOString() : null;

  const out = async (remove: boolean) => {
    setBusy(true);
    await signOut(remove);
    setBusy(false);
  };
  const send = async () => {
    setBusy(true);
    await open.runner.now();
    setNotSent(store.unsent() > 0);
    setBusy(false);
  };

  return (
    <Screen>
      <Banners app={app} />
      <H>{user.name ?? user.email ?? ""}</H>
      {user.name && user.email ? <P soft>{user.email}</P> : null}
      {end ? <P soft>{t("me.offline", { date: when(end, months(t)) })}</P> : null}

      {kept?.participant ? (
        <>
          <Button title={t("me.sessions")} onPress={() => router.push("/sessions")} />
          <Button title={t("me.record")} onPress={() => router.push("/record")} />
          <Button title={t("me.notes")} onPress={() => router.push("/notes")} />
        </>
      ) : null}
      {/* A teacher has an RTT record also when she is not in ASCEND; staff may have results only. */}
      {!kept?.participant && (kept?.record.learning || kept?.record.quizzes?.length || kept?.record.assessments?.length) ? <Button title={t("me.record")} onPress={() => router.push("/record")} /> : null}
      <Button title={t("me.notifications")} onPress={() => router.push("/notifications")} />
      <NotifySwitch notify={open.notify} t={t} />
      {kept?.participant ? (
        <>
          <H small>{t("me.forms")}</H>
          <Button title={t("consent.title")} onPress={() => router.push("/consent")} />
          {(["baseline", "endline"] as const).map((kind) => (
            <Button key={kind} title={t(`survey.${kind}`)} onPress={() => router.push({ pathname: "/survey/[kind]", params: { kind } })} />
          ))}
        </>
      ) : null}
      {kept?.reviewer ? <Button title={t("me.reviews")} onPress={() => router.push("/reviews")} /> : null}
      {["programme_admin", "super_admin"].includes(user.role) ? <Button title={t("me.progress")} onPress={() => router.push("/progress")} /> : null}

      <H small>{t("me.language")}</H>
      {LOCALES.map((l) => (
        <Tick key={l} one title={LOCALE_NAMES[l]} on={locale === l} onPress={() => setLocale(l)} />
      ))}
      {locale !== "en" ? <P soft>{t("me.draft")}</P> : null}
      <Button title={t("me.intro")} onPress={() => (store.set("intro", null), emit(), router.navigate("/"))} />

      {!asking ? (
        <Button title={t("me.signOut")} disabled={busy} onPress={() => (unsent ? setAsking(true) : void out(false))} />
      ) : (
        <Banner>
          <P live>{unsent ? t("signOut.unsent", { count: unsent }) : t("unsent.none")}</P>
          {notSent && unsent ? <P bad live>{t("signOut.notSent")}</P> : null}
          {store.quizzesWaiting().length ? <Unsent app={app} open={open} /> : null}
          {unsent ? <Button kind="primary" title={t("signOut.send")} disabled={busy || !app.online} onPress={() => void send()} /> : null}
          <Button title={t("signOut.stay")} disabled={busy} onPress={() => setAsking(false)} />
          {unsent ? (
            <>
              <Button title={t("signOut.keep")} disabled={busy} onPress={() => void out(false)} />
              <Button
                kind="danger"
                title={t("signOut.delete")}
                disabled={busy}
                onPress={() => confirm(t("signOut.confirm"), t("signOut.confirmYes"), t("cancel"), () => void out(true))}
              />
            </>
          ) : (
            <Button title={t("me.signOut")} disabled={busy} onPress={() => void out(false)} />
          )}
        </Banner>
      )}
    </Screen>
  );
}
