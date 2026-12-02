/**
 * The authenticator set-up's messages (02/12/2026). Kept out of app/mfa/actions.ts: a "use server" file may only
 * export async functions, and exporting a constant from it broke every page in a production build.
 */
export const WRONG_SETUP_CODE = "That code didn't work. Check the time on your phone is set automatically, and type the newest code your app shows.";
export const SET_UP_EXPIRED = "This set-up has expired, so the key you scanned won't work. Get a new key and scan it again.";
