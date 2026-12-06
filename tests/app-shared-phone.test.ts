import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fail, keychain } from "./stubs/expo-secure-store";

// A shared phone (06/12/2026): nobody sees another person's gifts, name or details.
const { withoutGiver, confirmationLine, cleanPendingGift, checkingGift, checkingTitle, giftLead, giftOf, savedCardStillGoing, settledLine, settledTitle, mayReplace } = await import("../apps/mobile/src/lib/pending-gift");
const { heldBy, personChanged, personKey, personOf, restoreChoice, restoreNow, retryOnRelease, sameGiver, startedGift, startUnlessHeld } = await import("../apps/mobile/src/lib/shared-phone");
const { keepPendingGift, keepPendingGiftResult, loadPendingGift, loadPendingGifts, dropPendingAttempt } = await import("../apps/mobile/src/lib/pending-gift-store");
const { loadDetails, saveDetails } = await import("../apps/mobile/src/lib/donor-details");
const { cacheKey, writeGivingCache } = await import("../apps/mobile/src/lib/giving-cache");
const { saveOwned, loadOwned } = await import("../apps/mobile/src/lib/owned-storage");
const { forgetOnSignOut, refreshSettles, sessionEnd, startupEnd, SIGNED_OUT_NOTICE, markLeftOnPurpose, leftOnPurpose, clearLeftOnPurpose } = await import("../apps/mobile/src/lib/session-end");
const { forgetGivingCache, givingCacheOwner } = await import("../apps/mobile/src/lib/giving-cache");
const { secureStorage } = await import("../apps/mobile/src/lib/secure-storage");

beforeEach(() => {
  keychain.clear();
  fail.writeAfter = Infinity;
  fail.writes = 0;
});
afterEach(() => vi.restoreAllMocks());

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

  it("says it in Yehuda's words (06/12/2026)", () => {
    expect(SIGNED_OUT_NOTICE).toEqual({ title: "You've been signed out on this phone", body: "Your gifts and s18A receipts are safe. Sign in again to see them." });
  });

  it("finds at start-up a sign-in that ended while the app was closed, but not one that is only offline", () => {
    expect(startupEnd({ storedSession: false, owner: "ann" })).toEqual({ forget: true, notice: true });
    // Offline: the stored sign-in is still there and comes back once online.
    expect(startupEnd({ storedSession: true, owner: "ann" })).toEqual({ forget: false, notice: false });
    // Nobody's giving on the phone: nobody was signed in.
    expect(startupEnd({ storedSession: false, owner: null })).toEqual({ forget: false, notice: false });
  });

  it("at start-up, finishes a Sign out whose forgetting didn't finish, without a notice", () => {
    expect(startupEnd({ storedSession: false, owner: "ann", leftOnPurpose: "ann" })).toEqual({ forget: true, notice: false });
    // A note for someone else (Ben left; Ann's sign-in ran out since) is not Ann leaving.
    expect(startupEnd({ storedSession: false, owner: "ann", leftOnPurpose: "ben" })).toEqual({ forget: true, notice: true });
  });

  it("the phone's note that someone left on purpose is kept until cleared", async () => {
    await markLeftOnPurpose("ann");
    expect(await leftOnPurpose()).toBe("ann");
    await clearLeftOnPurpose();
    expect(await leftOnPurpose()).toBeNull();
    await markLeftOnPurpose(null);
    expect(await leftOnPurpose()).toBeNull();
  });

  it("a renewed sign-in signs them in only after an offline start, never after they signed out", () => {
    expect(refreshSettles("signed-out", true)).toBe(true);
    expect(refreshSettles("loading", true)).toBe(true);
    expect(refreshSettles("signed-out", false)).toBe(false);
    expect(refreshSettles("signed-in", true)).toBe(false);
    expect(refreshSettles("agreeing", true)).toBe(false);
  });

  it("forgets the details first, then the giving copy, and the note of whose it is last", async () => {
    await writeGivingCache("ann", "x");
    await saveDetails("ann", ann);
    const removed: string[] = [];
    const real = secureStorage.removeItem.bind(secureStorage);
    vi.spyOn(secureStorage, "removeItem").mockImplementation(async (k: string) => {
      removed.push(k);
      return real(k);
    });
    await forgetOnSignOut(null);
    const at = (part: string) => removed.findIndex((k) => k.startsWith(part));
    expect(at("nediv-lev.donor-details.u.ann")).toBeGreaterThanOrEqual(0);
    expect(at("nediv-lev.donor-details.u.ann")).toBeLessThan(at(cacheKey("ann")));
    expect(at(cacheKey("ann"))).toBeLessThan(at("nediv-lev.giving.owner"));
  });

  it("the note of whose giving the phone holds goes only if it still names that person", async () => {
    await writeGivingCache("ann", "a");
    // Ben signed in meanwhile and his giving was saved: forgetting Ann leaves his.
    await writeGivingCache("ben", "b");
    await forgetGivingCache("ann", "ann");
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
    expect(await secureStorage.getItem(cacheKey("ben"))).toBe("b");
    expect(await givingCacheOwner()).toBe("ben");
    await forgetGivingCache("ben");
    expect(await givingCacheOwner()).toBeNull();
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

describe("screens that stay open while the person changes", () => {
  it("being asked to agree to new Terms is still the same person, not a change", () => {
    expect(personOf("agreeing", "ann")).toBe("ann");
    expect(personChanged(personOf("signed-in", "ann"), personOf("agreeing", "ann"))).toBe(false);
    expect(personKey("agreeing", "ann")).toBe(personKey("signed-in", "ann"));
    expect(personOf("signed-out", "ann")).toBeNull();
    expect(personOf("loading", "ann")).toBeNull();
  });

  it("a charged gift is kept with the attempt id captured when Give was pressed, so it can't be charged twice", () => {
    const base = { slug: "meals", charityName: "Meals Fund", reference: "d9", token: "t9", detailsLater: false, summary: annsGift.summary, sentAt: annsGift.sentAt };
    // The screen let go of its attempt id meanwhile (the person changed): the captured one is what is kept.
    expect(startedGift({ ...base, charged: true, attempt: "a1" })).toMatchObject({ charged: true, attemptId: "a1", reference: "d9", token: "t9" });
    // A payment page (not charged to a saved card) has no attempt to keep.
    expect(startedGift({ ...base, charged: false, attempt: "a1" }).attemptId).toBeNull();
    // What is kept reads back whole, attempt id included.
    expect(cleanPendingGift(startedGift({ ...base, charged: true, attempt: "a1" }))?.attemptId).toBe("a1");
  });

  it("Progress's waiting gifts start afresh for each person (a different key each time)", () => {
    expect(personKey("signed-in", "ann")).not.toBe(personKey("signed-in", "ben"));
    expect(personKey("signed-in", "ann")).not.toBe(personKey("signed-out", null));
    // Still signed in but not yet known, or the session's id seen while signed out: one signed-out view.
    expect(personKey("signed-out", "ann")).toBe(personKey("signed-out", null));
  });

  it("the give screen drops the last person's held gift, thank-you, name and email when someone else, or nobody, is signed in", () => {
    expect(personChanged("ann", null)).toBe(true);
    expect(personChanged("ann", "ben")).toBe(true);
    // Signing in from signed out keeps what they typed: it was theirs.
    expect(personChanged(null, "ann")).toBe(false);
    expect(personChanged("ann", "ann")).toBe(false);
  });

  it("remembers details after paying only for the person who pressed Give, still signed in", () => {
    expect(sameGiver("ann", "ann")).toBe(true);
    expect(sameGiver("ann", null)).toBe(false);
    expect(sameGiver("ann", "ben")).toBe(false);
    expect(sameGiver(null, null)).toBe(false);
  });
});

describe("what the give screen puts back from a kept gift", () => {
  it("signed in, the person's own gift comes back whole, with a saved-card attempt held", () => {
    const attempt = cleanPendingGift({ ...annsGift, reference: null, token: null, charged: true, attemptId: "a1" })!;
    expect(restoreChoice(attempt, "ann")).toMatchObject({ email: "ann@example.co.za", label: "For my late father", heldAttempt: true, gift: { attemptId: "a1" } });
  });

  it("signed out, only the amount and kind of gift: no email, no label", () => {
    const back = restoreChoice(annsGift, null)!;
    expect(back.email).toBeNull();
    expect(back.label).toBeNull();
    expect(back.gift.summary).toMatchObject({ cents: 18_000, email: "" });
    expect(back.heldAttempt).toBe(false);
    expect(restoreChoice(null, null)).toBeNull();
  });
});

describe("Progress's words for a waiting gift", () => {
  it("signed out (Yehuda, 06/12/2026): no 'your', no 'on this phone', no 'Thank you'", () => {
    expect(giftLead("R500", "Meals Fund", true)).toBe("R500 to Meals Fund");
    expect(checkingTitle(true)).toBe("Checking a gift");
    expect(settledTitle("paid", true)).toBe("Gift went through");
    expect(settledTitle("failed", true)).toBe("Gift didn't go through");
    expect(settledTitle("reversed", true)).toBe("Gift was refunded");
    expect(settledTitle("not_found", true)).toBe("Gift not found");
    expect(settledLine("paid", "R500", "Meals Fund", true)).toBe("R500 to Meals Fund");
    expect(settledLine("failed", "R500", "Meals Fund", true)).toBe("R500 to Meals Fund. Nothing was charged.");
    expect(settledLine("reversed", "R500", "Meals Fund", true)).toBe("R500 to Meals Fund. Nothing is owed on it.");
    expect(settledLine("not_found", "R500", "Meals Fund", true)).toBe("R500 to Meals Fund. Nothing was charged.");
    const line = "R500 to Meals Fund, started at 10:15 on 06/12/2026.";
    expect(checkingGift(line, true)).toBe("Checking a gift: R500 to Meals Fund, started at 10:15 on 06/12/2026.");
    expect(giftOf(line, true)).toBe(line);
    expect(savedCardStillGoing(line, true)).toBe(
      "R500 to Meals Fund, started at 10:15 on 06/12/2026. It was from a saved card and may still be going through. Hold to give again: we check first, and never charge twice.",
    );
    const all = [
      ...(["paid", "failed", "not_found", "reversed", "expired"] as const).flatMap((o) => [settledTitle(o, true), settledLine(o, "R500", "Meals Fund", true)]),
      checkingTitle(true), checkingGift(line, true), giftOf(line, true), savedCardStillGoing(line, true),
    ];
    for (const t of all) expect(t).not.toMatch(/\byour\b|on this phone|thank you/i);
  });

  it("signed in, the words are as before", () => {
    expect(giftLead("R500", "Meals Fund", false)).toBe("R500 to Meals Fund");
    expect(checkingTitle(false)).toBe("Checking your gift");
    expect(settledTitle("paid", false)).toBe("Your gift went through");
    for (const o of ["failed", "not_found", "reversed"] as const) expect(settledTitle(o, false)).toBe("Your gift didn't go through");
    expect(settledLine("paid", "R500", "Meals Fund", false)).toBe("Your gift of R500 to Meals Fund went through. Thank you.");
    expect(settledLine("not_found", "R500", "Meals Fund", false)).toBe("We couldn't find a payment for your gift of R500 to Meals Fund, so nothing was charged.");
    const line = "R500 to Meals Fund, started at 10:15 on 06/12/2026.";
    expect(checkingGift(line, false)).toBe(`Checking your gift of ${line}`);
    expect(giftOf(line, false)).toBe(`Your gift of ${line}`);
    expect(savedCardStillGoing(line, false)).toBe(`Your gift of ${line} It was from your saved card and may still be going through. Hold to give again: we check first, and never charge twice.`);
  });
});

describe("a kept saved-card attempt id is never lost (review 06/12/2026)", () => {
  const attempt = (id: string) => cleanPendingGift({ ...annsGift, reference: null, token: null, charged: true, attemptId: id })!;

  it("the rule: a stored attempt id (answered or not) is replaced only by the same attempt; a record with none may be", () => {
    expect(mayReplace(undefined, { attemptId: "a2" })).toBe(true);
    expect(mayReplace({ attemptId: null }, { attemptId: "a2" })).toBe(true);
    expect(mayReplace({ attemptId: "a1" }, { attemptId: "a1" })).toBe(true);
    expect(mayReplace({ attemptId: "a1" }, { attemptId: "a2" })).toBe(false);
    expect(mayReplace({ attemptId: "a1" }, { attemptId: null })).toBe(false);
  });

  it("the phone refuses to put another gift over it, and keeps it", async () => {
    expect(await keepPendingGift("ann", attempt("a1"))).toBe(true);
    expect(await keepPendingGift("ann", attempt("a2"))).toBe(false);
    expect(await keepPendingGift("ann", annsGift)).toBe(false);
    expect((await loadPendingGift("ann", "meals"))?.attemptId).toBe("a1");
  });

  it("its own answer may replace it, and once it is settled another gift may be kept", async () => {
    await keepPendingGift("ann", attempt("a1"));
    const answered = cleanPendingGift({ ...annsGift, charged: true, attemptId: "a1" })!;
    expect(await keepPendingGift("ann", answered)).toBe(true);
    expect((await loadPendingGift("ann", "meals"))?.reference).toBe("d1");
    await dropPendingAttempt("ann", "meals", "a1");
    expect(await keepPendingGift("ann", attempt("a2"))).toBe(true);
  });
});

describe("a saved-card tap held by an earlier attempt never charges (review 06/12/2026)", () => {
  const attempt = (id: string) => cleanPendingGift({ ...annsGift, reference: null, token: null, charged: true, attemptId: id })!;

  it("the phone says 'held' and hands back the earlier attempt, apart from a keep that only failed", async () => {
    await keepPendingGiftResult("ann", attempt("a1"));
    const r = await keepPendingGiftResult("ann", attempt("a2"));
    expect(r.kind).toBe("held");
    expect(r.kind === "held" && r.stored.attemptId).toBe("a1");
    expect((await keepPendingGiftResult("ann", attempt("a1"))).kind).toBe("kept");
    fail.writeAfter = 0;
    expect((await keepPendingGiftResult("ben", attempt("b1"))).kind).toBe("failed");
  });

  it("held: the payment is never started, and the earlier attempt comes back to be held on screen", async () => {
    await keepPendingGiftResult("ann", attempt("a1"));
    const keep = await keepPendingGiftResult("ann", attempt("a2"));
    const start = vi.fn(async () => "charged");
    const out = await startUnlessHeld(keep, start);
    expect(start).not.toHaveBeenCalled();
    expect(out).toEqual({ held: expect.objectContaining({ attemptId: "a1" }) });
  });

  it("kept, failed to save, or no saved card: the payment is started as before", async () => {
    for (const keep of [{ kind: "kept" as const }, { kind: "failed" as const }, null]) {
      const start = vi.fn(async () => "page");
      expect(await startUnlessHeld(keep, start)).toEqual({ started: "page" });
      expect(start).toHaveBeenCalledTimes(1);
    }
  });

  it("a pick-up skipped while a tap holds the screen is retried as soon as it is free", () => {
    expect(restoreNow(true, true)).toBe("skip");
    expect(restoreNow(true, false)).toBe("restore");
    expect(restoreNow(false, true)).toBe("none");
    expect(retryOnRelease(true)).toBe(true);
    expect(retryOnRelease(false)).toBe(false);
  });
});

describe("a payment-page tap is held too by an earlier saved-card attempt (review 06/12/2026)", () => {
  const attempt = (id: string) => cleanPendingGift({ ...annsGift, reference: null, token: null, charged: true, attemptId: id })!;

  it("the kept attempt for the charity holds the tap, and the payment is never started", async () => {
    await keepPendingGiftResult("ann", attempt("a1"));
    const keep = heldBy(await loadPendingGift("ann", "meals"));
    const start = vi.fn(async () => "page");
    expect(await startUnlessHeld(keep, start)).toEqual({ held: expect.objectContaining({ attemptId: "a1" }) });
    expect(start).not.toHaveBeenCalled();
  });

  it("a kept payment-page gift, or nothing kept, doesn't hold it", async () => {
    expect(heldBy(null)).toBeNull();
    expect(heldBy(annsGift)).toBeNull();
    const start = vi.fn(async () => "page");
    expect(await startUnlessHeld(heldBy(annsGift), start)).toEqual({ started: "page" });
  });

  it("the page's own record is refused over a kept attempt, and says so", async () => {
    await keepPendingGiftResult("ann", attempt("a1"));
    const r = await keepPendingGiftResult("ann", annsGift);
    expect(r.kind).toBe("held");
    expect((await loadPendingGift("ann", "meals"))?.attemptId).toBe("a1");
  });
});
