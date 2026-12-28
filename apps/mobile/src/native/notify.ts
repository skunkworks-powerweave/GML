// The phone's side of src/core/notify.ts.
//
// The phone's own reminder needs no service and no network. An address for
// GML's notifications is asked for only in a build with an Expo project id; no
// build has one until GML approves it (docs/mobile/README.md).

import { useEffect } from "react";
import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import type { Notices } from "../core/notify";
import type { Key } from "../i18n";

const WAITING = "waiting";
const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;

// One after the other: a reminder asked for before she left must not be set after it.
let last: Promise<unknown> = Promise.resolve();
const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
  const next = last.then(work);
  last = next.catch(() => {});
  return next;
};

const clear = async () => {
  await Notifications.cancelScheduledNotificationAsync(WAITING);
  await Notifications.dismissNotificationAsync(WAITING);
};

export const noticesOf = (word: (key: Key) => string): Notices => {
  // Android asks her only when there is a channel.
  const channel = () => Notifications.setNotificationChannelAsync("default", { name: word("me.notifications"), importance: Notifications.AndroidImportance.DEFAULT });
  return {
    allowed: async (ask) => {
      try {
        const now = await Notifications.getPermissionsAsync();
        if (now.granted || !ask) return now.granted;
        await channel();
        return (await Notifications.requestPermissionsAsync()).granted;
      } catch {
        return false;
      }
    },
    token: projectId ? () => inTurn(async () => (await Notifications.getExpoPushTokenAsync({ projectId })).data) : null,
    remind: (at) =>
      inTurn(async () => {
        await clear();
        if (!at) return;
        await channel();
        await Notifications.scheduleNotificationAsync({
          identifier: WAITING,
          content: { title: Constants.expoConfig?.name, body: word("notify.waiting") },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: "default" },
        });
      }).catch(() => {}),
    platform: Platform.OS === "ios" ? "ios" : "android",
    appVersion: Constants.expoConfig?.version ?? "0",
  };
};

/** She leaves this phone, or another person signs in: nothing meant for her comes here any more, also when GML could not be told. */
export const leave = () =>
  inTurn(async () => {
    await clear();
    if (projectId) await Notifications.unregisterForNotificationsAsync();
  }).catch(() => {});

/** A touched notification opens the list it belongs to. It says nothing more itself. */
export function useTouched(go: (to: "/downloads" | "/notifications") => void) {
  const touched = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!touched) return;
    Notifications.clearLastNotificationResponse();
    go(touched.notification.request.identifier === WAITING ? "/downloads" : "/notifications");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each touch, whatever `go` is by then
  }, [touched]);
}
