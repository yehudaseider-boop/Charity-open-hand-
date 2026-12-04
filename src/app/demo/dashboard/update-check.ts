import type { FormState } from "@/lib/form";
import { parseVideoLink, type ProfileVideo } from "@/lib/charity/video";

/**
 * The demo's check of "Post an update", by the real server action's rules (postUpdate in
 * src/app/charity-admin/[id]/updates/actions.ts). Review 04/12/2026: the demo posted an update with a video link
 * from any website, which the real dashboard refuses (YouTube or Vimeo only, decided 10/11/2026).
 */
export function demoUpdateCheck(f: FormData): { ok: true; body: string; video: ProfileVideo | null } | { ok: false; state: FormState } {
  const body = String(f.get("body_en") ?? "").trim();
  if (body.length < 10) return { ok: false, state: { ok: false, fieldErrors: { body_en: "Write a few words about what you did" } } };
  if (body.length > 500) return { ok: false, state: { ok: false, fieldErrors: { body_en: "Keep it to 500 characters or fewer" } } };
  const read = parseVideoLink(f.get("video_url"));
  if (!read.ok) return { ok: false, state: { ok: false, message: "That update wasn't posted.", fieldErrors: { video_url: read.message } } };
  return { ok: true, body, video: read.video };
}
