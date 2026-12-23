import { useEffect, useState } from "react";
import { AppState, Linking } from "react-native";
import type { Notify } from "../core/notify";
import { emit } from "../native/app";
import { Button, P, Tick } from "./kit";
import type { App } from "./useApp";

/** Notifications on this phone: off until she asks for them. */
export function NotifySwitch({ notify, t }: { notify: Notify; t: App["t"] }) {
  const [forbidden, setForbidden] = useState(false);
  // She may come back from the phone's settings.
  useEffect(() => {
    const look = () => void notify.forbidden().then(setForbidden);
    look();
    const watching = AppState.addEventListener("change", (state) => state === "active" && look());
    return () => watching.remove();
  }, [notify]);

  const press = async () => {
    if (notify.on) {
      await notify.switchOff();
      setForbidden(false);
    } else setForbidden(!(await notify.switchOn()));
    emit();
  };

  return (
    <>
      <Tick title={t("notify.switch")} on={notify.on} onPress={() => void press()} />
      <P soft>{t(notify.reachable ? "notify.all" : "notify.local")}</P>
      {forbidden ? (
        <>
          <P bad live>{t("notify.forbidden")}</P>
          <Button title={t("notify.settings")} onPress={() => void Linking.openSettings()} />
        </>
      ) : null}
    </>
  );
}
