/**
 * Where to get the phone app, and when Givezy launches (10/11/2026). Store links stay null until Yehuda confirms
 * them: the landing page then says the app is coming soon, never a dead link. The launch month was confirmed by
 * Yehuda on 10/11/2026; null hides the line. Never guess these.
 */
export const appLinks: { appStoreUrl: string | null; playStoreUrl: string | null; launchMonth: string | null; launchListOpen: boolean; charityRequestsOpen: boolean } = {
  appStoreUrl: null,
  playStoreUrl: null,
  /** Shown as written on the landing page: "Launching in South Africa, February 2027." (Moved from January by Yehuda, 08/12/2026.) */
  launchMonth: "February 2027",
  /**
   * "Notify me at launch" (src/lib/launch-list.ts). Off until migration 20261110000012_launch_list.sql is on the
   * database and Yehuda says yes (new personal data, POPIA). Off, the giver's door says the app is coming soon instead.
   */
  launchListOpen: false,
  /**
   * "Request a charity" on Find a charity and in the app (src/lib/charity-requests.ts). Off until migration
   * 20261115000001_charity_requests.sql is on the database and Yehuda says yes (new personal data, POPIA). Off, the
   * links don't show and the page says requests aren't open yet. CHARITY_REQUESTS=yes on the server also opens it,
   * for the test site, without a code change.
   */
  charityRequestsOpen: false,
};

/** Whether "Request a charity" is open: the switch above, or CHARITY_REQUESTS=yes on the server. */
export function charityRequestsOpen(env: Record<string, string | undefined> = process.env): boolean {
  return appLinks.charityRequestsOpen || env.CHARITY_REQUESTS === "yes";
}

/** Whether "Notify me at launch" is open: the switch above, or LAUNCH_LIST=yes on the server (no code change). */
export function launchListOpen(env: Record<string, string | undefined> = process.env): boolean {
  return appLinks.launchListOpen || env.LAUNCH_LIST === "yes";
}

/**
 * Whether charities can apply from the pre-launch page (19/11/2026). Off until the live site has its own database,
 * email and address: until then "Apply" would land on the test site, in test data. Off, the page's charity buttons
 * open a WhatsApp chat instead. CHARITY_SIGNUP=yes on the server opens it.
 */
export function charitySignUpOpen(env: Record<string, string | undefined> = process.env): boolean {
  return env.CHARITY_SIGNUP === "yes";
}
