import { givingSwitchOn } from "./give-flow";
import { TEST_BUILD } from "./test-build";

/**
 * The two giving switches, each off unless its setting is "yes" when the app is built or published, and outside a
 * test build (test-build.ts) also off unless EXPO_PUBLIC_STORES_APPROVED_GIVING is "yes" (see givingSwitchOn).
 * The settings are read as written here so Expo puts their values into the app.
 */
const STORES_APPROVED = process.env.EXPO_PUBLIC_STORES_APPROVED_GIVING;

/** The in-app payment sheet. Off, "Give" opens the phone's browser instead. */
export const IN_APP_GIVING = givingSwitchOn(process.env.EXPO_PUBLIC_IN_APP_GIVING, TEST_BUILD, STORES_APPROVED);

/** Saving a card for once-off gifts (the server's SAVED_CARDS must be on too). */
export const SAVED_CARDS = givingSwitchOn(process.env.EXPO_PUBLIC_SAVED_CARDS, TEST_BUILD, STORES_APPROVED);
