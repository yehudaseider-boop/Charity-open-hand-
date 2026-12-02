/**
 * The phone's saved copy of the directory (QA 02/12/2026): a charity page opened from a link or a notice while
 * offline shows the charity from the saved copy, with when it was saved, instead of "We couldn't load this charity".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
const fail = { get: false };
vi.mock("../apps/mobile/src/lib/secure-storage", () => ({
  secureStorage: {
    getItem: async (k: string) => {
      if (fail.get) throw new Error("locked");
      return store.get(k) ?? null;
    },
    setItem: async (k: string, v: string) => void store.set(k, v),
    removeItem: async (k: string) => void store.delete(k),
  },
}));

const { readSaved, writeSaved, savedCharity } = await import("../apps/mobile/src/lib/directory-saved");

const charity = (slug: string, nameEn: string) => ({ slug, nameEn }) as never;

beforeEach(() => {
  store.clear();
  fail.get = false;
});

describe("saved directory", () => {
  it("finds a saved charity with the time it was saved", async () => {
    await writeSaved({ charities: [charity("meals", "Meals Fund"), charity("hall", "Hall Trust")], causes: [], raising: [] });
    const found = await savedCharity("hall");
    expect(found?.charity).toMatchObject({ slug: "hall", nameEn: "Hall Trust" });
    expect(found?.savedAt).toBeInstanceOf(Date);
    expect(Number.isNaN(found!.savedAt.getTime())).toBe(false);
  });

  it("is null for a charity that isn't saved, with nothing saved, or when the phone won't read it", async () => {
    expect(await savedCharity("meals")).toBeNull();
    await writeSaved({ charities: [charity("meals", "Meals Fund")], causes: [], raising: [] });
    expect(await savedCharity("nope")).toBeNull();
    fail.get = true;
    expect(await savedCharity("meals")).toBeNull();
  });

  it("ignores a damaged copy", async () => {
    store.set("nediv-lev.directory", "{not json");
    expect(await readSaved()).toBeNull();
    store.set("nediv-lev.directory", JSON.stringify({ savedAt: "never", data: { charities: [], causes: [] } }));
    expect(await readSaved()).toBeNull();
  });

  it("puts a campaign's end date back as a date", async () => {
    await writeSaved({ charities: [], causes: [], raising: [{ campaign: { endsAt: new Date("2027-07-31T00:00:00Z") }, charity: charity("meals", "Meals Fund") } as never] });
    const saved = await readSaved();
    expect(saved?.data.raising[0].campaign.endsAt).toBeInstanceOf(Date);
  });
});
