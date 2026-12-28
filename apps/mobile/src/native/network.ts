import { fetch } from "expo/fetch";
import Constants from "expo-constants";
import * as Network from "expo-network";
import type { APP_VERSION_HEADER } from "@gml/shared/api-contracts/app/common";
import type { Net } from "../core/api";
import type { FetchRange } from "../core/downloads";

export const network = { online: true };
const read = (s: Network.NetworkState) => {
  network.online = s.isConnected !== false;
};
void Network.getNetworkStateAsync().then(read, () => {});
/** `back` runs when the network comes back. */
export const watchNetwork = (back: () => void, changed: () => void) =>
  Network.addNetworkStateListener((s) => {
    const was = network.online;
    read(s);
    if (was !== network.online) changed();
    if (!was && network.online) back();
  });

export const onWifi = async () => {
  const { type } = await Network.getNetworkStateAsync();
  return type === Network.NetworkStateType.WIFI || type === Network.NetworkStateType.ETHERNET;
};

// The phone app signs in with a token only: no cookie is sent or kept.
// The cast: expo/fetch sends a byte array (an upload) as it is, which the DOM's BodyInit type does not say.
const version = { ["x-app-version" satisfies typeof APP_VERSION_HEADER]: Constants.expoConfig?.version ?? "" };
export const net: Net = (url, init) => fetch(url, { ...init, headers: { ...init.headers, ...version }, body: init.body as BodyInit | undefined, credentials: "omit" });

export const fetchRange: FetchRange = async (url, from, to) => {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 60_000);
  try {
    const res = await fetch(url, { headers: { range: `bytes=${from}-${to}` }, signal: abort.signal, credentials: "omit" });
    return { status: res.status, bytes: res.status < 300 ? new Uint8Array(await res.arrayBuffer()) : new Uint8Array() };
  } finally {
    clearTimeout(timer);
  }
};
