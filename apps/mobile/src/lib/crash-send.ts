import Constants from "expo-constants";
import { Platform } from "react-native";
import { SITE_URL } from "./website";

/**
 * Sends an app error to Givezy's own crash reports on the website's server (10/12/2026). The server takes out personal
 * details before anything is kept. Never throws and never waits: the screen carries on whatever happens here. At most
 * 5 per time the app is opened, so a screen failing in a loop can't send hundreds. Not sent before the website has an
 * https address (the design preview).
 *
 * Limit, said plainly: a crash below the app's own code (the phone closing the app outright) can't be caught here;
 * those show only in Apple's and Google's own crash reports.
 */
let sent = 0;
const MAX_PER_OPEN = 5;

export function sendAppCrash(error: unknown, where?: string): void {
  try {
    if (sent >= MAX_PER_OPEN || !SITE_URL || !SITE_URL.startsWith("https://")) return;
    const e = error instanceof Error ? error : new Error(typeof error === "string" ? error : "A non-error value was thrown");
    sent += 1;
    const version = Constants.expoConfig?.version ?? "unknown";
    void fetch(`${SITE_URL.replace(/\/+$/, "")}/api/errors`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "app", name: e.name, message: e.message, stack: e.stack?.slice(0, 4000), where: where ?? "", release: `${Platform.OS}-${version}` }),
    }).catch(() => undefined);
  } catch {
    // Nothing to do: reporting must never cause another error.
  }
}

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = { getGlobalHandler: () => GlobalHandler; setGlobalHandler: (h: GlobalHandler) => void };

let installed = false;

/**
 * Errors no screen catches (a button's handler failing): sent, then handed on to React Native's own handler as before.
 * Once per app open.
 */
export function installAppCrashHandler(): void {
  try {
    const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
    if (installed || !utils) return;
    installed = true;
    const previous = utils.getGlobalHandler();
    utils.setGlobalHandler((error, isFatal) => {
      sendAppCrash(error, isFatal ? "fatal" : "uncaught");
      previous(error, isFatal);
    });
  } catch {
    // Nothing to do.
  }
}
