/**
 * Pick a cause (06/12/2026): every cause on the launch list has a cause object picture, a friendly line and a card
 * colour (pale lilac or peach only), and the picture file is in public/causes, so no cause shows a broken picture.
 */
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAUSE_ART, causeHeartSrc } from "@/components/cause-hearts";
import { SUGGESTED_CAUSES, causeSlug } from "@/lib/charity/causes";

describe("the cause objects", () => {
  it("has a picture, a line and a Givezy card colour for every cause on the launch list", () => {
    for (const name of SUGGESTED_CAUSES) {
      const art = CAUSE_ART[causeSlug(name)];
      expect(art, name).toBeTruthy();
      expect(art.line.length).toBeGreaterThan(3);
      expect(["lilac", "peach"]).toContain(art.card);
      expect(existsSync(`public${causeHeartSrc(causeSlug(name))}`), name).toBe(true);
    }
  });

  it("has no picture for a cause added later, so the page leaves it out instead of showing a broken picture", () => {
    expect(causeHeartSrc("a-cause-added-later")).toBeNull();
  });
});
