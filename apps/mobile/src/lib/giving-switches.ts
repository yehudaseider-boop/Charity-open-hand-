import * as Updates from "expo-updates";
import { givingSwitchOn } from "./give-flow";

/**
 * The two giving switches, each off unless its setting is "yes" when the app is built or published, and in the
 * store app (production channel) also off unless EXPO_PUBLIC_STORES_APPROVED_GIVING is "yes" (see givingSwitchOn).
 * The settings are read as written here so Expo puts their values into the app.
 */
const STORES_APPROVED = process.env.EXPO_PUBLIC_STORES_APPROVED_GIVING;

/** The in-app payment sheet. Off, "Give" opens the phone's browser instead. */
export const IN_APP_GIVING = givingSwitchOn(process.env.EXPO_PUBLIC_IN_APP_GIVING, Updates.channel, STORES_APPROVED);

/** Saving a card for once-off gifts (the server's SAVED_CARDS must be on too). */
export const SAVED_CARDS = givingSwitchOn(process.env.EXPO_PUBLIC_SAVED_CARDS, Updates.channel, STORES_APPROVED);
