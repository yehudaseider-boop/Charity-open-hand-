import { randomInt } from "node:crypto";

/**
 * A charity's web address from its name. A name with no Latin letters or digits (Hebrew, Arabic, Chinese) gets
 * "charity-" and a short random code (02/12/2026: every such charity got plain "charity", so the second one's start
 * clashed). The caller still retries with a suffix on a clash, so addresses stay unique.
 */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "") || `charity-${randomCode(6)}`;
}

/** Short code for QuickGive links. No easily confused characters. */
export function randomCode(length = 6): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}
