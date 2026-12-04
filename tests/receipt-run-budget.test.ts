/**
 * Review 23/11/2026, the receipt runs: a sign-off or Finish stops cleanly before the request's time limit and carries on
 * with the approved remainder when Finish is pressed again; each receipt is emailed right after it is issued; a stale email
 * claim is flagged for a person, never resent; a receipt email marked "unknown" can be settled by an admin; and Finish
 * checks the result of its final save. The database, Chrome and the email service are stand-ins.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EmailMessage } from "@/lib/email";
import type { CharityRow, DonorRow } from "@/lib/receipts/details";
import { runReceiptsJob, remainingText, TIME_SPARE_MS, type IssuedReceipt, type JobSummary, type ReceiptStore } from "@/lib/receipts/issue";
import type { PlanCharity, PlanDonation } from "@/lib/receipts/plan";
import { planReceipts } from "@/lib/receipts/plan";
import { certificateFingerprint, type DecidedReceipt, type StoredDecision } from "@/lib/receipts/review";
import { supabaseReceiptStore } from "@/lib/receipts/store";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
const { runNeedsFinishing } = await import("@/lib/receipts/runs");

const charity: PlanCharity & CharityRow = {
  id: "c1", isS18a: true, mandateSignedAt: "2026-03-09T00:00:00+02:00", s18aPeriods: [{ startedAt: "2026-03-09T00:00:00+02:00", endedAt: null }], quickgive_code: "LTC",
  legal_name_en: "Linksfield Learning Centre NPC", npo_number: "123-456 NPO", pbo_number: "930012345", s18a_reference: "18A/2026/1",
  address_line1: "1 Test Road", address_line2: null, suburb: "Linksfield", city: "Johannesburg", postal_code: "2192",
} as PlanCharity & CharityRow;
const donor: DonorRow = {
  donor_type: "individual", first_name: "Sarah", last_name: "Levin", organisation_name: null, registration_number: null,
  address_line1: "5 Test Road", address_line2: null, suburb: null, city: "Johannesburg", postal_code: "2192", id_number_last4: "9085", tax_reference_last4: null,
};
const don = (id: string): PlanDonation => ({ id, charityId: "c1", donorId: `u-${id}`, donorIdentity: "", taxYear: 2027, amountCents: 50_000, status: "paid", wants18a: true, paidAt: "2026-10-01T10:00:00Z" });

describe("a run that runs out of time", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  function setup() {
    const donations = ids.map(don);
    const issued: IssuedReceipt[] = [];
    const events: string[] = [];
    const receipted = new Set<string>();
    const decisions = async (taxYear: number): Promise<StoredDecision[]> =>
      planReceipts({ taxYear, donations, charities: [charity], alreadyReceipted: new Set() }).receipts.map((r, i) => ({
        id: `dec${i}`, charityId: r.charityId, taxYear, donorId: r.donorId, donorIdentity: r.donorIdentity, decision: "approved" as const,
        certificateFingerprint: certificateFingerprint(r), decidedAt: "2027-03-02T08:00:00Z",
      }));
    let t = 0;
    const store: ReceiptStore = {
      listDonations: async () => donations,
      listCharities: async () => [charity],
      receiptedDonationIds: async () => receipted,
      listDecisions: async (y) => decisions(y),
      donorDetailsFor: async (dids) => dids.map((id) => ({ id, paidAt: "2026-10-01T10:00:00Z", amountCents: 50_000, recordedMethod: null, donor })),
      issue: async (r, c, details) => {
        // Each receipt takes ten seconds in all.
        t += 10_000;
        r.donationIds.forEach((id) => receipted.add(id));
        const receipt = { id: `r${issued.length + 1}`, reference: `${c.quickgive_code}-2027-000${issued.length + 1}`, charityId: r.charityId, details, pdfPath: null };
        issued.push(receipt);
        events.push(`issue ${receipt.id}`);
        return receipt;
      },
      listIssuedWithoutPdf: async () => [],
      savePdf: async (r) => void events.push(`pdf ${r.id}`),
      listToEmail: async (_y, _c, only) => issued.filter((r) => !only || r.id === only).map((r) => ({ ...r, pdfPath: "x.pdf", email: `${r.id}@example.co.za` })).filter((r) => !events.includes(`email ${r.id}`)),
      readPdf: async () => Buffer.from("%PDF"),
      claimEmail: async () => true,
      markEmailed: async (r) => void events.push(`email ${r.id}`),
      releaseEmail: async () => {},
    };
    return { store, events, clock: () => t };
  }
  const base = { taxYear: 2027, today: "2027-03-10", now: new Date("2027-03-10T08:00:00Z"), mode: "issue" as const, render: async () => Buffer.from("%PDF") };
  const mailer = { transport: { name: "test", send: async (_m: EmailMessage) => "sent" as const }, siteUrl: "https://example.co.za", platformName: "Givezy" };

  it("stops with TIME_SPARE_MS to spare, says how many are left, and emails each receipt right after it is issued", async () => {
    const { store, events, clock } = setup();
    const s = await runReceiptsJob({ store, ...base, mailer, deadline: 60_000, clock, fingerprint: (r) => `left:${r.length}` });
    expect(TIME_SPARE_MS).toBe(15_000);
    // Receipts start while the clock is at or before 45 s: five of the six.
    expect(s).toMatchObject({ issued: 5, pdfsMade: 5, emailed: 5, remaining: 1, stoppedForTime: true });
    // The record of the list as it stood: the sixth, still approved and unissued.
    expect(s.remainingFingerprint).toBe("left:1");
    // Each one is emailed before the next is issued, so a run cut off later still leaves what it got to emailed.
    expect(events.slice(0, 6)).toEqual(["issue r1", "pdf r1", "email r1", "issue r2", "pdf r2", "email r2"]);
    expect(remainingText(s)).toMatch(/^1 approved receipt is still to issue.*Press Finish again/);
  });

  it("a PDF that failed once and was made again in the same run leaves no failure on the record, so the run isn't 'not finished' (24/11/2026)", async () => {
    const { store, events } = setup();
    const made = new Set<string>();
    let renders = 0;
    // The first PDF fails (Chrome closed under it); the retry for receipts issued without a PDF works.
    const withoutPdf: IssuedReceipt[] = [];
    const issue = store.issue;
    store.issue = async (r, c, d) => {
      const x = await issue(r, c, d);
      withoutPdf.push(x);
      return x;
    };
    store.savePdf = async (r) => void (made.add(r.id), events.push(`pdf ${r.id}`));
    store.listIssuedWithoutPdf = async () => withoutPdf.filter((r) => !made.has(r.id));
    const s = await runReceiptsJob({ store, ...base, mailer, render: async () => { if (++renders === 1) throw new Error("browser.newPage: Target page, context or browser has been closed"); return Buffer.from("%PDF"); } });
    expect(s).toMatchObject({ issued: 6, pdfsMade: 6, emailed: 6 });
    expect(s.failed).toEqual([]);
    expect(runNeedsFinishing(s)).toBe(false);
  });

  it("a PDF that fails and is never made stays on the record, and the run needs finishing", async () => {
    const { store } = setup();
    const s = await runReceiptsJob({ store, ...base, mailer, render: async () => { throw new Error("no Chrome"); } });
    expect(s.failed.length).toBeGreaterThan(0);
    expect(runNeedsFinishing(s)).toBe(true);
  });

  it("does nothing special without a deadline (the script that issues everything on a machine)", async () => {
    const { store } = setup();
    const s = await runReceiptsJob({ store, ...base, mailer });
    expect(s).toMatchObject({ issued: 6, emailed: 6 });
    expect(s.remaining).toBeUndefined();
    expect(remainingText(s)).toBe("");
  });
});

// ---- the run (runs.ts) with a stand-in database ----

type Op = { table: string; op: string; patch?: Record<string, unknown>; filters: Record<string, unknown> };
function makeDb(answer: (op: Op) => { data?: unknown; error?: { message: string; code?: string } | null; count?: number }) {
  const ops: Op[] = [];
  const from = (table: string) => {
    const o: Op = { table, op: "select", filters: {} };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "order", "range", "limit", "not", "is", "lt", "gte", "in", "or"]) b[m] = () => b;
    b.eq = (c: string, v: unknown) => ((o.filters[c] = v), b);
    for (const m of ["update", "upsert", "delete", "insert"]) b[m] = (p?: Record<string, unknown>) => ((o.op = m), (o.patch = p), b);
    const run = () => (ops.push(o), Promise.resolve(answer(o)).then((r) => ({ data: null, error: null, ...r })));
    b.maybeSingle = run;
    b.single = run;
    b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run().then(res, rej);
    return b;
  };
  return { db: { from } as unknown as SupabaseClient, ops };
}

describe("a Finish that carries on, and one that fails to save", () => {
  const summaryOf = (o: Partial<JobSummary>): JobSummary => ({ taxYear: 2027, mode: "issue", planned: 6, issued: 5, pdfsMade: 5, emailed: 5, emailFailed: 0, skippedByReason: {}, needsAttention: [], checkIdentities: [], failed: [], ...o });
  type RunRow = Record<string, unknown> & { summary: (JobSummary & { finishingSince?: string }) | null; finished_at: string | null };

  /**
   * A stand-in for the receipt_runs row that honours eq and is (null) on writes, as Postgres does: a write whose
   * condition no longer matches the row changes nothing and returns no rows. Reads of the run can be held until
   * `readers` presses have all read it (two presses at the same moment).
   */
  async function load(opts: { run: RunRow; issuedSoFar?: number; readers?: number; failSave?: boolean; job: (a: Parameters<typeof runReceiptsJob>[0]) => Promise<JobSummary> }) {
    vi.resetModules();
    const row = structuredClone(opts.run);
    const writes: Record<string, unknown>[] = [];
    let waiting: (() => void)[] = [];
    const from = (table: string) => {
      const eqs: [string, unknown][] = [];
      const nulls: string[] = [];
      let patch: Record<string, unknown> | null = null;
      const b: Record<string, unknown> = {};
      for (const m of ["select", "order", "range", "limit", "not", "lt", "gte", "in", "or"]) b[m] = () => b;
      b.eq = (c: string, v: unknown) => (eqs.push([c, v]), b);
      b.is = (c: string) => (nulls.push(c), b);
      b.update = (p: Record<string, unknown>) => ((patch = p), b);
      const exec = async () => {
        if (table === "s18a_receipts") return { data: null, error: null, count: opts.issuedSoFar ?? 0 };
        if (table !== "receipt_runs") return { data: null, error: null };
        if (!patch) {
          const snapshot = structuredClone(row);
          if (opts.readers && opts.readers > 1) {
            await new Promise<void>((go) => {
              waiting.push(go);
              if (waiting.length === opts.readers) {
                waiting.forEach((w) => w());
                waiting = [];
              }
            });
          }
          return { data: snapshot, error: null };
        }
        if (opts.failSave && (patch.summary as RunRow["summary"])?.finishingSince === undefined && "summary" in patch && "finished_at" in patch) return { data: null, error: { message: "connection lost" } };
        const hit = eqs.every(([c, v]) => row[c] === v) && nulls.every((c) => row[c] === null || row[c] === undefined);
        if (!hit) return { data: [], error: null };
        Object.assign(row, structuredClone(patch));
        writes.push(structuredClone(patch));
        return { data: [{ id: row.id }], error: null };
      };
      b.maybeSingle = exec;
      b.single = exec;
      b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => exec().then(res, rej);
      return b;
    };
    const jobCalls: Parameters<typeof runReceiptsJob>[0][] = [];
    vi.doMock("@/lib/audit", () => ({ logAudit: async () => {} }));
    vi.doMock("@/config/receipts", async (orig) => ({ ...(await orig<object>()), receiptsEnabled: () => true }));
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from }) }));
    vi.doMock("@/lib/receipts/store", () => ({ supabaseReceiptStore: () => ({}) }));
    vi.doMock("@/lib/receipts/issue", async (orig) => ({
      ...(await orig<object>()),
      runReceiptsJob: async (a: Parameters<typeof runReceiptsJob>[0]) => (jobCalls.push(a), opts.job(a)),
    }));
    const runs = await import("@/lib/receipts/runs");
    return { runs, row, writes, jobCalls };
  }
  const run = (summary: JobSummary & { finishingSince?: string }, o: Partial<RunRow> = {}): RunRow => ({
    id: "run1", charity_id: "c1", tax_year: 2027, status: "done", plan_fingerprint: "f", receipts_planned: 6, total_cents: 300_000,
    signed_off_at: "2027-03-10T07:59:00+00:00", finished_at: "2027-03-10T08:00:00+00:00", summary, ...o,
  });
  // Lines of a list as the job hands them to checkPlan.
  const line = (n: number) => ({ key: `k${n}`, donorId: `donor-${n}`, donorIdentity: `id-${n}`, donationIds: [`g${n}`], totalCents: 50_000, status: "approved", decidedAt: "2027-03-02T08:00:00Z" }) as unknown as DecidedReceipt;
  const leftOver = [line(6), line(7), line(8)];

  it("carries on issuing the approved remainder, in issue mode, after checking it is still the list that was left", async () => {
    const before = summaryOf({ remaining: 1, remainingFingerprint: "left-list", stoppedForTime: true });
    const { runs, jobCalls, row } = await load({ run: run(before), issuedSoFar: 5, job: async () => summaryOf({ mode: "issue", planned: 1, issued: 1, pdfsMade: 1, emailed: 1 }) });
    const r = await runs.finishRun({ runId: "run1", userId: "admin1" });
    expect(jobCalls[0].mode).toBe("issue");
    expect(jobCalls[0].deadline).toBeGreaterThan(Date.now());
    expect(() => jobCalls[0].checkPlan!([])).toThrow();
    expect(r).toMatchObject({ ok: true, summary: { issued: 6, pdfsMade: 6, emailed: 6, remaining: 0 } });
    // The pass's mark is cleared when it ends.
    expect(row.summary).not.toHaveProperty("finishingSince");
    expect(row.summary).toMatchObject({ issued: 6, remaining: 0 });
  });

  it("refuses, and issues nothing more, when the list changed since the run stopped", async () => {
    const before = summaryOf({ remaining: 1, remainingFingerprint: "left-list", stoppedForTime: true });
    const { runs, row } = await load({
      run: run(before),
      issuedSoFar: 5,
      job: async (a) => {
        // The list now differs from the one saved when the run stopped.
        a.checkPlan!([]);
        return summaryOf({});
      },
    });
    const r = await runs.finishRun({ runId: "run1", userId: "admin1" });
    expect(r).toEqual({ ok: false, why: "changed" });
    expect(row.summary!.remaining).toBe(0);
    expect(row.summary!.failed[0].message).toMatch(/list changed/);
    expect(row.summary).not.toHaveProperty("finishingSince");
  });

  it("an older run with nothing left to issue only finishes PDFs and emails, as before", async () => {
    const { runs, jobCalls } = await load({ run: run(summaryOf({ emailed: 3 })), job: async () => summaryOf({ mode: "finish", issued: 0, pdfsMade: 0, emailed: 2 }) });
    await runs.finishRun({ runId: "run1", userId: "admin1" });
    expect(jobCalls[0].mode).toBe("finish");
    expect(jobCalls[0].checkPlan).toBeUndefined();
  });

  it("two Finish presses at the same moment: only one pass runs, the other does nothing and says so (review 30/11/2026)", async () => {
    const before = summaryOf({ remaining: 1, remainingFingerprint: "left-list", stoppedForTime: true });
    // Both presses read the run before either claims it.
    const { runs, jobCalls, row } = await load({ run: run(before), issuedSoFar: 5, readers: 2, job: async () => summaryOf({ mode: "issue", planned: 1, issued: 1, pdfsMade: 1, emailed: 1 }) });
    const results = await Promise.all([runs.finishRun({ runId: "run1", userId: "admin1" }), runs.finishRun({ runId: "run1", userId: "admin2" })]);
    expect(jobCalls).toHaveLength(1);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ ok: false, why: "error", message: expect.stringMatching(/already running/) });
    // The pass that ran recorded what it did; nothing was overwritten.
    expect(row.summary).toMatchObject({ issued: 6, remaining: 0 });
  });

  it("a second press while a pass is still going is refused; once it has ended, the next press carries on at once (04/12/2026)", async () => {
    const before = summaryOf({ remaining: 3, remainingFingerprint: "left-list", stoppedForTime: true });
    let release: () => void = () => {};
    let passes = 0;
    const { runs, jobCalls, row } = await load({
      run: run(before),
      issuedSoFar: 5,
      job: async () => {
        passes += 1;
        if (passes === 1) await new Promise<void>((go) => (release = go));
        // Each pass issues one and stops for time again.
        return summaryOf({ mode: "issue", planned: 3, issued: 1, pdfsMade: 1, emailed: 1, remaining: 3 - passes, remainingFingerprint: "left-list", stoppedForTime: true });
      },
    });
    const first = runs.finishRun({ runId: "run1", userId: "admin1" });
    await vi.waitFor(() => expect(jobCalls).toHaveLength(1));
    expect(row.summary?.finishingSince).toEqual(expect.any(String));
    const second = await runs.finishRun({ runId: "run1", userId: "admin1" });
    expect(second).toMatchObject({ ok: false, why: "error", message: expect.stringMatching(/already running/) });
    expect(jobCalls).toHaveLength(1);
    release();
    expect(await first).toMatchObject({ ok: true, summary: { remaining: 2 } });
    // Pressed again straight away (well inside a minute of the last pass ending): it carries on, no wait.
    const third = await runs.finishRun({ runId: "run1", userId: "admin1" });
    expect(third).toMatchObject({ ok: true });
    expect(jobCalls).toHaveLength(2);
  });

  it("a mark left by a pass that was cut off expires after a minute, and the next press carries on", async () => {
    const stale = new Date(Date.now() - 2 * 60_000).toISOString();
    const fresh = new Date(Date.now() - 5_000).toISOString();
    const before = summaryOf({ remaining: 1, remainingFingerprint: "left-list", stoppedForTime: true });
    const held = await load({ run: run({ ...before, finishingSince: fresh }, { finished_at: fresh }), issuedSoFar: 5, job: async () => summaryOf({}) });
    expect(await held.runs.finishRun({ runId: "run1", userId: "admin1" })).toMatchObject({ ok: false, message: expect.stringMatching(/already running/) });
    expect(held.jobCalls).toHaveLength(0);
    expect(held.writes).toHaveLength(0);
    const expired = await load({ run: run({ ...before, finishingSince: stale }, { finished_at: stale }), issuedSoFar: 5, job: async () => summaryOf({ issued: 1, remaining: 0 }) });
    expect(await expired.runs.finishRun({ runId: "run1", userId: "admin1" })).toMatchObject({ ok: true });
    expect(expired.jobCalls).toHaveLength(1);
  });

  it("a pass cut off after issuing some carries on with the rest, counted from what was issued, instead of sending the list back (04/12/2026)", async () => {
    const { planLineHashes, fingerprintPlan } = await import("@/lib/receipts/runs");
    // The sign-off issued 5 and left 3; a Finish pass then issued one (the receipt for line 6) and was cut off before saving.
    const before = { ...summaryOf({ remaining: 3, remainingFingerprint: fingerprintPlan(leftOver), remainingLines: planLineHashes(leftOver), stoppedForTime: true }), finishingSince: new Date(Date.now() - 2 * 60_000).toISOString() };
    let checked: unknown = "not checked";
    const { runs, row } = await load({
      run: run(before),
      issuedSoFar: 6,
      job: async (a) => {
        try {
          a.checkPlan!([line(7), line(8)]);
          checked = "passed";
        } catch (e) {
          checked = e;
        }
        return summaryOf({ mode: "issue", planned: 2, issued: 2, pdfsMade: 2, emailed: 2, remaining: 0 });
      },
    });
    const r = await runs.finishRun({ runId: "run1", userId: "admin1" });
    expect(checked).toBe("passed");
    expect(r).toMatchObject({ ok: true, summary: { issued: 8, remaining: 0 } });
    expect(row.summary).toMatchObject({ issued: 8, remaining: 0 });
  });

  it("after a pass cut off part way, a list that changed in any other way is still refused", async () => {
    const { planLineHashes, fingerprintPlan } = await import("@/lib/receipts/runs");
    const before = summaryOf({ remaining: 3, remainingFingerprint: fingerprintPlan(leftOver), remainingLines: planLineHashes(leftOver), stoppedForTime: true });
    const changed = { ...line(8), totalCents: 20_000 } as DecidedReceipt;
    for (const [issuedSoFar, now] of [
      [6, [line(7), changed]], // one issued, and another gift's amount changed
      [6, [line(8)]], // one issued, and another dropped off the list (refunded)
      [5, [line(7), line(8)]], // nothing issued, yet one is missing
      // The review's example: saved {L1, L2, L3} (here 6, 7, 8), L3 refunded, one issued by the cut-off pass. With no other
      // run able to issue for the year meanwhile (approveRun refuses "finishing"), the count is the cut-off pass's own.
      [6, [line(7)]],
    ] as const) {
      const { runs, jobCalls } = await load({ run: run(before), issuedSoFar, job: async (a) => (a.checkPlan!([...now]), summaryOf({})) });
      expect(await runs.finishRun({ runId: "run1", userId: "admin1" })).toEqual({ ok: false, why: "changed" });
      expect(jobCalls).toHaveLength(1);
    }
  });

  it("a Finish pass's mark expires just after the page's own time limit, so the two can't drift apart (04/12/2026)", async () => {
    const { REQUEST_MS, FINISH_CLAIM_MS } = await import("@/lib/receipts/runs");
    const page = readFileSync(new URL("../src/app/admin/receipts/page.tsx", import.meta.url), "utf8");
    const seconds = Number(page.match(/export const maxDuration = (\d+);/)?.[1]);
    expect(seconds * 1000).toBe(REQUEST_MS);
    expect(FINISH_CLAIM_MS).toBeGreaterThan(REQUEST_MS);
    expect(FINISH_CLAIM_MS - REQUEST_MS).toBeLessThanOrEqual(15_000);
  });

  it("says plainly when its final summary could not be saved, instead of ignoring it", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { runs } = await load({ run: run(summaryOf({ emailed: 3 })), failSave: true, job: async () => summaryOf({ mode: "finish", issued: 0, pdfsMade: 0, emailed: 2 }) });
    const r = await runs.finishRun({ runId: "run1", userId: "admin1" });
    expect(r).toMatchObject({ ok: false, why: "error", message: expect.stringMatching(/could not be saved.*press Finish once more/s) });
    expect(err).toHaveBeenCalledWith("[receipts] could not save what Finish did", "run1", "connection lost");
    err.mockRestore();
  });
});

describe("a stale email claim", () => {
  const receipt = { id: "r1", charityId: "c1", reference: "LTC-2027-0001", details: {}, pdfPath: "c1/r1.pdf" } as unknown as IssuedReceipt;

  it("is flagged as maybe sent for a person and never taken over to send again", async () => {
    const { db, ops } = makeDb((op) => {
      if (op.table === "email_retries" && op.op === "select") return { data: [] };
      // The fresh claim finds a claim already there; the stale check finds it older than 15 minutes.
      if (op.table === "s18a_receipts" && op.op === "update") return { data: [] };
      if (op.table === "s18a_receipts" && op.op === "select") return { data: [{ id: "r1" }] };
      return {};
    });
    expect(await supabaseReceiptStore(db).claimEmail(receipt)).toBe(false);
    const flag = ops.find((o) => o.table === "email_retries" && o.op === "upsert")!;
    expect(flag.patch).toMatchObject({ kind: "s18a_receipt", ref_id: "r1", status: "unknown" });
    // The only write to the receipt is the fresh claim, which needs the claim to be empty: no take-over of an old one.
    const writes = ops.filter((o) => o.table === "s18a_receipts" && o.op === "update");
    expect(writes).toHaveLength(1);
  });

  it("a receipt that simply has a fresh claim by another run is not flagged", async () => {
    const { db, ops } = makeDb((op) => (op.table === "email_retries" ? { data: [] } : { data: [] }));
    expect(await supabaseReceiptStore(db).claimEmail(receipt)).toBe(false);
    expect(ops.some((o) => o.op === "upsert")).toBe(false);
  });
});

describe("settling a receipt email marked unknown", () => {
  async function load(flagged: boolean, receiptOpen = true) {
    vi.resetModules();
    const audits: { action: string; entityId?: string | null }[] = [];
    const { db, ops } = makeDb((op) => {
      if (op.table === "email_retries" && op.op === "select") return { data: flagged ? { id: "flag1" } : null };
      if (op.table === "s18a_receipts" && op.op === "update") return { data: receiptOpen ? [{ id: "r1" }] : [] };
      return {};
    });
    vi.doMock("@/lib/audit", () => ({ logAudit: async (a: { action: string; entityId?: string | null }) => void audits.push(a) }));
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
    return { runs: await import("@/lib/receipts/runs"), ops, audits };
  }

  it("It arrived: marks the receipt emailed, closes the flag, and is audited", async () => {
    const { runs, ops, audits } = await load(true);
    expect(await runs.markReceiptEmailArrived({ receiptId: "r1", userId: "admin1" })).toEqual({ ok: true });
    expect(ops.find((o) => o.table === "s18a_receipts" && o.op === "update")!.patch).toMatchObject({ email_claimed_at: null, emailed_at: expect.any(String) });
    expect(ops.find((o) => o.table === "email_retries" && o.op === "update")!.patch).toMatchObject({ status: "sent" });
    expect(audits).toEqual([{ actorUserId: "admin1", action: "receipt.email_confirmed_arrived", entityType: "s18a_receipt", entityId: "r1", details: {} }]);
  });

  it("Send again: clears the claim and deletes the unknown row, and is audited", async () => {
    const { runs, ops, audits } = await load(true);
    expect(await runs.allowReceiptEmailAgain({ receiptId: "r1", userId: "admin1" })).toEqual({ ok: true });
    expect(ops.find((o) => o.table === "s18a_receipts" && o.op === "update")!.patch).toEqual({ email_claimed_at: null });
    expect(ops.some((o) => o.table === "email_retries" && o.op === "delete")).toBe(true);
    expect(audits.map((a) => a.action)).toEqual(["receipt.email_send_again_allowed"]);
  });

  it("does nothing for a receipt that was never flagged, or is no longer open", async () => {
    const a = await load(false);
    expect(await a.runs.markReceiptEmailArrived({ receiptId: "r1", userId: "admin1" })).toEqual({ ok: false, why: "not_flagged" });
    expect(await a.runs.allowReceiptEmailAgain({ receiptId: "r1", userId: "admin1" })).toEqual({ ok: false, why: "not_flagged" });
    expect(a.ops.some((o) => o.op !== "select")).toBe(false);
    const b = await load(true, false);
    expect(await b.runs.markReceiptEmailArrived({ receiptId: "r1", userId: "admin1" })).toEqual({ ok: false, why: "gone" });
    expect(b.audits).toEqual([]);
  });

  it("the actions are for a platform admin with the second step only", async () => {
    vi.resetModules();
    const settled = vi.fn();
    vi.doMock("@/lib/auth", () => ({ requirePlatformAdmin: async () => { throw new Error("redirect to sign in"); } }));
    vi.doMock("next/cache", () => ({ revalidatePath: () => {} }));
    vi.doMock("next/navigation", () => ({ redirect: () => {} }));
    vi.doMock("@/lib/audit", () => ({ logAudit: async () => {} }));
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
    vi.doMock("@/lib/receipts/runs", async (orig) => ({ ...(await orig<object>()), markReceiptEmailArrived: settled, allowReceiptEmailAgain: settled }));
    const actions = await import("@/app/admin/receipts/actions");
    const id = "11111111-1111-1111-1111-111111111111";
    await expect(actions.receiptEmailArrived(id, { ok: false }, new FormData())).rejects.toThrow("redirect");
    await expect(actions.receiptEmailSendAgain(id, { ok: false }, new FormData())).rejects.toThrow("redirect");
    expect(settled).not.toHaveBeenCalled();
  });
});

describe("one Chrome for a whole run", () => {
  it("launches once for many receipts and closes at the end", async () => {
    vi.resetModules();
    const launches: string[] = [];
    let closed = 0;
    const page = { route: async () => {}, setContent: async () => {}, pdf: async () => Buffer.from("%PDF"), close: async () => {} };
    vi.doMock("playwright-core", () => ({ chromium: { launch: async () => (launches.push("launch"), { newPage: async () => page, close: async () => void closed++ }) } }));
    process.env.CHROME_PATH = "/usr/bin/chromium";
    const { pdfPrinter } = await import("@/lib/receipts/pdf");
    const printer = pdfPrinter();
    for (let i = 0; i < 4; i++) await printer.toPdf("<p>x</p>");
    expect(launches).toHaveLength(1);
    await printer.close();
    expect(closed).toBe(1);
    delete process.env.CHROME_PATH;
  });
});
