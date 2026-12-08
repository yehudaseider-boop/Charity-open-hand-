/** Stand-in for react-native in unit tests (the real package can't load outside the app). */
export const Platform = { OS: "ios" as string };
/** Only the shape the app's supabase client uses, so the website's type check can read it without the phone app's packages. */
export const AppState = {
  /** The app starts its sign-in renewal at launch when it opens in the foreground (08/12/2026). */
  currentState: "active" as string,
  addEventListener(_type: "change", _listener: (state: string) => void) {
    return { remove() {} };
  },
};
/** The screen reader check the app's "Give with one tap" reads (lib/one-tap-store.ts): never on in tests. */
export const AccessibilityInfo = {
  isScreenReaderEnabled: async (): Promise<boolean> => false,
  addEventListener(_type: "screenReaderChanged", _listener: (on: boolean) => void) {
    return { remove() {} };
  },
};
