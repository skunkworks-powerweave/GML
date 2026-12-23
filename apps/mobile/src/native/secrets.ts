// Keys and refresh tokens, in the Keystore or Keychain, never to leave this phone.

import * as SecureStore from "expo-secure-store";
import type { Secrets } from "../core/account";

const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const secrets: Secrets = {
  get: (name) => SecureStore.getItem(name, options) || null,
  set: (name, value) => SecureStore.setItem(name, value, options),
  // Emptied at once: deleting is not synchronous, and whoever reads next must find nothing.
  delete: (name) => SecureStore.setItem(name, "", options),
};
