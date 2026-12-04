import { offlineFrom } from "./give-checks";

type NetworkModule = typeof import("expo-network");
type NetworkState = Parameters<typeof offlineFrom>[0];

/**
 * Expo's own network package (04/12/2026), so real phones can tell they are offline too (before, only the web build
 * could, from the browser). It is a native module: phones get it with a new app build. An over-the-air update can still
 * reach a build made before it (the runtime version follows the SDK), where loading it would throw, so it is loaded
 * here inside a try and such a build simply never says "offline", as before.
 */
function loadNetwork(): NetworkModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-network") as NetworkModule;
  } catch {
    return null;
  }
}

const network = loadNetwork();

/** The browser's own answer where there is one (the web build); unknown otherwise. */
const browserState = (): NetworkState => {
  const onLine = (globalThis as { navigator?: { onLine?: unknown } }).navigator?.onLine;
  return typeof onLine === "boolean" ? { isConnected: onLine } : null;
};

const useNetworkStateSafe: () => NetworkState = network ? network.useNetworkState : browserState;

/** Whether the phone has no connection right now, kept up to date as it changes. */
export function useOffline(): boolean {
  return offlineFrom(useNetworkStateSafe());
}
