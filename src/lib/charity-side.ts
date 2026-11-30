/**
 * Is this "next" address on the charity side (Yehuda 30/11/2026, option 1)? Sign-in, the second step and the
 * agreement then wear the charity header, so a charity going to its dashboard never sees donor links. The address
 * can carry another inside it (/mfa?next=%2Fcharity-admin), so it is read a few times over.
 */
export function leadsToCharitySide(next: unknown): boolean {
  if (typeof next !== "string") return false;
  let path = next;
  for (let i = 0; i < 3; i++) {
    if (/^\/(charity-admin|apply)(?=[/?#]|$)/.test(path)) return true;
    const inner = /[?&]next=([^&#]*)/.exec(path);
    if (!inner) return false;
    try {
      path = decodeURIComponent(inner[1]);
    } catch {
      return false;
    }
  }
  return false;
}
