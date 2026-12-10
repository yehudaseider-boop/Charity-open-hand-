// One file per weight, never the package index: the index pulls in every weight and italic
// (about 7 MB), which made the app slow to download and open.
import { DMSans_400Regular } from "@expo-google-fonts/dm-sans/400Regular";
import { DMSans_500Medium } from "@expo-google-fonts/dm-sans/500Medium";
import { DMSans_600SemiBold } from "@expo-google-fonts/dm-sans/600SemiBold";
import { DMSans_700Bold } from "@expo-google-fonts/dm-sans/700Bold";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { PreviewChrome } from "@/components/preview-chrome";
import { SetupMissing } from "@/components/setup-missing";
import { SignedOutNotice } from "@/components/signed-out-notice";
import { AccountProvider } from "@/lib/account";
import { installAppCrashHandler } from "@/lib/crash-send";
import { useFreshUpdate } from "@/lib/fresh-update";
import { SETUP_MISSING } from "@/lib/give-entry";
import { ReminderProvider } from "@/lib/reminder";
import { SavedProvider } from "@/lib/saved";
import { secureStorage } from "@/lib/secure-storage";
import { colors } from "@/theme/tokens";

SplashScreen.preventAutoHideAsync();

// Errors no screen catches go to Givezy's own crash reports too (10/12/2026).
installAppCrashHandler();

// A preference from an older version that no longer exists (removed 30/10/2026). It said something
// personal about the person, so it is cleared from the phone rather than left behind. Best effort.
void secureStorage.removeItem("nediv-lev.jewish-mode").catch(() => undefined);

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    // Headlines and amounts: Bricolage Grotesque, as on the website (v2.1, the app's font pass of 30/10/2026).
    // Two weights only, shipped with the app (assets/fonts, Open Font Licence) rather than another package.
    BricolageGrotesque_700Bold: require("../../assets/fonts/BricolageGrotesque-Bold.ttf"),
    BricolageGrotesque_800ExtraBold: require("../../assets/fonts/BricolageGrotesque-ExtraBold.ttf"),
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_600SemiBold,
    DMSans_700Bold,
  });


  // A newer version is taken while the splash screen is still up, so the app never opens on the old one first
  // (10/12/2026, update-on-open.ts). It waits a few seconds at most.
  const fresh = useFreshUpdate();

  // A font that fails to load never leaves the app stuck on the splash screen: it carries on with the phone's own fonts.
  const loaded = (fontsLoaded || Boolean(fontError)) && fresh;
  useEffect(() => {
    if (loaded) SplashScreen.hideAsync();
  }, [loaded]);

  if (!loaded) return null;

  // A store build without its database or website settings says so plainly, never the design preview's sample
  // charities or the in-app give form (setup-check.ts, 04/12/2026).
  if (SETUP_MISSING) {
    return (
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <SetupMissing />
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <AccountProvider>
      <SavedProvider>
      <ReminderProvider>
        <PreviewChrome>
          <StatusBar style="dark" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.cream }, animation: "slide_from_right" }}>
            {/* The welcome hands over to the tabs with a fade, not a push: there is nothing to go back to. */}
            <Stack.Screen name="index" options={{ animation: "fade" }} />
            <Stack.Screen name="(tabs)" options={{ animation: "fade" }} />
          </Stack>
          {/* A sign-in that ended by itself is said over whatever screen is open (shared phone, 06/12/2026). */}
          <SignedOutNotice />
        </PreviewChrome>
      </ReminderProvider>
      </SavedProvider>
      </AccountProvider>
    </SafeAreaProvider>
  );
}

// A failure in this outer layer gets the designed error screen, never a closed app (crash check 08/12/2026).
export { AppError as ErrorBoundary } from "@/components/screen-error";
