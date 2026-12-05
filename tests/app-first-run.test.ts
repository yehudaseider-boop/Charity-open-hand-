/** "Small yes first": who is invited to set a goal, the "kind of giver" answer, and causes sorted first. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
// The phone refusing to forget something (a locked keychain): removeItem throws while this is set.
let removeFails = false;
vi.mock("../apps/mobile/src/lib/secure-storage", () => ({
  secureStorage: {
    getItem: async (k: string) => store.get(k) ?? null,
    getItemStrict: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => void store.set(k, v),
    removeItem: async (k: string) => {
      if (removeFails) throw new Error("keychain locked");
      store.delete(k);
    },
  },
}));
// The account's profile row, as the signed-in donor's session sees it.
const profile = { giver_type: null as string | null, updates: 0, fail: false };
vi.mock("../apps/mobile/src/lib/supabase", () => ({
  supabase: {
    from: () => ({
      update: (v: { giver_type: string }) => ({
        eq: () => ({
          is: async () => {
            if (profile.fail) return { error: new Error("offline") };
            profile.updates++;
            if (profile.giver_type === null) profile.giver_type = v.giver_type;
            return { error: null };
          },
        }),
      }),
    }),
  },
}));

const { isFirstGift, shouldInviteGoal, goalInvited, markGoalInvited, goalCardDismissed, dismissGoalCard, undoDismissGoalCard, goalCardUndoText } = await import("../apps/mobile/src/lib/first-run");
const { cleanGiverType, saveGiverType, syncGiverType, GIVER_TYPES } = await import("../apps/mobile/src/lib/giver-type");
const { causesFirst, raisingCausesFirst, weekPickFirst } = await import("../apps/mobile/src/lib/live-charities");

beforeEach(() => {
  store.clear();
  removeFails = false;
  Object.assign(profile, { giver_type: null, updates: 0, fail: false });
});

describe("the goal invitation after a first gift", () => {
  const first = { goalsReady: true, goalCount: 0, firstGift: true, confirming: false };
  it("is offered on a new donor's first confirmed gift, when they have no goal", () => {
    expect(shouldInviteGoal(first)).toBe(true);
  });
  it("is never offered to someone with a goal, or before the gift is confirmed and goals are read", () => {
    expect(shouldInviteGoal({ ...first, goalCount: 1 })).toBe(false);
    expect(shouldInviteGoal({ ...first, confirming: true })).toBe(false);
    expect(shouldInviteGoal({ ...first, goalsReady: false })).toBe(false);
    expect(shouldInviteGoal({ ...first, firstGift: false })).toBe(false);
  });
  it("counts as a first gift only for a new donor, once, and when signed in only with fresh, empty history", () => {
    const newDonor = { signedIn: false, freshHistoryEmpty: false, newDonor: true, invited: false };
    expect(isFirstGift(newDonor)).toBe(true);
    // A donor from before the new first open, giving signed out (no history to see), never gets it.
    expect(isFirstGift({ ...newDonor, newDonor: false })).toBe(false);
    expect(isFirstGift({ ...newDonor, invited: true })).toBe(false);
    // Signed in: only when the history has loaded fresh and is empty (not while loading, offline or failed).
    expect(isFirstGift({ ...newDonor, signedIn: true, freshHistoryEmpty: false })).toBe(false);
    expect(isFirstGift({ ...newDonor, signedIn: true, freshHistoryEmpty: true })).toBe(true);
  });
  it("remembers on the phone that it was shown, and that the Home card was dismissed", async () => {
    expect(await goalInvited()).toBe(false);
    await markGoalInvited();
    expect(await goalInvited()).toBe(true);
    expect(await goalCardDismissed()).toBe(false);
    await dismissGoalCard();
    expect(await goalCardDismissed()).toBe(true);
  });
  it("brings the Home goal card back when Not now is undone (QA 02/12/2026)", async () => {
    await dismissGoalCard();
    expect(await undoDismissGoalCard()).toBe(true);
    expect(await goalCardDismissed()).toBe(false);
    expect(goalCardUndoText(true)).toBe("Taken back. The goal card is back.");
  });
  it("never says Taken back when the phone wouldn't forget Not now (review 05/12/2026)", async () => {
    await dismissGoalCard();
    removeFails = true;
    const kept = await undoDismissGoalCard();
    expect(kept).toBe(false);
    expect(await goalCardDismissed()).toBe(true);
    const text = goalCardUndoText(kept);
    expect(text).not.toMatch(/Taken back/);
    expect(text).toMatch(/may be hidden next time/);
    expect(text).not.toMatch(/!/);
  });
  it("Home shows what the phone answered, not a fixed Taken back", () => {
    const home = readFileSync(path.resolve(import.meta.dirname, "../apps/mobile/src/app/(tabs)/home.tsx"), "utf8");
    expect(home).toContain("undoDismissGoalCard().then((ok) => setUndo({ text: goalCardUndoText(ok) }))");
    expect(home).not.toContain('"Taken back. The goal card is back."');
  });
});

describe("what kind of giver", () => {
  it("offers exactly the three answers", () => {
    expect(GIVER_TYPES.map((g) => g.label)).toEqual(["Regular", "Occasional", "Cause-focused"]);
    expect(cleanGiverType("regular")).toBe("regular");
    expect(cleanGiverType("whale")).toBeNull();
    expect(cleanGiverType(undefined)).toBeNull();
  });
  it("is copied to the account once signed in, and only once", async () => {
    await saveGiverType("occasional");
    await syncGiverType("user-1");
    await syncGiverType("user-1");
    expect(profile).toMatchObject({ giver_type: "occasional", updates: 1 });
  });
  it("is tried again later if the connection failed, and never overwrites an answer already on the account", async () => {
    await saveGiverType("regular");
    profile.fail = true;
    await syncGiverType("user-1");
    expect(profile.giver_type).toBeNull();
    profile.fail = false;
    profile.giver_type = "cause_focused"; // set from another phone
    await syncGiverType("user-1");
    expect(profile.giver_type).toBe("cause_focused");
  });
  it("does nothing when the donor skipped the question", async () => {
    await syncGiverType("user-1");
    expect(profile.updates).toBe(0);
  });
});

describe("charities for the chosen causes come first", () => {
  const c = (name: string, causeId: string, causeIds: string[] = []) => ({ nameEn: name, causeId, causeIds }) as never;
  const list = [c("A", "food"), c("B", "education"), c("C", "health", ["food"]), c("D", "animals")];
  const names = (l: { nameEn: string }[]) => l.map((x) => x.nameEn).join("");
  it("keeps each group in its own order and hides nothing", () => {
    expect(names(causesFirst(list, ["food"]))).toBe("ACBD");
    expect(names(causesFirst(list, ["animals", "education"]))).toBe("BDAC");
  });
  it("changes nothing when no cause was chosen", () => {
    expect(causesFirst(list, [])).toBe(list);
  });
});

describe("Raising now and the cause of the week follow the causes chosen on first open (04/12/2026)", () => {
  const c = (nameEn: string, causeId: string) => ({ slug: nameEn, nameEn, causeId, causeIds: [] as string[] });
  const r = (name: string, cause: string) => ({ campaign: { id: name }, charity: c(name, cause) });
  const names = (l: { charity: { nameEn: string } }[]) => l.map((x) => x.charity.nameEn).join("");
  it("puts campaigns of the chosen causes first, each group in its own order, at most six shown", () => {
    const items = [r("A", "food"), r("B", "animals"), r("C", "health"), r("D", "animals"), r("E", "food"), r("F", "food"), r("G", "food"), r("H", "animals")];
    expect(names(raisingCausesFirst(items as never, ["animals"]))).toBe("BDHACE");
  });
  it("keeps the normal order when nothing was chosen, or no campaign is in a chosen cause", () => {
    const items = [r("A", "food"), r("B", "health")];
    expect(names(raisingCausesFirst(items as never, []))).toBe("AB");
    expect(names(raisingCausesFirst(items as never, ["animals"]))).toBe("AB");
  });
  it("the cause of the week stays Givezy's pick; it leads only when it is in a chosen cause or none of the charities are", () => {
    const pick = c("P", "food");
    expect(weekPickFirst(pick as never, [], [])).toBe(true);
    expect(weekPickFirst(pick as never, ["food"], [c("X", "animals")] as never)).toBe(true);
    expect(weekPickFirst(pick as never, ["animals"], [c("X", "animals")] as never)).toBe(false);
    expect(weekPickFirst(pick as never, ["animals"], [c("X", "health")] as never)).toBe(true);
  });
});
