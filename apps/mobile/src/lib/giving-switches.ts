import { givingSwitchOn, inAppGivingEnabled } from "./give-flow";
import { TEST_BUILD } from "./test-build";

/**
 * The two giving switches, each off unless its setting is "yes" when the app is built or published. The settings are
 * read as written here so Expo puts their values into the app.
 *
 * In-app giving follows its own setting everywhere (Yehuda, 03/12/2026: give inside the app from the first store
 * build, and change only if Apple or Google say no). Saved cards outside a test build (test-build.ts) also need
 * EXPO_PUBLIC_STORES_APPROVED_GIVING to be "yes" (see givingSwitchOn): their consent wording still waits for Yosef.
 */
const STORES_APPROVED = process.env.EXPO_PUBLIC_STORES_APPROVED_GIVING;

/** The in-app payment sheet. Off, "Give" opens the phone's browser instead. */
export const IN_APP_GIVING = inAppGivingEnabled(process.env.EXPO_PUBLIC_IN_APP_GIVING);

/** Saving a card for once-off gifts (the server's SAVED_CARDS must be on too). */
export const SAVED_CARDS = givingSwitchOn(process.env.EXPO_PUBLIC_SAVED_CARDS, TEST_BUILD, STORES_APPROVED);
