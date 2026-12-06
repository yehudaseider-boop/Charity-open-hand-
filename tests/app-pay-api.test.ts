import { describe, expect, it } from "vitest";
import { startPayment } from "../apps/mobile/src/lib/pay-api";

describe("app pay api", () => {
  it("posts to the server and returns its answer", async () => {
    const seen: { url: string; body: unknown }[] = [];
    const post = async (url: string, body: unknown) => {
      seen.push({ url, body });
      return { status: 200, json: { ok: true, redirectUrl: "https://pay.test/x", reference: "ref", token: "tok" } };
    };
    const args = { slug: "learning-centre", giftCents: 1800, contributionCents: 0, shownTotalCents: 1800, details: {} as never };
    const r = await startPayment("https://x.test/", args, post);
    expect(r.ok && r.reference).toBe("ref");
    expect(seen[0]).toEqual({ url: "https://x.test/api/app/checkout", body: args });
  });

  it("turns a network failure or a garbled reply into a plain message", async () => {
    const down = await startPayment("https://x.test", {} as never, async () => { throw new Error("offline"); });
    expect(!down.ok && down.message).toMatch(/connection/);
    const junk = await startPayment("https://x.test", {} as never, async () => ({ status: 502, json: "<html>" }));
    expect(junk.ok).toBe(false);
  });
});

import { cardLabel, cleanRemembered, cleanSavedCard, fetchSavedCard, lastLabel, quickAmounts, removeSavedCard } from "../apps/mobile/src/lib/pay-api";

describe("fewer taps", () => {
  const g = (slug: string, cents: number, day: number, label: string | null = null) => ({ charitySlug: slug, cents, date: new Date(2026, 9, day), label, monthly: false });
  it("offers only the donor's own past amounts: this charity's last first, no repeats, at most three", () => {
    const gifts = [g("a", 18_000, 1), g("b", 36_000, 9), g("a", 50_000, 5), g("b", 18_000, 7), g("c", 10_000, 8)];
    expect(quickAmounts(gifts, "a")).toEqual([50_000, 18_000, 36_000]);
    expect(quickAmounts([], "a")).toEqual([]);
  });
  it("starts from the label of the last gift to this charity", () => {
    expect(lastLabel([g("a", 1, 1, "Family"), g("a", 1, 5, "Work giving"), g("b", 1, 9, "Other")], "a")).toBe("Work giving");
    expect(lastLabel([], "a")).toBeNull();
  });
  it("remembers only name, email and phone, and only complete details", () => {
    expect(cleanRemembered({ first_name: "Dana", last_name: "Levi", email: "d@x.co", phone: "", id_number: "800101..." })).toEqual({ first_name: "Dana", last_name: "Levi", email: "d@x.co", phone: "" });
    expect(cleanRemembered({ first_name: "Dana" })).toBeNull();
    expect(cleanRemembered(null)).toBeNull();
  });
});

import { afterPaymentMessage, centsToInput, checkReady, paymentStatus } from "../apps/mobile/src/lib/pay-api";

describe("before and after the payment page", () => {
  it("a 404 from the server means give on the website instead", async () => {
    expect(await checkReady("https://x.test", "a", undefined, async () => ({ status: 404, json: { ok: false } }))).toEqual({ ok: false, closed: true });
  });
  it("reads whether the charity can take the gift, the campaign and the minimums", async () => {
    const seen: unknown[] = [];
    const r = await checkReady("https://x.test", "a", "c1", async (url, body) => (seen.push([url, body]), { status: 200, json: { ok: true, accepting: true, receiptsAvailable: false, campaignOpen: true, minGiftCents: 3_000, minContributionCents: 1_000 } }));
    expect(r).toEqual({ ok: true, accepting: true, paused: false, receiptsAvailable: false, s18aDetailsBy: null, campaignOpen: true, minGiftCents: 3_000, minContributionCents: 1_000, maxContributionCents: null, maxGiftCents: null, savedIdLast4: null, suggestedCents: [], savedCardsOpen: false, savedCard: null, cardChargeRates: null, contributionPresetsCents: [], contributionDefaultCents: 0 });
    expect(seen[0]).toEqual(["https://x.test/api/app/ready", { slug: "a", campaignId: "c1" }]);
  });
  it("reads the last day to add s18A details after paying, only as a dd/mm/yyyy date", async () => {
    const base = { ok: true, accepting: true, receiptsAvailable: true, campaignOpen: false, minGiftCents: 3_000, minContributionCents: 1_000 };
    expect(await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: { ...base, s18aDetailsBy: "31/05/2027" } }))).toMatchObject({ s18aDetailsBy: "31/05/2027" });
    expect(await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: { ...base, s18aDetailsBy: "<b>soon</b>" } }))).toMatchObject({ s18aDetailsBy: null });
  });
  it("reads the contribution buttons, keeping only sensible amounts and a default that is one of them", async () => {
    const base = { ok: true, accepting: true, receiptsAvailable: false, campaignOpen: false, minGiftCents: 3_000, minContributionCents: 1_000 };
    const r = await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: { ...base, contributionPresetsCents: [1_000, 2_000, 3_000], contributionDefaultCents: 2_000 } }));
    expect(r).toMatchObject({ contributionPresetsCents: [1_000, 2_000, 3_000], contributionDefaultCents: 2_000 });
    const odd = await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: { ...base, contributionPresetsCents: [500, 2_000, "30", 1.5], contributionDefaultCents: 3_000 } }));
    expect(odd).toMatchObject({ contributionPresetsCents: [2_000], contributionDefaultCents: 0 });
  });
  it("reads the most a donor can add for Givezy, and null when an older server doesn't say or sends nonsense", async () => {
    const base = { ok: true, accepting: true, receiptsAvailable: false, campaignOpen: false, minGiftCents: 3_000, minContributionCents: 1_000 };
    expect(await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: { ...base, maxContributionCents: 500_000 } }))).toMatchObject({ maxContributionCents: 500_000 });
    expect(await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: base }))).toMatchObject({ maxContributionCents: null });
    expect(await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: { ...base, maxContributionCents: "5000" } }))).toMatchObject({ maxContributionCents: null });
    expect(await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: { ...base, maxContributionCents: -1 } }))).toMatchObject({ maxContributionCents: null });
  });
  it("offline is a plain message, not the website hand-off", async () => {
    const r = await checkReady("https://x.test", "a", undefined, async () => { throw new Error("offline"); });
    expect(r.ok === false && !r.closed && r.message).toMatch(/connection/);
  });
  it("an unknown or unreachable payment status reads as unknown, never as paid or still confirming", async () => {
    expect(await paymentStatus("https://x.test", "r", "t", async () => ({ status: 200, json: { ok: true, outcome: "paid" } }))).toBe("paid");
    expect(await paymentStatus("https://x.test", "r", "t", async () => ({ status: 200, json: { ok: true, outcome: "pending" } }))).toBe("pending");
    // No usable answer is "unknown", never "pending": the donor may have come back from a declined card.
    expect(await paymentStatus("https://x.test", "r", "t", async () => ({ status: 200, json: { ok: true, outcome: "weird" } }))).toBe("unknown");
    expect(await paymentStatus("https://x.test", "r", "t", async () => { throw new Error("offline"); })).toBe("unknown");
    expect(await paymentStatus("https://x.test", "r", "t", async () => ({ status: 500, json: { ok: false } }))).toBe("unknown");
    expect(await paymentStatus("https://x.test", "r", "t", async () => ({ status: 200, json: { ok: true, outcome: "reversed" } }))).toBe("reversed");
    expect(afterPaymentMessage("reversed")).toMatch(/refunded, so nothing is owed/);
  });
  it("tells the donor plainly whether anything was charged", () => {
    expect(afterPaymentMessage("failed")).toMatch(/nothing was charged/);
    expect(afterPaymentMessage("review")).toMatch(/don't pay again/);
    expect(afterPaymentMessage("pending")).toMatch(/please don.t pay again: tap Check again/);
    expect(afterPaymentMessage("pending", false, new Date("2026-10-18T12:05:00Z"))).toMatch(/Last checked at 14:05\./);
    expect(afterPaymentMessage("not_found")).toMatch(/nothing was charged/);
    for (const o of ["failed", "review", "pending", "not_found"] as const) expect(afterPaymentMessage(o)).not.toMatch(/!|—/);
  });

  it("signed out, the follow-on sentences say 'the', never 'your'; signed in, unchanged (Yehuda, 06/12/2026)", () => {
    expect(afterPaymentMessage("failed")).toBe("This payment didn't go through, so nothing was charged. This usually means the card was declined or the payment page was closed. The details are still here: hold to give to try again, or use another card.");
    expect(afterPaymentMessage("reversed")).toBe("This donation was refunded, so nothing is owed on it. The details are still here if you'd like to give again.");
    expect(afterPaymentMessage("not_found")).toBe("We couldn't find that payment, so nothing was charged. The details are still here: hold to give to try again.");
    expect(afterPaymentMessage("pending")).toBe("We're still waiting to hear whether the payment went through. If you finished paying, please don't pay again: tap Check again in a minute, or wait for the confirmation email. If you closed the page without paying, nothing was charged.");
    expect(afterPaymentMessage("pending", true)).toBe("The bank is still confirming this payment. Please don't give again: tap Check again in a minute. We'll also email you when it's through.");
    for (const o of ["failed", "reversed", "not_found", "pending", "review", "unknown", "expired"] as const) {
      expect(afterPaymentMessage(o)).not.toMatch(/\byour\b/i);
      expect(afterPaymentMessage(o, true)).not.toMatch(/\byour\b/i);
    }
    expect(afterPaymentMessage("failed", false, undefined, true)).toBe("This payment didn't go through, so nothing was charged. This usually means the card was declined or the payment page was closed. Your details are still here: hold to give to try again, or use another card.");
    expect(afterPaymentMessage("reversed", false, undefined, true)).toBe("This donation was refunded, so nothing is owed on it. Your details are still here if you'd like to give again.");
    expect(afterPaymentMessage("not_found", false, undefined, true)).toBe("We couldn't find that payment, so nothing was charged. Your details are still here: hold to give to try again.");
    expect(afterPaymentMessage("pending", false, undefined, true)).toBe("We're still waiting to hear whether your payment went through. If you finished paying, please don't pay again: tap Check again in a minute, or wait for your confirmation email. If you closed the page without paying, nothing was charged.");
    expect(afterPaymentMessage("pending", true, undefined, true)).toBe("Your bank is still confirming this payment. Please don't give again: tap Check again in a minute. We'll also email you when it's through.");
  });
  it("puts a past amount in the box as the donor would type it", () => {
    expect(centsToInput(18_000)).toBe("180");
    expect(centsToInput(18_050)).toBe("180.50");
    expect(centsToInput(125_005)).toBe("1250.05");
  });
});

describe("saved ID number in the app", () => {
  it("sends the sign-in token to our server only, and reads back four digits at most", async () => {
    const seen: (string | null | undefined)[] = [];
    const r = await checkReady("https://x.test", "a", undefined, async (_u, _b, token) => (seen.push(token), { status: 200, json: { ok: true, accepting: true, receiptsAvailable: true, campaignOpen: false, minGiftCents: 3_000, minContributionCents: 1_000, savedIdLast4: "9087" } }), "tok");
    expect(seen).toEqual(["tok"]);
    expect(r.ok && r.savedIdLast4).toBe("9087");
    const odd = await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: { ok: true, accepting: true, receiptsAvailable: true, campaignOpen: false, minGiftCents: 3_000, minContributionCents: 1_000, savedIdLast4: "8001015009087" } }));
    expect(odd.ok && odd.savedIdLast4).toBeNull();
  });
});

describe("saved card in the app", () => {
  it("shows only brand, last four digits and expiry, and drops anything else the server sends", () => {
    expect(cleanSavedCard({ brand: "visa", last4: "4242", expires: "12/2030", code: "AUTH_SECRET" })).toEqual({ brand: "visa", last4: "4242", expires: "12/2030" });
    expect(cleanSavedCard({ brand: "visa", last4: "42" })).toBeNull();
    expect(cleanSavedCard(null)).toBeNull();
    expect(cleanSavedCard({ last4: "4242", expires: "soon" })).toEqual({ brand: null, last4: "4242", expires: null });
  });

  it("names the card for the donor", () => {
    expect(cardLabel({ brand: "visa", last4: "4242", expires: null })).toBe("Visa ending 4242");
    expect(cardLabel({ brand: null, last4: "4242", expires: null })).toBe("Card ending 4242");
  });

  it("reads the switch and the card from the ready check", async () => {
    const reply = { ok: true, accepting: true, minGiftCents: 3000, minContributionCents: 1000, savedCardsOpen: true, savedCard: { brand: "mastercard", last4: "5100", expires: "01/2029" } };
    const r = await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: reply }), "tok");
    expect(r.ok && r.savedCardsOpen).toBe(true);
    expect(r.ok && r.savedCard?.last4).toBe("5100");
    const off = await checkReady("https://x.test", "a", undefined, async () => ({ status: 200, json: { ...reply, savedCardsOpen: undefined, savedCard: undefined } }));
    expect(off.ok && off.savedCardsOpen).toBe(false);
    expect(off.ok && off.savedCard).toBeNull();
  });

  it("loads and removes the saved card with the donor's token", async () => {
    const seen: string[] = [];
    const send = async (method: string, url: string, token: string) => {
      seen.push(`${method} ${url} ${token}`);
      return { status: 200, json: method === "GET" ? { ok: true, card: { brand: "visa", last4: "4242", expires: "12/2030" } } : { ok: true } };
    };
    const got = await fetchSavedCard("https://x.test/", "tok", send);
    expect(got.ok && got.card?.last4).toBe("4242");
    expect((await removeSavedCard("https://x.test", "tok", send)).ok).toBe(true);
    expect(seen).toEqual(["GET https://x.test/api/app/saved-card tok", "DELETE https://x.test/api/app/saved-card tok"]);
  });

  it("says plainly when saved cards are off, or the network is down", async () => {
    const closed = await fetchSavedCard("https://x.test", "tok", async () => ({ status: 404, json: null }));
    expect(!closed.ok && closed.closed).toBe(true);
    const down = await fetchSavedCard("https://x.test", "tok", async () => { throw new Error("offline"); });
    expect(!down.ok && down.message).toMatch(/connection/);
    const failed = await removeSavedCard("https://x.test", "tok", async () => ({ status: 500, json: null }));
    expect(!failed.ok && failed.message).toMatch(/couldn't remove/);
  });
});

import { fetchWithTimeout } from "../apps/mobile/src/lib/pay-api";

describe("a stalled network", () => {
  // A fetch that never answers until it is aborted, like a phone on a dead connection.
  const stalled = ((_url: string, init?: RequestInit) =>
    new Promise((_ok, fail) => init?.signal?.addEventListener("abort", () => fail(new Error("aborted"))))) as unknown as typeof fetch;

  it("gives up after the timeout with a thrown network error", async () => {
    await expect(fetchWithTimeout("https://example.org", { method: "POST" }, 20, stalled)).rejects.toThrow();
  });

  it("gives up when the reply starts but its body never finishes", async () => {
    const slowBody = ((_url: string, init?: RequestInit) =>
      Promise.resolve({ status: 200, json: () => new Promise((_ok, fail) => init?.signal?.addEventListener("abort", () => fail(new Error("aborted")))) })) as unknown as typeof fetch;
    await expect(fetchWithTimeout("https://example.org", { method: "GET" }, 20, slowBody)).rejects.toThrow();
  });

  it("returns the reply when it comes in time", async () => {
    const quick = (() => Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true }) })) as unknown as typeof fetch;
    expect(await fetchWithTimeout("https://example.org", { method: "GET" }, 1000, quick)).toEqual({ status: 200, json: { ok: true } });
  });

  it("shows the plain no-reply message to the give screen, so it never hangs", async () => {
    const post = (url: string, body: unknown) => fetchWithTimeout(url, { method: "POST", body: JSON.stringify(body) }, 20, stalled);
    expect(await startPayment("https://givezy.example", { slug: "meals", giftCents: 10_000, contributionCents: 0, shownTotalCents: 10_000, details: {} as never }, post)).toMatchObject({ ok: false, noReply: true });
    expect(await checkReady("https://givezy.example", "meals", undefined, post)).toMatchObject({ ok: false });
    expect(await paymentStatus("https://givezy.example", "ref", "tok", post)).toBe("unknown");
  });
});

describe("the server's own words reach the donor (sweep of 18/11/2026)", () => {
  it("passes a refusal's plain message through instead of 'check your connection'", async () => {
    const r = await checkReady("https://x.test", "a", undefined, async () => ({ status: 429, json: { ok: false, message: "Too many tries from this connection. Please wait a few minutes." } }));
    expect(r).toEqual({ ok: false, message: "Too many tries from this connection. Please wait a few minutes." });
    const s = await fetchSavedCard("https://x.test", "t", async () => ({ status: 401, json: { ok: false, message: "Please sign in again." } }));
    expect(s).toEqual({ ok: false, message: "Please sign in again." });
  });

  it("still says 'check your connection' for a server fault or no message", async () => {
    const r = await checkReady("https://x.test", "a", undefined, async () => ({ status: 500, json: { ok: false, message: "boom" } }));
    expect(r.ok).toBe(false);
    expect((r as { message: string }).message).not.toBe("boom");
  });

  it("shows a card expiry sent as a single-digit month", () => {
    expect(cleanSavedCard({ last4: "4242", brand: "visa", expires: "9/2028" })?.expires).toBe("09/2028");
    expect(cleanSavedCard({ last4: "4242", brand: "visa", expires: "13/2028" })?.expires).toBeNull();
  });
});

import { reviewerSignIn, signInWithCode, type ReviewerAnswer } from "../apps/mobile/src/lib/pay-api";

describe("the app reviewer's fixed code (22/11/2026)", () => {
  const site = "https://test.givezy.co.za";
  it("returns the server's one-time token and its kind only on a clear yes", async () => {
    const yes = async () => ({ status: 200, json: { ok: true, tokenHash: "hashed-token-1234567890", type: "signup" } });
    expect(await reviewerSignIn(site, "review@givezy.co.za", "48213907", yes)).toEqual({ tokenHash: "hashed-token-1234567890", type: "signup" });
    expect(await reviewerSignIn(site, "review@givezy.co.za", "48213907", async () => ({ status: 200, json: { ok: true, tokenHash: "hashed-token-1234567890" } }))).toEqual({ tokenHash: "hashed-token-1234567890", type: "magiclink" });
    expect(await reviewerSignIn(site, "a@b.co", "1", async () => ({ status: 401, json: { ok: false, message: "That code didn't work" } }))).toBeNull();
    expect(await reviewerSignIn(site, "a@b.co", "1", async () => ({ status: 200, json: { ok: true } }))).toBeNull();
    expect(await reviewerSignIn(site, "a@b.co", "1", async () => Promise.reject(new Error("offline")))).toBeNull();
    expect(await reviewerSignIn("", "review@givezy.co.za", "48213907", yes)).toBeNull();
  });
  it("passes on the server's reason when it must wait, is busy, or needs Send code first (review 22/11/2026)", async () => {
    for (const status of [409, 429, 503]) {
      expect(await reviewerSignIn(site, "review@givezy.co.za", "48213907", async () => ({ status, json: { ok: false, message: "Too many tries. Please wait an hour and try again." } }))).toEqual({ message: "Too many tries. Please wait an hour and try again." });
    }
    expect(await reviewerSignIn(site, "review@givezy.co.za", "48213907", async () => ({ status: 429, json: null }))).toBeNull();
  });
});

describe("signing in with a typed code", () => {
  const wrong = { error: { name: "AuthApiError", status: 403 } };
  const steps = (over: Partial<Parameters<typeof signInWithCode>[0]> = {}) => {
    const calls: string[] = [];
    return {
      calls,
      run: () =>
        signInWithCode({
          verifyCode: async () => (calls.push("code"), wrong),
          isNetworkError: (e) => e.name === "AuthRetryableFetchError",
          offline: "We couldn't reach Givezy.",
          reviewer: async (): Promise<ReviewerAnswer> => (calls.push("reviewer"), null),
          verifyToken: async (_t, type) => (calls.push(`token:${type}`), { error: null }),
          ...over,
        }),
    };
  };
  it("a right code signs in without asking our server", async () => {
    const s = steps({ verifyCode: async () => ({ error: null }) });
    expect(await s.run()).toEqual({ ok: true });
    expect(s.calls).toEqual([]);
  });
  it("a lost connection says so, and never asks the reviewer check", async () => {
    const s = steps({ verifyCode: async () => ({ error: { name: "AuthRetryableFetchError" } }) });
    expect(await s.run()).toEqual({ ok: false, message: "We couldn't reach Givezy." });
    expect(s.calls).toEqual([]);
  });
  it("a wrong code that isn't the reviewer's gets the usual message", async () => {
    const s = steps();
    expect(await s.run()).toEqual({ ok: false, message: "That code didn't work or has expired. Check it, or tap Send a new code." });
  });
  it("the reviewer's code is exchanged with Supabase as the kind of token it is", async () => {
    const s = steps({ reviewer: async () => ({ tokenHash: "hashed-token-1234567890", type: "signup" }) });
    expect(await s.run()).toEqual({ ok: true });
    expect(s.calls).toEqual(["code", "token:signup"]);
  });
  it("a token Supabase turns down gets the usual message, and the server's reason is shown as it is", async () => {
    expect(await steps({ reviewer: async () => ({ tokenHash: "hashed-token-1234567890", type: "magiclink" }), verifyToken: async () => ({ error: new Error("expired") }) }).run()).toMatchObject({ ok: false, message: expect.stringMatching(/didn't work/) });
    expect(await steps({ reviewer: async () => ({ message: "Tap Send code first, then type the code." }) }).run()).toEqual({ ok: false, message: "Tap Send code first, then type the code." });
  });
});
