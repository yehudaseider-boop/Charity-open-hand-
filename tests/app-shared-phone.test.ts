import { beforeEach, describe, expect, it } from "vitest";
import { fail, keychain } from "./stubs/expo-secure-store";

// A shared phone (06/12/2026): nobody sees another person's gifts, name or details.
const { withoutGiver, confirmationLine, cleanPendingGift } = await import("../apps/mobile/src/lib/pending-gift");
const { keepPendingGift, loadPendingGift, loadPendingGifts } = await import("../apps/mobile/src/lib/pending-gift-store");
const { loadDetails, saveDetails } = await import("../apps/mobile/src/lib/donor-details");
const { cacheKey, writeGivingCache } = await import("../apps/mobile/src/lib/giving-cache");
const { saveOwned, loadOwned } = await import("../apps/mobile/src/lib/owned-storage");
const { forgetOnSignOut, sessionEnd, SIGNED_OUT_NOTICE } = await import("../apps/mobile/src/lib/session-end");
const { secureStorage } = await import("../apps/mobile/src/lib/secure-storage");

beforeEach(() => {
  keychain.clear();
  fail.writeAfter = Infinity;
  fail.writes = 0;
});

const ann = { first_name: "Ann", last_name: "Smith", email: "ann@example.co.za", phone: "" };
const annsGift = cleanPendingGift({
  slug: "meals",
  charityName: "Meals Fund",
  reference: "d1",
  token: "tok",
  charged: false,
  attemptId: null,
  detailsLater: false,
  summary: { cents: 18_000, contributionCents: 0, email: "ann@example.co.za", monthly: false, label: "For my late father" },
  sentAt: new Date(Date.now() - 60_000).toISOString(),
})!;

describe("a gift given while signed out, on a shared phone", () => {
  it("is never shown to a different person who signs in", async () => {
    await keepPendingGift(null, annsGift);
    expect(await loadPendingGifts("ben", "ben@example.co.za")).toEqual([]);
    expect(await loadPendingGift("ben", "meals", "ben@example.co.za")).toBeNull();
  });

  it("stays findable for the giver: signed out on this phone, and in their own record once they sign in", async () => {
    await keepPendingGift(null, annsGift);
    expect((await loadPendingGifts(null)).map((g) => g.reference)).toEqual(["d1"]);
    expect((await loadPendingGifts("ann", "ann@example.co.za")).map((g) => g.reference)).toEqual(["d1"]);
  });

  it("shows only the charity, amount and time while signed out: never the giver's email or own label", () => {
    const shown = withoutGiver(annsGift);
    expect(shown.summary.email).toBe("");
    expect(shown.summary.label).toBeNull();
    expect(shown).toMatchObject({ charityName: "Meals Fund", reference: "d1", token: "tok", sentAt: annsGift.sentAt, summary: { cents: 18_000 } });
    // The stored gift is untouched, so it still moves to the giver when they sign in with that email.
    expect(annsGift.summary.email).toBe("ann@example.co.za");
  });

  it("keeps a saved-card attempt's id, so it is still asked about and never charged twice", () => {
    const attempt = cleanPendingGift({ ...annsGift, reference: null, token: null, charged: true, attemptId: "a1" })!;
    expect(withoutGiver(attempt)).toMatchObject({ attemptId: "a1", charged: true, summary: { cents: 18_000 } });
  });

  it("thanks without an email when there is none to show", () => {
    expect(confirmationLine("", false)).toBe("A confirmation is on its way to the email you gave.");
    expect(confirmationLine("", true)).toBe("Your confirmation goes to the email you gave in a minute. Please don't pay again.");
    expect(confirmationLine("ann@example.co.za", false)).toBe("A confirmation is on its way to ann@example.co.za.");
  });
});

describe("name and email in the give form", () => {
  it("are never kept for someone signed out, so the next person never finds them", async () => {
    await saveDetails(null, ann);
    expect(await loadDetails(null)).toBeNull();
    expect([...keychain.keys()].some((k) => k.startsWith("nediv-lev.donor-details"))).toBe(false);
  });

  it("a copy an older version left in the signed-out slot is taken off the phone, not shown", async () => {
    await saveOwned("nediv-lev.donor-details", null, JSON.stringify(ann));
    expect(await loadDetails(null)).toBeNull();
    expect(await loadOwned("nediv-lev.donor-details", null)).toBeNull();
  });

  it("are still remembered for a signed-in person who chose it", async () => {
    await saveDetails("ann", ann);
    expect(await loadDetails("ann")).toMatchObject({ first_name: "Ann" });
    expect(await loadDetails("ben")).toBeNull();
  });
});

describe("when a sign-in ends", () => {
  it("ending by itself forgets the same as signing out, and says so on screen", () => {
    expect(sessionEnd("SIGNED_OUT", { deliberate: false, whoWas: "ann" })).toEqual({ forget: true, notice: true });
    expect(sessionEnd("SIGNED_OUT", { deliberate: true, whoWas: "ann" })).toEqual({ forget: true, notice: false });
  });

  it("says nothing when nobody was signed in, and nothing for other events", () => {
    expect(sessionEnd("SIGNED_OUT", { deliberate: false, whoWas: null })).toEqual({ forget: true, notice: false });
    for (const e of ["TOKEN_REFRESHED", "SIGNED_IN", "INITIAL_SESSION", "USER_UPDATED"]) {
      expect(sessionEnd(e, { deliberate: false, whoWas: "ann" })).toEqual({ forget: false, notice: false });
    }
  });

  it("says plainly what happened, what is safe and what to do, in the house style", () => {
    const words = `${SIGNED_OUT_NOTICE.title} ${SIGNED_OUT_NOTICE.body}`;
    expect(words).toMatch(/signed out/);
    expect(words).toMatch(/safe/);
    expect(words).toMatch(/Sign in again/);
    expect(words).not.toMatch(/!/);
  });

  it("takes the person's giving copy and remembered name and email off the phone, even after a restart", async () => {
    await writeGivingCache("ann", '{"gifts":[]}');
    await saveDetails("ann", ann);
    // A fresh start: the app no longer knows who it was, only the phone's note of whose giving it holds.
    await forgetOnSignOut(null);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
    expect(await loadDetails("ann")).toBeNull();
  });

  it("keeps what is theirs to come back to (goals, waiting gifts) and never touches someone else's details", async () => {
    await writeGivingCache("ann", "x");
    await saveDetails("ann", ann);
    await saveDetails("ben", { ...ann, first_name: "Ben", email: "ben@example.co.za" });
    await saveOwned("nediv-lev.giving-goals", "ann", "[goal]");
    await keepPendingGift("ann", annsGift);
    await forgetOnSignOut("ann");
    expect(await loadDetails("ann")).toBeNull();
    expect(await loadDetails("ben")).toMatchObject({ first_name: "Ben" });
    expect(await loadOwned("nediv-lev.giving-goals", "ann")).toBe("[goal]");
    expect((await loadPendingGifts("ann")).map((g) => g.reference)).toEqual(["d1"]);
  });
});
