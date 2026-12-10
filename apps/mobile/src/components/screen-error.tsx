import { router, usePathname, type ErrorBoundaryProps } from "expo-router";
import { useContext, useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaInsetsContext, SafeAreaProvider } from "react-native-safe-area-context";
import { sendAppCrash } from "@/lib/crash-send";
import { helpLine } from "@/lib/help";
import { useOffline } from "@/lib/network";
import { colors, space } from "@/theme/tokens";
import { TextLink } from "./button";
import { ErrorState } from "./states";
import { Text } from "./text";

/**
 * Shown instead of a blank page when a screen fails while drawing. "Try again" redraws it. Nothing
 * the donor saved is lost (it stays on the phone and on our server). The error's own words are behind
 * "Show details", so a screenshot can still tell us what went wrong without showing code to everyone.
 * Each tab exports this as its `ErrorBoundary`. "Go to Home" is the way off a page that keeps failing (crash check
 * 08/12/2026), offered only where it leads somewhere (see offerHome).
 */
export function ScreenError(props: ErrorBoundaryProps) {
  const path = usePathname();
  // Into Givezy's own crash reports (10/12/2026), with the screen's address.
  useEffect(() => sendAppCrash(props.error, path), [props.error, path]);
  return <ErrorView {...props} offerHome={offerHome(path)} />;
}

/**
 * The page itself. The insets are read without needing the app's own wrapper, so this also works when the app's outer
 * layer is what failed (see AppError).
 */
function ErrorView({ error, retry, offerHome: home }: ErrorBoundaryProps & { offerHome: boolean }) {
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const [details, setDetails] = useState(false);
  // Offline, the words say so too, as on the website (review 07/12/2026): the petal alone is hidden from screen readers.
  const offline = useOffline();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.cream }} contentContainerStyle={{ paddingTop: insets.top + 40, paddingHorizontal: space.gutter, paddingBottom: 40 }}>
      <ErrorState petal body={offline ? "You're offline, so this page didn't open. Nothing you saved is lost. Check your connection and try again." : "This page didn't open properly. Nothing you saved is lost. Please try again."} onRetry={() => void retry()} away={home ? { label: "Go to Home", onPress: goHome } : undefined} />
      <View style={{ marginTop: 8, gap: 10, alignItems: "center" }}>
        <Text variant="bodyMuted" style={{ textAlign: "center" }}>{helpLine()}</Text>
        {details ? (
          <Text variant="label" selectable style={{ textAlign: "center" }}>{error.message || String(error)}</Text>
        ) : (
          <TextLink label="Show details for support" onPress={() => setDetails(true)} />
        )}
      </View>
    </ScrollView>
  );
}

/**
 * "Go to Home" is offered only on a page with somewhere to go back to (a charity, receipts, give, or a tab opened after
 * Home), and never on Home itself, where it would only open the same failing page (review 08/12/2026). The app's outer
 * layers (AppError) never offer it: Home sits inside them. Never throws.
 */
function offerHome(path: string): boolean {
  if (path === "/home") return false;
  try {
    return router.canGoBack();
  } catch {
    return false;
  }
}

/** Back down to Home. Never throws: if the navigator itself failed, "Try again" is still there. */
function goHome() {
  try {
    router.dismissTo("/home");
  } catch {
    // Nothing to do.
  }
}

/**
 * The safety net for the app's outer layers (the root layout, the tabs, the welcome): a failure there used to have no
 * designed screen at all, so the app could close (crash check 08/12/2026). It brings its own safe-area wrapper,
 * because the root layout's one is above it and may be what failed.
 */
export function AppError(props: ErrorBoundaryProps) {
  useEffect(() => sendAppCrash(props.error, "app outer layer"), [props.error]);
  return (
    <SafeAreaProvider>
      <ErrorView {...props} offerHome={false} />
    </SafeAreaProvider>
  );
}
