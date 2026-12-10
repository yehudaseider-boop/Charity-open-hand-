import * as Linking from "expo-linking";
import * as Updates from "expo-updates";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { FOREGROUND_CHECK_EVERY_MS, LINK_ASK_MS, OPEN_HARD_LIMIT_MS, downloadForNextTime, updateOnOpen, within, type UpdateCalls } from "@/lib/update-on-open";

const calls: UpdateCalls = {
  check: () => Updates.checkForUpdateAsync(),
  fetch: () => Updates.fetchUpdateAsync(),
  reload: () => Updates.reloadAsync(),
};

/**
 * Only an installed build takes new versions (not Expo Go, the browser preview or a development run; on the web the
 * updates library says it is on, so the web is ruled out by name). Not after an
 * emergency start either (a newer version failed to start and the phone went back to the one before): starting again
 * there could loop, so it opens on what works and leaves the next version to the next open.
 */
const CAN_UPDATE = Platform.OS !== "web" && !__DEV__ && Updates.isEnabled && !Updates.isEmergencyLaunch;

/**
 * True once the app may show its first screen: straight away where updates don't apply, otherwise after at most a few
 * seconds of looking for a newer version (see update-on-open.ts). Also downloads newer versions on returning to the app.
 */
export function useFreshUpdate(): boolean {
  const [ready, setReady] = useState(!CAN_UPDATE);
  const lastCheck = useRef(0);

  useEffect(() => {
    if (!CAN_UPDATE) return;
    let live = true;
    lastCheck.current = Date.now();
    // Shown after the hard limit whatever happens, so the opening screen can never stay up.
    const show = () => {
      if (live) setReady(true);
    };
    const hardStop = setTimeout(show, OPEN_HARD_LIMIT_MS);
    void (async () => {
      const link = await within(Linking.getInitialURL(), LINK_ASK_MS).catch(() => null);
      await updateOnOpen(calls, { openedByLink: Boolean(link) && link !== "late" });
      show();
    })();
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" || Date.now() - lastCheck.current < FOREGROUND_CHECK_EVERY_MS) return;
      lastCheck.current = Date.now();
      void downloadForNextTime(calls);
    });
    return () => {
      live = false;
      clearTimeout(hardStop);
      sub.remove();
    };
  }, []);

  return ready;
}
