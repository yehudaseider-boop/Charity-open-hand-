/**
 * Which buttons the payment return page shows (10/12/2026). A gift paid in the phone app's in-app payment sheet
 * offers only the way back: the app's own give screen handles trying again, and a retry started inside the sheet would
 * be a second gift the app doesn't know about. Every other gift keeps "Try again", including one the store app opened
 * in the phone's browser (in-app giving is off there, so the browser is where the donor gives): that donor also gets
 * a way back to the app. No imports, so it is easy to test.
 */

export type ReturnStatus = "paid" | "failed" | "pending";

/**
 * Whether the gift came from the app: the gift's own saved source first (the server wrote it), the address's
 * `from=app` mark as an extra hint. A missing hint never counts as the app.
 */
export function cameFromApp(args: { cameFrom?: string | null; fromParam?: boolean }): boolean {
  return args.cameFrom === "app" || args.fromParam === true;
}

/**
 * `sheetParam`: the address's `sheet=1` mark, which only the app's own checkout adds to its return link. It only
 * changes which buttons show, so a mark added by hand can at most hide "Try again" for that person.
 */
export function returnActions(args: { cameFrom?: string | null; fromParam?: boolean; sheetParam?: boolean; status: ReturnStatus }): { backToApp: boolean; tryAgain: boolean } {
  const app = cameFromApp(args);
  const inSheet = app && args.sheetParam === true;
  return { backToApp: app, tryAgain: !inSheet && args.status !== "paid" };
}
