import { useSyncExternalStore } from "react";
import { getConfig, subscribeConfig, type IrisRemoteConfig } from "../firebase/remoteConfig.ts";

/** Current Remote Config values (defaults offline); re-renders after a successful fetch. */
export function useRemoteConfig(): IrisRemoteConfig {
  return useSyncExternalStore(subscribeConfig, getConfig, getConfig);
}
