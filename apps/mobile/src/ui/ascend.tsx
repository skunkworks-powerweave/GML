// Shared by the ASCEND screens: status words and the way to the website.

import { Linking } from "react-native";
import en from "../i18n/en.json";
import type { Key } from "../i18n";
import { server } from "../native/app";
import { Button } from "./kit";
import type { App } from "./useApp";

/** A status of the server in her language; one this app does not know is shown as it is. */
export const word = (t: App["t"], status: string) => (Object.hasOwn(en, `word.${status}`) ? t(`word.${status}` as Key) : status);

export const OnWebsite = ({ t, path }: { t: App["t"]; path: string }) =>
  server ? <Button title={t("web.open")} onPress={() => void Linking.openURL(`${server}${path}`).catch(() => {})} /> : null;
