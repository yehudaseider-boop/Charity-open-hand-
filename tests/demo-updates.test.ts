/** The demo's "Post an update" follows the real server action's rules (review 04/12/2026). */
import { describe, expect, it } from "vitest";
import { demoUpdateCheck } from "@/app/demo/dashboard/update-check";
import { VIDEO_LINK_MESSAGES } from "@/lib/charity/video";

const form = (body: string, video = "") => {
  const f = new FormData();
  f.set("body_en", body);
  f.set("video_url", video);
  return f;
};

describe("posting an update in the demo", () => {
  it("refuses a video link the real dashboard refuses, in the same words", () => {
    const r = demoUpdateCheck(form("We packed 40 parcels on Thursday.", "https://example.com/my-video"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.state.fieldErrors?.video_url).toBe(VIDEO_LINK_MESSAGES.otherSite);
  });

  it("takes a YouTube link, and an update with no video", () => {
    expect(demoUpdateCheck(form("We packed 40 parcels on Thursday.", "https://youtu.be/dQw4w9WgXcQ"))).toMatchObject({ ok: true, video: { provider: "youtube", id: "dQw4w9WgXcQ" } });
    expect(demoUpdateCheck(form("We packed 40 parcels on Thursday."))).toMatchObject({ ok: true, video: null });
  });

  it("still asks for a few words", () => {
    expect(demoUpdateCheck(form("Hi")).ok).toBe(false);
  });
});
