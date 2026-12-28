// The phone's side of src/core/scorm.ts: the browser window inside the app.

import * as WebBrowser from "expo-web-browser";
import { AppState, Linking } from "react-native";
import type { Windows } from "../core/scorm";

export const windows: Windows = {
  inApp: (url) => WebBrowser.openBrowserAsync(url),
  browser: (url) => Linking.openURL(url),
  onReturn: (back) => {
    let away = false;
    const listening = AppState.addEventListener("change", (state) => {
      if (state !== "active") away = true;
      else if (away) {
        listening.remove();
        back();
      }
    });
    return () => listening.remove();
  },
};
