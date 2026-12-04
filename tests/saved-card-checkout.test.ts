/**
 * Saved cards for once-off gifts, through the app's checkout endpoint with the database and gateway
 * faked: closed unless switched on, signed-in donors only, their own email only, never with a monthly
 * gift, and a charge on the saved card that is only ever treated as a first indication.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Op = { table: string; op: string; row?: Record<string, unknown> };
const ops: Op[] = [];
const checkouts: Record<string, unknown>[] = [];
const charges: Record<string, unknown>[] = [];
let chargeResult: () => Promise<{ status: string }> = async () => ({ status: "pending" });
let refusal = false;
/** The refusal names the card (declined, expired). */
let decline = false;
/** False: a gateway that can't save a card yet (Stitch, until its test system). */
let canSaveCards = true;
let stored: { code: string; gateway: string } | null = { code: "AUTH_SECRET", gateway: "test" };
const requests: { donationId: string; userId: string }[] = [];
/** A donation already recorded under the attempt id the app sends. */
let prior: Record<string, unknown> | null = null;
/** Audit rows the earlier attempt left (why it failed). */
let auditRows: { id: string }[] = [];
/** Donation ids looked up by id (the earlier-attempt check). */
const idLookups: string[] = [];
/** Whether marking a gift failed moves it (false: the payment check had already marked it failed). */
let updateMoves = true;
/** A table whose insert fails (a record that could not be saved). */
let failInsertOn: string | null = null;
/** The gift's status when read again by id after the first read (null: unchanged). Counted, not a trick on `prior`. */
let rereadStatus: string | null = null;
let donationReads = 0;

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "is", "limit", "lt", "gte", "in"]) b[m] = () => b;
  b.eq = (column: string, value: unknown) => {
    if (table === "donations" && column === "id") idLookups.push(String(value));
    return b;
  };
  b.insert = (row: Record<string, unknown>) => (ops.push({ table, op: "insert", row }), (b.failing = table === failInsertOn), b);
  b.update = (row: Record<string, unknown>) => (ops.push({ table, op: "update", row }), (b.updating = true), b);
  b.upsert = (row: Record<string, unknown>) => (ops.push({ table, op: "upsert", row }), b);
  b.single = async () => ({ data: { id: "donor-1" }, error: null });
  b.maybeSingle = async () => {
    if (table !== "donations") return { data: null, error: null };
    donationReads += 1;
    return { data: donationReads > 1 && rereadStatus && prior ? { ...prior, status: rereadStatus } : prior, error: null };
  };
  // An update to a gift answers with the rows it moved: none when the gift had already moved on (updateMoves false).
  b.then = (ok: (v: unknown) => unknown) =>
    Promise.resolve(b.failing ? { data: null, error: { message: "insert refused" } } : { data: table === "audit_log" ? auditRows : table === "donations" && b.updating ? (updateMoves ? [{ id: "moved" }] : []) : [], error: null }).then(ok);
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: builder }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
/** Every attempt limit used up (card-testing protection): a retry of a recorded attempt must still get its answer. */
let limitsUsedUp = false;
vi.mock("@/lib/rate-limit", () => ({
  hitRateLimit: async () => limitsUsedUp,
  takeAttempt: async () => ({ limited: limitsUsedUp, ids: [] }),
  forgetAttempts: async () => {},
  clearOldAttempts: async () => {},
  rateLimitReached: async () => limitsUsedUp,
  ipKeys: (ip: string) => [`ip:${ip}`],
  hashedKey: (kind: string, value: string) => `${kind}#${value}`,
}));
/** Gifts counted as a declined card (card-testing protection). */
const declinesCounted: string[] = [];
vi.mock("@/lib/donations/giving-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/donations/giving-guard")>()),
  recordDecline: async (donationId: string) => void declinesCounted.push(donationId),
}));
vi.mock("@/lib/donors/link",() => ({ linkDonorsToUser: async () => {}, linkDonorsForSession: async () => 0 }));
let signedIn: { userId: string; email: string } | null = null;
vi.mock("@/lib/app-auth", () => ({ appAccount: async () => signedIn }));
vi.mock("@/lib/donations/saved-id", () => ({ savedIdNumber: async () => "8001015009087", savedIdLast4: async () => "9087" }));
vi.mock("@/lib/donations/confirmation-access", () => ({ issueConfirmationToken: async () => "tok", reissueConfirmationToken: async () => "tok2" }));
vi.mock("@/lib/donations/saved-card", () => ({
  loadSavedCardToken: async () => stored,
  requestCardSave: async (donationId: string, userId: string) => void requests.push({ donationId, userId }),
}));
vi.mock("@/lib/donations/charity", () => ({
  loadDonatableCharity: async () => ({ id: "c1", name_en: "Meals", acceptingPayments: true, receiptsAvailable: true, splitAccountRef: "ACCT_1" }),
}));
/** What the provider says when asked about a reference: it has it, has never seen it, or can't be reached. */
let providerHas: "yes" | "no" | "down" | "failed" | "reversed" = "yes";
const verified: string[] = [];
class FakeGatewayError extends Error {
  notFound: boolean;
  constructor(m: string, o: { notFound?: boolean } = {}) {
    super(m);
    this.notFound = o.notFound ?? false;
  }
}
vi.mock("@/lib/gateway", () => ({
  GatewayError: FakeGatewayError,
  isGatewayRefusal: () => refusal,
  isGatewayDecline: () => refusal && decline,
  getGateway: () => ({
    name: "test",
    supportsSavedCards: canSaveCards ? undefined : false,
    verifyTransaction: async (reference: string) => {
      verified.push(reference);
      if (providerHas === "no") throw new FakeGatewayError("not found", { notFound: true });
      if (providerHas === "down") throw new FakeGatewayError("unreachable");
      if (providerHas === "reversed") return { reference, status: "failed", reversed: true, amountCents: 10_000, currency: "ZAR", gatewayTransactionId: "1" };
      return { reference, status: providerHas === "failed" ? "failed" : "pending", amountCents: 10_000, currency: "ZAR", gatewayTransactionId: "1" };
    },
    createCheckout: async (req: Record<string, unknown>) => (checkouts.push(req), { redirectUrl: "https://pay.test/x" }),
    chargeAuthorization: async (req: Record<string, unknown>) => (charges.push(req), chargeResult()),
  }),
}));

const { POST } = await import("@/app/api/app/checkout/route");
const { attemptDonationId, savedCardDonationId } = await import("@/lib/donations/schedule");

const details = { donor_type: "individual", email: "a@example.com", first_name: "Dana", last_name: "Levi", age_confirmed: true, popia_consent: true };
const gift = { slug: "meals", giftCents: 10_000, contributionCents: 0, shownTotalCents: 10_000 };
const call = (body: unknown) =>
  POST(new Request("https://site.test/api/app/checkout", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }) as never);

beforeEach(() => {
  ops.length = 0;
  checkouts.length = 0;
  charges.length = 0;
  requests.length = 0;
  chargeResult = async () => ({ status: "pending" });
  refusal = false;
  decline = false;
  canSaveCards = true;
  prior = null;
  auditRows = [];
  idLookups.length = 0;
  declinesCounted.length = 0;
  updateMoves = true;
  failInsertOn = null;
  rereadStatus = null;
  donationReads = 0;
  limitsUsedUp = false;
  providerHas = "yes";
  verified.length = 0;
  stored = { code: "AUTH_SECRET", gateway: "test" };
  signedIn = { userId: "u1", email: "A@example.com" };
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.APP_GIVING = "yes";
  process.env.SAVED_CARDS = "yes";
  process.env.SITE_URL = "https://site.test";
});

describe("saved cards: switch and sign-in", () => {
  it("is closed unless SAVED_CARDS=yes, and records nothing", async () => {
    delete process.env.SAVED_CARDS;
    const res = await call({ ...gift, saveCard: true, details });
    expect(res.status).toBe(409);
    expect((await res.json()).message).toMatch(/isn't switched on/);
    expect(ops).toHaveLength(0);
    expect(charges).toHaveLength(0);
  });

  it("needs a signed-in donor", async () => {
    signedIn = null;
    expect((await call({ ...gift, saveCard: true, details })).status).toBe(401);
    expect((await call({ ...gift, useSavedCard: true, details })).status).toBe(401);
    expect(ops).toHaveLength(0);
  });

  it("only works with the account's own email, for saving and for paying", async () => {
    for (const flag of ["saveCard", "useSavedCard"]) {
      const res = await call({ ...gift, [flag]: true, details: { ...details, email: "someone.else@example.com" } });
      expect(res.status).toBe(422);
      expect((await res.json()).fieldErrors.email).toBeTruthy();
    }
    expect(charges).toHaveLength(0);
    expect(ops).toHaveLength(0);
  });

  it("is never combined with a monthly gift, or with both choices at once", async () => {
    const monthly = await call({ ...gift, saveCard: true, details: { ...details, monthly: true, monthly_authorised: true } });
    expect(monthly.status).toBe(409);
    const both = await call({ ...gift, saveCard: true, useSavedCard: true, details });
    expect(both.status).toBe(409);
    expect(ops).toHaveLength(0);
    expect(charges).toHaveLength(0);
  });
});

describe("a payment provider that can't save cards yet", () => {
  it("says so plainly before anything is recorded, for a saved card, a new card to save, or a monthly gift", async () => {
    canSaveCards = false;
    for (const body of [
      { ...gift, saveCard: true, details },
      { ...gift, useSavedCard: true, attemptId: crypto.randomUUID(), details },
      { ...gift, details: { ...details, monthly: true, monthly_authorised: true } },
    ]) {
      const res = await call(body);
      const json = await res.json();
      expect(json.ok).toBe(false);
      expect(json.message).toMatch(/aren't available just yet, so nothing was charged/);
    }
    expect(ops).toHaveLength(0);
    expect(charges).toHaveLength(0);
    expect(checkouts).toHaveLength(0);
  });

  it("a once-off gift on the payment page still goes ahead", async () => {
    canSaveCards = false;
    const res = await call({ ...gift, details });
    expect((await res.json()).ok).toBe(true);
    expect(checkouts).toHaveLength(1);
  });
});

describe("saving a card on a once-off gift", () => {
  it("goes to the payment page for the card, records the consent and asks to keep the card", async () => {
    const res = await call({ ...gift, saveCard: true, details });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, redirectUrl: "https://pay.test/x" });
    expect(checkouts[0]).toMatchObject({ saveCard: true });
    expect(ops.filter((o) => o.table === "consents").map((o) => o.row?.kind)).toEqual(["donation", "saved_card"]);
    expect(requests).toEqual([{ donationId: expect.any(String), userId: "u1" }]);
    expect(ops.some((o) => o.table === "recurring_donations")).toBe(false);
  });

  it("a gift without the tick keeps nothing", async () => {
    await call({ ...gift, details });
    expect(checkouts[0]).toMatchObject({ saveCard: false });
    expect(requests).toHaveLength(0);
    expect(ops.filter((o) => o.table === "consents").map((o) => o.row?.kind)).toEqual(["donation"]);
  });
});

describe("paying with the saved card", () => {
  it("without the app's attempt id nothing is charged (a double tap could otherwise charge twice)", async () => {
    const res = await call({ ...gift, useSavedCard: true, details });
    expect(await res.json()).toMatchObject({ ok: false });
    expect(charges).toHaveLength(0);
  });

  it("charges the card for exactly the total shown, with no payment page", async () => {
    // No contribution to Givezy from the app (Yehuda, 04/12/2026): the gift alone.
    const res = await call({ ...gift, useSavedCard: true, attemptId: crypto.randomUUID(), details });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, charged: true, token: "tok" });
    expect(body.redirectUrl).toBeUndefined();
    expect(checkouts).toHaveLength(0);
    expect(charges).toHaveLength(1);
    expect(charges[0]).toMatchObject({ authorizationCode: "AUTH_SECRET", totalCents: 10_000, monthly: false, reference: body.reference, lines: { charityCents: 10_000, contributionCents: 0 } });
    expect(ops.filter((o) => o.table === "consents").map((o) => o.row?.kind)).toEqual(["donation"]);
  });

  it("never reveals the stored token to the app", async () => {
    const res = await call({ ...gift, useSavedCard: true, attemptId: crypto.randomUUID(), details });
    expect(JSON.stringify(await res.json())).not.toContain("AUTH_SECRET");
  });

  it("stops before recording anything when there is no saved card, or it came from another gateway", async () => {
    stored = null;
    expect((await call({ ...gift, useSavedCard: true, details })).status).toBe(409);
    stored = { code: "AUTH_SECRET", gateway: "other" };
    expect((await call({ ...gift, useSavedCard: true, details })).status).toBe(409);
    expect(ops).toHaveLength(0);
    expect(charges).toHaveLength(0);
  });

  it("a card the provider declines ends the gift as failed, and says to use another card", async () => {
    chargeResult = async () => ({ status: "failed" });
    const attemptId = crypto.randomUUID();
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(res.status).toBe(409);
    expect((await res.json()).message).toMatch(/declined/);
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(true);
    // Counted against the card-testing limits, like a card declined on the payment page (review 23/11/2026).
    expect(declinesCounted).toEqual([savedCardDonationId("u1", attemptId)]);
  });

  it("a refusal that names the card (declined, expired) ends the gift as declined", async () => {
    refusal = true;
    decline = true;
    chargeResult = async () => {
      throw new Error("Declined");
    };
    const res = await call({ ...gift, useSavedCard: true, attemptId: crypto.randomUUID(), details });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, savedCardDeclined: true });
    expect(body.message).toMatch(/declined/);
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(true);
    expect(ops.some((o) => o.table === "audit_log")).toBe(false);
    expect(declinesCounted).toHaveLength(1);
  });

  it("any other refusal charged nothing and ends the gift, but never says the card was declined, and tells a person", async () => {
    refusal = true;
    chargeResult = async () => {
      throw Object.assign(new FakeGatewayError("Invalid split"), { said: "Invalid split configuration" });
    };
    const res = await call({ ...gift, useSavedCard: true, attemptId: crypto.randomUUID(), details });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, offerPaymentPage: true });
    expect(body.savedCardDeclined).toBeUndefined();
    expect(body.message).not.toMatch(/declined/i);
    expect(body.message).toMatch(/nothing was charged/);
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(true);
    const noted = ops.find((o) => o.table === "audit_log" && o.op === "insert");
    expect(noted?.row).toMatchObject({ action: "donation.saved_card_refused", details: { said: "Invalid split configuration" } });
    // Not the card: never counted as a declined card.
    expect(declinesCounted).toEqual([]);
  });

  it("an error raised before anything was sent (a missing key, a split we won't start) closes the gift at once: nothing was charged", async () => {
    chargeResult = async () => {
      throw Object.assign(new FakeGatewayError("Missing key"), { beforeSend: true });
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call({ ...gift, useSavedCard: true, attemptId: crypto.randomUUID(), details });
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, offerPaymentPage: true });
    expect(body.charged).toBeUndefined();
    expect(body.message).toMatch(/nothing was charged/);
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(true);
    expect(declinesCounted).toEqual([]);
  });

  it("details that could not be saved after the gift row leave the attempt as it is (13/11/2026): nothing sent, never closed", async () => {
    failInsertOn = "donation_checkout_details";
    vi.spyOn(console, "error").mockImplementation(() => {});
    await call({ ...gift, useSavedCard: true, attemptId: crypto.randomUUID(), details }).catch(() => {});
    expect(charges).toHaveLength(0);
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(false);
  });

  it("a timeout or outage leaves the gift pending, because the charge may have gone through", async () => {
    chargeResult = async () => {
      throw new Error("timeout");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call({ ...gift, useSavedCard: true, attemptId: crypto.randomUUID(), details });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, charged: true });
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(false);
  });
});

describe("asking twice about the same saved-card gift", () => {
  const attemptId = "6f1c2c1e-0d2a-4c4b-9a59-2b8d6d7c1a11";
  /** The donation id the server makes from the signed-in account (u1) and the app's attempt id. */
  const donationId = savedCardDonationId("u1", attemptId);
  it("makes the donation's id from the account and the app's attempt id, never the app's id as it is (review 23/11/2026)", async () => {
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(await res.json()).toMatchObject({ ok: true, charged: true, reference: donationId });
    expect(donationId).not.toBe(attemptId);
    expect(charges[0]).toMatchObject({ reference: donationId });
    expect(ops.find((o) => o.table === "donations" && o.op === "insert")?.row).toMatchObject({ id: donationId });
    // The earlier-attempt lookup asks for the server's id, so an app's id can never reach another gift's row.
    expect(idLookups).toContain(donationId);
    expect(idLookups).not.toContain(attemptId);
  });

  it("the same attempt id from another account is another gift; from the same account, the same gift", async () => {
    expect(savedCardDonationId("u2", attemptId)).not.toBe(donationId);
    expect(savedCardDonationId("u1", attemptId.toUpperCase())).toBe(donationId);
  });

  it("an app that sends a monthly collection's id as its attempt id never gets that id (review 23/11/2026)", async () => {
    const monthlyId = attemptDonationId("rec-of-someone-else", "2026-12", 0);
    const res = await call({ ...gift, useSavedCard: true, attemptId: monthlyId, details });
    const body = await res.json();
    expect(body.reference).not.toBe(monthlyId);
    expect(idLookups).not.toContain(monthlyId);
    expect(ops.some((o) => o.table === "donations" && o.op === "insert" && o.row?.id === monthlyId)).toBe(false);
  });

  const longAgo = new Date(Date.now() - 10 * 60_000).toISOString();
  const pendingPrior = (createdAt = longAgo) => ({ status: "pending", charity_id: "c1", amount_cents: 10_000, contribution_cents: 0, total_charged_cents: 10_000, created_at: createdAt, donation_checkout_details: { email: "a@example.com", started_by_user: "u1" } });

  it("a retry of an attempt already recorded is never refused by the attempt limits (it may already be charged)", async () => {
    prior = pendingPrior();
    limitsUsedUp = true;
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, charged: true, reference: donationId });
    expect(charges).toHaveLength(0);
  });

  it("a gift an older app build sent with a contribution is answered, never told 'nothing was charged' (review 04/12/2026)", async () => {
    prior = { ...pendingPrior(), contribution_cents: 1_000, total_charged_cents: 11_000 };
    const res = await call({ ...gift, contributionCents: 1_000, shownTotalCents: 11_000, useSavedCard: true, attemptId, details });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, charged: true, reference: donationId });
    expect(charges).toHaveLength(0);
  });

  it("an older build's gift with a contribution, recorded but never sent to the provider, is closed and never charged (review 04/12/2026)", async () => {
    prior = { ...pendingPrior(), contribution_cents: 1_000, total_charged_cents: 11_000 };
    providerHas = "no";
    const res = await call({ ...gift, contributionCents: 1_000, shownTotalCents: 11_000, useSavedCard: true, attemptId, details });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ ok: false, offerPaymentPage: true, refusedContribution: true, message: expect.stringMatching(/can't be added in the app, so nothing was charged/) });
    expect(charges).toHaveLength(0);
    expect(ops.filter((o) => o.table === "donations" && o.op === "update").map((o) => o.row?.status)).toEqual(["failed"]);
    expect(ops.some((o) => o.table === "audit_log" && o.row?.action === "donation.checkout_closed")).toBe(true);
  });

  it("an older build's gift recorded moments ago is never closed while it may still be on its way (review 04/12/2026)", async () => {
    prior = { ...pendingPrior(new Date().toISOString()), contribution_cents: 1_000, total_charged_cents: 11_000 };
    providerHas = "no";
    const res = await call({ ...gift, contributionCents: 1_000, shownTotalCents: 11_000, useSavedCard: true, attemptId, details });
    expect(await res.json()).toMatchObject({ ok: false, stillChecking: true });
    expect(charges).toHaveLength(0);
    expect(ops.filter((o) => o.table === "donations" && o.op === "update")).toHaveLength(0);
    expect(ops.filter((o) => o.table === "audit_log")).toHaveLength(0);
  });

  it("the not-charged note is written before the gift is closed: if it can't be written, the gift is left as it was (review 04/12/2026)", async () => {
    prior = { ...pendingPrior(), contribution_cents: 1_000, total_charged_cents: 11_000 };
    providerHas = "no";
    failInsertOn = "audit_log";
    const res = await call({ ...gift, contributionCents: 1_000, shownTotalCents: 11_000, useSavedCard: true, attemptId, details });
    expect(res.status).toBe(503);
    expect(charges).toHaveLength(0);
    expect(ops.filter((o) => o.table === "donations" && o.op === "update")).toHaveLength(0);
  });

  const olderBuild = () => {
    prior = { ...pendingPrior(), contribution_cents: 1_000, total_charged_cents: 11_000 };
    providerHas = "no";
  };
  const askAgain = () => call({ ...gift, contributionCents: 1_000, shownTotalCents: 11_000, useSavedCard: true, attemptId, details });

  it("the gift moved on meanwhile (paid): the close moves nothing and the answer is the gift's own", async () => {
    olderBuild();
    updateMoves = false;
    rereadStatus = "paid";
    const res = await askAgain();
    expect(await res.json()).toMatchObject({ ok: true, charged: true, reference: donationId });
    expect(donationReads).toBe(2);
    expect(charges).toHaveLength(0);
  });

  it("moved on meanwhile (closed as not charged): offered the payment page, never told the card was declined", async () => {
    olderBuild();
    updateMoves = false;
    rereadStatus = "failed";
    auditRows = [{ id: "closed-note" }];
    const res = await askAgain();
    expect(await res.json()).toEqual({ ok: false, offerPaymentPage: true, message: expect.stringMatching(/nothing was charged/i) });
    expect(charges).toHaveLength(0);
  });

  it("moved on meanwhile (declined, no note): told the saved card was declined", async () => {
    olderBuild();
    updateMoves = false;
    rereadStatus = "failed";
    const res = await askAgain();
    expect(await res.json()).toMatchObject({ ok: false, savedCardDeclined: true });
    expect(charges).toHaveLength(0);
  });

  for (const status of ["refunded", "charged_back"]) {
    it(`moved on meanwhile (${status}): answered as refunded, not "wait a minute"`, async () => {
      olderBuild();
      updateMoves = false;
      rereadStatus = status;
      const res = await askAgain();
      expect(await res.json()).toEqual({ ok: false, message: expect.stringMatching(/was refunded, so nothing is owed/) });
    });

    it(`an attempt already ${status} is never answered as charged (review 04/12/2026)`, async () => {
      prior = { ...pendingPrior(), status };
      const res = await call({ ...gift, useSavedCard: true, attemptId, details });
      expect(await res.json()).toEqual({ ok: false, message: expect.stringMatching(/was refunded, so nothing is owed/) });
      expect(charges).toHaveLength(0);
    });
  }

  it("a retry finds the not-charged note already written and doesn't write it again (review 04/12/2026)", async () => {
    olderBuild();
    auditRows = [{ id: "closed-note" }];
    const res = await askAgain();
    expect(res.status).toBe(422);
    expect(ops.filter((o) => o.table === "audit_log" && o.op === "insert")).toHaveLength(0);
    expect(ops.filter((o) => o.table === "donations" && o.op === "update").map((o) => o.row?.status)).toEqual(["failed"]);
  });

  it("the same total split differently is a mismatch, never a charge with a contribution the gift doesn't have (review 04/12/2026)", async () => {
    // Recorded: R110 gift, no contribution. Asked again as R100 + R10: the same R110 total.
    prior = { ...pendingPrior(), amount_cents: 11_000, total_charged_cents: 11_000 };
    providerHas = "no";
    const res = await call({ ...gift, contributionCents: 1_000, shownTotalCents: 11_000, useSavedCard: true, attemptId, details });
    expect(await res.json()).toMatchObject({ ok: false, attemptMismatch: true });
    expect(charges).toHaveLength(0);
  });

  it("a new saved-card gift with a contribution is refused, with nothing recorded and no charge (Yehuda, 04/12/2026)", async () => {
    const res = await call({ ...gift, contributionCents: 1_000, shownTotalCents: 11_000, useSavedCard: true, attemptId, details });
    // 422, as for a gift without a saved card; `offerPaymentPage` is the app's word for "nothing was charged, this
    // attempt is over", so a held attempt with no gift recorded is dropped and the form unlocks (review 04/12/2026).
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ ok: false, offerPaymentPage: true, refusedContribution: true, message: "A contribution to Givezy can't be added in the app, so nothing was charged. Please update the app and try again." });
    expect(charges).toHaveLength(0);
    expect(checkouts).toHaveLength(0);
    expect(ops.filter((o) => o.op === "insert")).toHaveLength(0);
  });

  it("a new attempt with every limit used up is refused plainly, before anything is recorded or charged", async () => {
    limitsUsedUp = true;
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(res.status).toBe(429);
    expect((await res.json()).message).toMatch(/^Too many tries .*Nothing was charged\./);
    expect(charges).toHaveLength(0);
    expect(ops.filter((o) => o.table === "donations" && o.op === "insert")).toHaveLength(0);
  });

  it("never charges again: the first answer comes back once the provider has the charge", async () => {
    prior = pendingPrior();
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(await res.json()).toMatchObject({ ok: true, charged: true, reference: donationId, token: "tok2" });
    expect(verified).toEqual([donationId]);
    expect(charges).toHaveLength(0);
    expect(ops.filter((o) => o.op === "insert")).toHaveLength(0);
  });

  it("a first try that stopped before the charge was sent: the retry sends it, under the same reference, and adds what was missing", async () => {
    prior = pendingPrior();
    providerHas = "no";
    const res = await call({ ...gift, useSavedCard: true, attemptId, details: { ...details, giving_label: "Work giving" } });
    expect(await res.json()).toMatchObject({ ok: true, charged: true, reference: donationId, token: "tok2" });
    expect(charges).toHaveLength(1);
    expect(charges[0]).toMatchObject({ reference: donationId, totalCents: 10_000, authorizationCode: "AUTH_SECRET" });
    // The donation and its details are already there: only the consent is added (the label is upserted).
    expect(ops.filter((o) => o.op === "insert").map((o) => o.table)).toEqual(["consents"]);
    expect(ops.filter((o) => o.op === "upsert").map((o) => [o.table, o.row?.label])).toEqual([["donation_giving_kinds", "Work giving"]]);
    expect(ops.some((o) => o.table === "donations" && o.op === "insert")).toBe(false);
  });

  it("never races a first try that may still be on its way to the provider", async () => {
    prior = pendingPrior(new Date().toISOString());
    providerHas = "no";
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.message).toMatch(/wait a minute/);
    expect(charges).toHaveLength(0);
  });

  it("when the provider can't be asked, nothing is charged and nothing is claimed", async () => {
    prior = pendingPrior();
    providerHas = "down";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.charged).toBeUndefined();
    expect(body.message).toMatch(/try again/);
    expect(charges).toHaveLength(0);
  });

  it("a retried charge the provider turns down because the first one reached it is not marked failed", async () => {
    prior = pendingPrior();
    let asked = 0;
    providerHas = "no";
    refusal = true;
    chargeResult = async () => {
      asked++;
      providerHas = "yes"; // the provider now has the first try's charge under this reference
      throw new Error("duplicate reference");
    };
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(await res.json()).toMatchObject({ ok: true, charged: true, reference: donationId });
    expect(asked).toBe(1);
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(false);
  });

  it("a first try the provider holds as declined is declined on the retry too, not claimed as charged", async () => {
    prior = pendingPrior();
    providerHas = "failed";
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(await res.json()).toMatchObject({ ok: false, savedCardDeclined: true });
    expect(charges).toHaveLength(0);
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(true);
    expect(declinesCounted).toEqual([donationId]);
  });

  it("a first try that was paid and then refunded is never answered as a declined card (review 20/11/2026)", async () => {
    prior = pendingPrior();
    providerHas = "reversed";
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    const body = await res.json();
    expect(body).toMatchObject({ ok: false });
    expect(body.savedCardDeclined).toBeUndefined();
    expect(body.message).toMatch(/refunded, so nothing is owed/);
    expect(charges).toHaveLength(0);
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(false);
  });

  it("a retried charge turned down while the provider can't be asked is neither claimed nor marked failed", async () => {
    prior = pendingPrior();
    providerHas = "no";
    refusal = true;
    chargeResult = async () => {
      providerHas = "down";
      throw new Error("refused");
    };
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    const body = await res.json();
    expect(body).toMatchObject({ ok: false });
    expect(body.charged).toBeUndefined();
    expect(body.message).toMatch(/won't be charged twice/);
    expect(ops.some((o) => o.table === "donations" && o.op === "update" && o.row?.status === "failed")).toBe(false);
  });

  it("a retried charge turned down because the provider holds the first one as declined is declined", async () => {
    prior = pendingPrior();
    providerHas = "no";
    refusal = true;
    chargeResult = async () => {
      providerHas = "failed";
      throw new Error("refused");
    };
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(await res.json()).toMatchObject({ ok: false, savedCardDeclined: true });
    expect(declinesCounted).toEqual([donationId]);
  });

  it("a declined saved card the payment check already marked failed is not counted a second time (review 23/11/2026)", async () => {
    prior = pendingPrior();
    providerHas = "no";
    refusal = true;
    chargeResult = async () => {
      providerHas = "failed";
      throw new Error("refused");
    };
    updateMoves = false;
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(await res.json()).toMatchObject({ ok: false, savedCardDeclined: true });
    expect(declinesCounted).toEqual([]);
  });

  it("a declined first try stays declined, and is not counted a second time", async () => {
    prior = { status: "failed", charity_id: "c1", amount_cents: 10_000, contribution_cents: 0, total_charged_cents: 10_000, created_at: longAgo, donation_checkout_details: { email: "a@example.com", started_by_user: "u1" } };
    const res = await call({ ...gift, useSavedCard: true, attemptId, details });
    expect(await res.json()).toMatchObject({ ok: false, savedCardDeclined: true });
    expect(charges).toHaveLength(0);
    expect(declinesCounted).toEqual([]);
  });

  it("an earlier try that failed for a reason other than the card is never answered as declined (review 18/11/2026)", async () => {
    prior = { status: "failed", charity_id: "c1", amount_cents: 10_000, contribution_cents: 0, total_charged_cents: 10_000, created_at: longAgo, donation_checkout_details: { email: "a@example.com", started_by_user: "u1" } };
    auditRows = [{ id: "a1" }];
    const body = await (await call({ ...gift, useSavedCard: true, attemptId, details })).json();
    expect(body).toMatchObject({ ok: false, offerPaymentPage: true });
    expect(body.savedCardDeclined).toBeUndefined();
    expect(body.message).toMatch(/nothing was charged/);
    expect(charges).toHaveLength(0);
  });

  it("the 'still sending' and 'couldn't check' answers say so, so the app keeps the attempt (review 18/11/2026)", async () => {
    prior = pendingPrior(new Date().toISOString());
    providerHas = "no";
    expect(await (await call({ ...gift, useSavedCard: true, attemptId, details })).json()).toMatchObject({ ok: false, stillChecking: true });
    prior = pendingPrior();
    providerHas = "down";
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await (await call({ ...gift, useSavedCard: true, attemptId, details })).json()).toMatchObject({ ok: false, stillChecking: true });
    expect(charges).toHaveLength(0);
  });

  it("refuses an id started by another account, even with the same email, amount and charity", async () => {
    for (const owner of ["u2", null]) {
      prior = { ...pendingPrior(), donation_checkout_details: { email: "a@example.com", started_by_user: owner } };
      const res = await call({ ...gift, useSavedCard: true, attemptId, details });
      expect(await res.json()).toMatchObject({ ok: false, attemptMismatch: true });
    }
    expect(charges).toHaveLength(0);
    expect(verified).toHaveLength(0);
  });

  it("refuses an id that belongs to another gift (different amount, email or charity)", async () => {
    for (const p of [
      { total_charged_cents: 25_000, charity_id: "c1", email: "a@example.com" },
      { total_charged_cents: 10_000, charity_id: "c2", email: "a@example.com" },
      { total_charged_cents: 10_000, charity_id: "c1", email: "b@example.com" },
    ]) {
      prior = { status: "paid", charity_id: p.charity_id, amount_cents: p.total_charged_cents, contribution_cents: 0, total_charged_cents: p.total_charged_cents, donation_checkout_details: { email: p.email, started_by_user: "u1" } };
      const res = await call({ ...gift, useSavedCard: true, attemptId, details });
      expect((await res.json()).ok).toBe(false);
    }
    expect(charges).toHaveLength(0);
  });
});
