/**
 * What Page not found says (review 04/12/2026). A public address (a charity's page, a donate link) only can't exist:
 * "or you don't have access to it" there made a mistyped charity link sound like a locked door. Signed-in areas,
 * where a page can be there but not for this person, keep the access words.
 */
const SIGNED_IN_AREAS = ["/account", "/charity-admin", "/admin", "/mfa", "/monthly"];

export function notFoundWords(path: string | null | undefined): string {
  const p = (path ?? "").split("?")[0];
  const signedIn = SIGNED_IN_AREAS.some((a) => p === a || p.startsWith(`${a}/`));
  return signedIn ? "This page doesn't exist, or you don't have access to it." : "This page doesn't exist. The link may be mistyped, or the page may have moved.";
}
