/**
 * The yearly receipts job. It does not talk to the database or Chrome
 * directly: it works through a store and a renderer, so it can be tested
 * without either, and run from a script (not from a web request).
 *
 * Safe to run again: a donor never gets two issued receipts for the same
 * charity and tax year, and a receipt whose PDF failed gets its PDF made on
 * the next run.
 */
import { taxYearName, taxYearRange } from "@/lib/dates";
import type { EmailTransport } from "@/lib/email";
import { wasCutOff } from "@/lib/email/retry-plan";
import { buildReceiptEmail } from "./email";
import { buildReceiptDetails, missingForSars, type CharityRow, type DonorRow, type ReceiptDetails } from "./details";
import { planReceipts, taxYearIsClosed, type PlanCharity, type PlanDonation, type PlannedReceipt, type Skipped, type SeveralIdentities } from "./plan";
import { applyDecisions, willIssue, type DecidedReceipt, type StoredDecision } from "./review";
import { ADMIN_LEFT_OUT_WORDS, LEFT_OUT_REASONS } from "./left-out";

export type IssuedReceipt = { id: string; reference: string; charityId: string; details: ReceiptDetails; pdfPath: string | null };

export interface ReceiptStore {
  /** Paid s18A donations of the tax year; one charity's only, when given. */
  listDonations(taxYear: number, charityId?: string): Promise<PlanDonation[]>;
  listCharities(ids: string[]): Promise<(PlanCharity & CharityRow)[]>;
  /** Donations already on an issued receipt that year; with `charityId`, only that charity's (a receipt never covers another charity's gift). */
  receiptedDonationIds(taxYear: number, charityId?: string): Promise<Set<string>>;
  /** The charity's decision on each planned certificate (09/11/2026); one charity's only, when given. */
  listDecisions(taxYear: number, charityId?: string): Promise<StoredDecision[]>;
  /** The donor details typed with a donation, plus when it was paid. */
  donorDetailsFor(donationIds: string[]): Promise<{ id: string; paidAt: string; amountCents: number; recordedMethod: string | null; paymentChannel?: string | null; donor: DonorRow }[]>;
  issue(receipt: PlannedReceipt, charity: CharityRow, details: ReceiptDetails): Promise<IssuedReceipt>;
  listIssuedWithoutPdf(taxYear: number, charityId?: string): Promise<IssuedReceipt[]>;
  savePdf(receipt: IssuedReceipt, pdf: Buffer): Promise<void>;
  /** Issued receipts with a PDF that have not been emailed yet, with the donor's email address. */
  /** Issued receipts ready to email. `receiptId` narrows it to that one receipt (a try again reads one, not the year). */
  listToEmail(taxYear: number, charityId?: string, receiptId?: string): Promise<(IssuedReceipt & { email: string })[]>;
  readPdf(receipt: IssuedReceipt): Promise<Buffer>;
  /**
   * Claim a receipt before its email goes, so two runs at once never both send it. False when another run
   * got there first (it is sending it). A claim cut off mid-send expires after 15 minutes. A real send is then
   * marked with markEmailed; one that doesn't happen hands the claim back with releaseEmail.
   */
  claimEmail(receipt: IssuedReceipt): Promise<boolean>;
  markEmailed(receipt: IssuedReceipt): Promise<void>;
  releaseEmail(receipt: IssuedReceipt): Promise<void>;
}

/** Sends receipts by email. Left out of a run unless asked for. */
export type Mailer = {
  transport: EmailTransport;
  siteUrl: string;
  platformName: string;
  /** Called when a receipt's email fails, so the daily job can try it again (never throws). */
  onEmailFailed?: (receipt: IssuedReceipt, error: unknown) => Promise<void>;
};

export type Renderer = (receipt: { details: ReceiptDetails; reference: string }) => Promise<Buffer>;

/** "finish" only makes missing PDFs and sends unsent emails: it never issues a receipt nobody approved. */
export type JobMode = "dry-run" | "issue" | "finish";

export type JobSummary = {
  taxYear: number;
  mode: JobMode;
  planned: number;
  issued: number;
  pdfsMade: number;
  emailed: number;
  emailFailed: number;
  skippedByReason: Record<string, number>;
  /** Paid, s18A-requested donations that could not go on a receipt, for a person to look at. */
  needsAttention: Skipped[];
  /** Donor records given more than one receipt by one charity (different ID or tax numbers typed): check whether it is one person. */
  checkIdentities: SeveralIdentities[];
  /** Steps that failed (one receipt, one PDF, ...). The rest of the run carried on; run the job again once fixed. */
  failed: { what: string; message: string }[];
  /**
   * Approved receipts the run had not got to when it ran out of time (23/11/2026): "Finish" carries on with them. Left out
   * (older runs) means none. `remainingFingerprint` is the fingerprint of the list as it stood then (issued ones taken
   * off), so the next pass issues exactly what was approved and nothing else.
   */
  remaining?: number;
  remainingFingerprint?: string;
  /**
   * The same list, each line hashed on its own (04/12/2026): a Finish pass cut off after issuing some of the rest is
   * checked against these less what it issued, so it carries on instead of sending the list back.
   */
  remainingLines?: string[];
  /** The run stopped to stay inside the request's time limit: PDFs or emails may be left too. */
  stoppedForTime?: boolean;
};

/** A run stops starting new work this long before its deadline: one receipt (issue, PDF, email) must still fit. */
export const TIME_SPARE_MS = 15_000;

/**
 * What to say when a run stopped to stay inside its time limit with approved receipts still to issue (23/11/2026). Empty
 * when nothing is left. Finish carries on with exactly the list the charity approved.
 */
export function remainingText(s: Pick<JobSummary, "remaining">): string {
  const n = s.remaining ?? 0;
  if (n <= 0) return "";
  return `${n} approved ${n === 1 ? "receipt is" : "receipts are"} still to issue: the run stopped to stay inside its time limit. Nothing was lost and nothing is issued twice. Press Finish again to carry on; repeat until none are left.`;
}

/**
 * Gifts the run left out for a person to look at, and donor records given more than one receipt (different ID or
 * tax numbers typed). Without this line they were counted in the run's record but never shown, so a donor could be
 * left without a receipt with nobody knowing (review 21/11/2026).
 */
export function leftOutText(s: Pick<JobSummary, "skippedByReason" | "checkIdentities">): string {
  const by = s.skippedByReason ?? {};
  const gifts = (n: number) => `${n} ${n === 1 ? "gift" : "gifts"}`;
  // The same reasons, in the same order, as the charity's receipts page (left-out.ts).
  const parts = LEFT_OUT_REASONS.filter((r) => by[r]).map((r) => `${gifts(by[r])} ${ADMIN_LEFT_OUT_WORDS[r]}`);
  const several = s.checkIdentities?.length ?? 0;
  const out: string[] = [];
  if (parts.length) out.push(`Left out for you to look at: ${parts.join("; ")}.`);
  if (several) out.push(`${several} ${several === 1 ? "donor record was" : "donor records were"} given more than one receipt because different ID or tax numbers were typed: check whether it is one person, and if so withdraw them and issue one.`);
  return out.join(" ");
}

export async function runReceiptsJob(args: {
  store: ReceiptStore;
  render: Renderer;
  taxYear: number;
  /** Today as yyyy-mm-dd in Johannesburg time. */
  today: string;
  now: Date;
  mode: JobMode;
  /** If given, each receipt is emailed to the donor once its PDF exists. */
  mailer?: Mailer;
  /** One charity's receipts only (the run it approved). Left out, every charity's. */
  charityId?: string;
  /**
   * Called with every planned certificate and the charity's decision on each, before anything is written.
   * Throwing stops the run with nothing issued (the approved list no longer matches what would be issued).
   */
  checkPlan?: (receipts: DecidedReceipt[]) => void;
  /** When the request must be done by (ms since 1970). The run stops cleanly TIME_SPARE_MS before it. Left out: no limit. */
  deadline?: number;
  clock?: () => number;
  /** The fingerprint of a list (runs.ts), saved with the run when it stops for time, so a later pass can check the rest. */
  fingerprint?: (receipts: DecidedReceipt[]) => string;
  /** Each line of that list hashed on its own (runs.ts), saved alongside the fingerprint. */
  lines?: (receipts: DecidedReceipt[]) => string[];
}): Promise<JobSummary> {
  const { store, taxYear, charityId } = args;
  const { start, end } = taxYearRange(taxYear);
  if (!taxYearIsClosed(end, args.today)) {
    throw new Error(`The ${taxYearName(taxYear)} tax year ends on ${end.split("-").reverse().join("/")}. Receipts are issued after it closes.`);
  }

  const donations = await store.listDonations(taxYear, charityId);
  const charities = await store.listCharities([...new Set(donations.map((d) => d.charityId))]);
  const already = await store.receiptedDonationIds(taxYear);
  const planned = planReceipts({ taxYear, donations, charities, alreadyReceipted: already });
  const { severalIdentities } = planned;
  const skipped = [...planned.skipped];
  // Issuing needs the charity's yes for each certificate (09/11/2026): a declined one, or one still to check
  // (or changed since it was approved), is left out. A dry run lists everything on the plan.
  const decided = args.mode === "issue" ? applyDecisions(planned.receipts, await store.listDecisions(taxYear, charityId)) : [];
  if (args.mode === "issue") {
    for (const r of decided.filter((x) => !willIssue(x))) {
      for (const id of r.donationIds) skipped.push({ donationId: id, reason: r.status === "declined" ? "declined" : "not_approved" });
    }
  }
  const receipts: PlannedReceipt[] = args.mode === "issue" ? decided.filter(willIssue) : planned.receipts;

  const summary: JobSummary = {
    taxYear,
    mode: args.mode,
    planned: receipts.length,
    issued: 0,
    pdfsMade: 0,
    emailed: 0,
    emailFailed: 0,
    skippedByReason: {},
    needsAttention: skipped.filter((s) => s.reason === "charity_cannot_issue" || s.reason === "mandate_after_payment" || s.reason === "paid_outside_approval" || s.reason === "late_after_receipt" || s.reason === "details_missing" || s.reason === "on_hold"),
    checkIdentities: severalIdentities,
    failed: [],
  };
  const fail = (what: string, e: unknown) => {
    const entry = { what, message: e instanceof Error ? e.message : String(e) };
    summary.failed.push(entry);
    return entry;
  };
  // A receipt that was issued but whose PDF failed, by receipt id: if the same run makes that PDF afterwards (the retry
  // below, on a fresh browser), the failure is taken off the record, or the run would read "not finished" for ever
  // (24/11/2026: both test receipts were made and emailed, yet Admin said "Not everything is done yet").
  const pdfFailures = new Map<string, { what: string; message: string }>();
  for (const s of skipped) summary.skippedByReason[s.reason] = (summary.skippedByReason[s.reason] ?? 0) + 1;
  if (args.mode === "dry-run") return summary;
  if (args.mode === "issue") args.checkPlan?.(decided);

  const clock = args.clock ?? Date.now;
  const outOfTime = () => args.deadline !== undefined && clock() > args.deadline - TIME_SPARE_MS;
  const stopForTime = () => {
    summary.stoppedForTime = true;
  };
  const issuedKeys = new Set<string>();
  const emailTried = new Set<string>();

  // One receipt's email, claimed first so two runs never both send it. One failed email never stops the others; it is
  // tried again on the next run.
  const emailReceipt = async (r: IssuedReceipt & { email: string }) => {
    if (!args.mailer) return;
    emailTried.add(r.id);
    // The claim is inside the try (review 23/11/2026): one receipt whose claim fails never stops the others' emails.
    let claimed = false;
    try {
      claimed = await store.claimEmail(r);
      if (!claimed) return;
      const pdf = await store.readPdf(r);
      const mail = buildReceiptEmail({ details: r.details, reference: r.reference, siteUrl: args.mailer.siteUrl, platformName: args.mailer.platformName });
      const sent = await args.mailer.transport.send({
        to: r.email,
        ...mail,
        attachments: [{ filename: `${r.reference}.pdf`, content: pdf, contentType: "application/pdf" }],
      });
      // Only a real send marks the receipt emailed: the console transport (local runs) and skipped
      // addresses leave it for a later run with a real transport.
      if (sent === "sent") {
        // If this write fails the receipt is released and sent again next run: a second copy beats none.
        await store.markEmailed(r);
        summary.emailed += 1;
      } else await store.releaseEmail(r);
    } catch (e) {
      // A send cut off at the time limit, or a dropped connection, may have gone (13/11/2026): the claim stays, so
      // nothing sends it again by itself, and onEmailFailed flags it for a person. Only a refusal from the email
      // service (sure not to have gone) frees it for the next run or the daily retry.
      // A claim that failed holds nothing to free, and nothing was sent: it is tried again on the next run.
      if (claimed && !wasCutOff(e)) await store.releaseEmail(r).catch(() => undefined);
      summary.emailFailed += 1;
      if (claimed) await args.mailer.onEmailFailed?.(r, e).catch(() => undefined);
      console.error(`[receipts] could not email ${r.reference}: ${e instanceof Error ? e.message : e}`);
    }
  };

  const charityById = new Map(charities.map((c) => [c.id, c]));
  const toIssue = args.mode === "issue" ? receipts : [];
  // One bad receipt never stops the others: its failure is recorded and the run carries on.
  for (const [index, r] of toIssue.entries()) {
    // Out of time: the rest stay approved and unissued, and "Finish" carries on with them (the list is checked again then).
    if (outOfTime()) {
      stopForTime();
      summary.remaining = toIssue.length - index;
      const left = decided.filter((d) => !issuedKeys.has(d.key));
      if (args.fingerprint) summary.remainingFingerprint = args.fingerprint(left);
      if (args.lines) summary.remainingLines = args.lines(left);
      break;
    }
    const what = `receipt for donor ${r.donorId} (donations ${r.donationIds.join(", ")})`;
    let issuedId: string | null = null;
    try {
      const charity = charityById.get(r.charityId)!;
      const rows = await store.donorDetailsFor(r.donationIds);
      if (rows.length === 0) throw new Error("No donor details found for a planned receipt");
      // Donor details come from the most recent donation in the year.
      const latest = [...rows].sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime())[0];
      const details = buildReceiptDetails({
        charity,
        donor: latest.donor,
        donations: rows,
        taxYear,
        periodStart: start,
        periodEnd: end,
        issuedAt: args.now,
      });
      const missing = missingForSars(details);
      if (missing.length) throw new Error(`Not issued: the receipt is missing ${missing.join(" and ")}`);
      const issued = await store.issue(r, charity, details);
      issuedId = issued.id;
      summary.issued += 1;
      issuedKeys.add((r as DecidedReceipt).key);
      await store.savePdf(issued, await args.render({ details: issued.details, reference: issued.reference }));
      summary.pdfsMade += 1;
      // Emailed right away, so a run cut off later still leaves every receipt it got to emailed.
      if (args.mailer) {
        const ready = await store.listToEmail(taxYear, charityId, issued.id);
        for (const one of ready.filter((x) => x.id === issued.id)) await emailReceipt(one);
      }
    } catch (e) {
      const entry = fail(what, e);
      if (issuedId) pdfFailures.set(issuedId, entry);
    }
  }

  // Receipts issued earlier whose PDF failed or was never made.
  for (const missing of summary.stoppedForTime ? [] : await store.listIssuedWithoutPdf(taxYear, charityId)) {
    if (outOfTime()) {
      stopForTime();
      break;
    }
    try {
      await store.savePdf(missing, await args.render({ details: missing.details, reference: missing.reference }));
      summary.pdfsMade += 1;
      const earlier = pdfFailures.get(missing.id);
      if (earlier) summary.failed = summary.failed.filter((f) => f !== earlier);
    } catch (e) {
      fail(`PDF for ${missing.reference}`, e);
    }
  }

  // Email every receipt that has a PDF and has not been emailed. One failed
  // email never stops the others; it is tried again on the next run.
  if (args.mailer && !summary.stoppedForTime) {
    for (const r of await store.listToEmail(taxYear, charityId)) {
      if (emailTried.has(r.id)) continue;
      if (outOfTime()) {
        stopForTime();
        break;
      }
      await emailReceipt(r);
    }
  }
  return summary;
}

/**
 * Receipts as they would be issued, without writing anything: for checking
 * the layout and the totals. Works for any tax year, open or closed.
 */
export async function previewReceipts(args: { store: ReceiptStore; taxYear: number; now: Date; charityId?: string }) {
  const { store, taxYear } = args;
  const { start, end } = taxYearRange(taxYear);
  const donations = await store.listDonations(taxYear, args.charityId);
  const charities = await store.listCharities([...new Set(donations.map((d) => d.charityId))]);
  const { receipts } = planReceipts({ taxYear, donations, charities, alreadyReceipted: await store.receiptedDonationIds(taxYear) });
  const charityById = new Map(charities.map((c) => [c.id, c]));
  const out: { reference: string; details: ReceiptDetails }[] = [];
  for (const [i, r] of receipts.entries()) {
    const charity = charityById.get(r.charityId)!;
    const rows = await store.donorDetailsFor(r.donationIds);
    const latest = [...rows].sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime())[0];
    out.push({
      reference: `PREVIEW-${charity.quickgive_code}-${taxYear}-${String(i + 1).padStart(4, "0")}`,
      details: buildReceiptDetails({ charity, donor: latest.donor, donations: rows, taxYear, periodStart: start, periodEnd: end, issuedAt: args.now }),
    });
  }
  return out;
}
