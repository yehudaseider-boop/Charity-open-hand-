import "server-only";
import { createHash } from "node:crypto";
import { platformConfig } from "@/config/platform";
import { receiptsEnabled } from "@/config/receipts";
import { logAudit } from "@/lib/audit";
import { formatDate, taxYearFor, taxYearRange } from "@/lib/dates";
import { getEmailTransport } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildReceiptHtml } from "./html";
import { adminCharityMissingWords, missingForCharity, receiptDonorName } from "./details";
import { runReceiptsJob, type IssuedReceipt, type JobSummary } from "./issue";
import { markRetryUnknown, recordFailedEmail } from "@/lib/email/retry";
import { wasCutOff } from "@/lib/email/retry-plan";
import { groupLeftOut, type LeftOutReason } from "./left-out";
import { giftSources, planReceipts, receiptableCents, type GiftSources, type PlanCharity, type PlanDonation, type PlannedReceipt, type Skipped } from "./plan";
import { applyDecisions, certificateFingerprint, countStatuses, type CertificateStatus, type DecidedReceipt } from "./review";
import { completionWindow, inCompletionWindow } from "@/lib/donations/s18a-details";
import type { CharityRow } from "./details";
import { supabaseReceiptStore } from "./store";
import { proofsForGifts } from "@/lib/charity/gift-proof-store";

/**
 * The yearly receipt run with two approvals (21/10/2026, Yehuda): the charity checks its list and
 * approves it, then Givezy signs off and the receipts are issued and emailed. Every function here is
 * called after the caller checked who the person is (loadCharityForManager or requirePlatformAdmin).
 */

export type RunStatus = "charity_approved" | "issuing" | "done" | "cancelled";
export type ReceiptRun = {
  id: string;
  charity_id: string;
  tax_year: number;
  status: RunStatus;
  plan_fingerprint: string;
  receipts_planned: number;
  total_cents: number;
  charity_approved_at: string;
  signed_off_at: string | null;
  finished_at: string | null;
  summary: JobSummary | null;
  cancelled_at: string | null;
  cancelled_reason: string | null;
};
const RUN_COLUMNS = "id, charity_id, tax_year, status, plan_fingerprint, receipts_planned, total_cents, charity_approved_at, signed_off_at, finished_at, summary, cancelled_at, cancelled_reason";

/**
 * One line of the list a charity approves: who gets a receipt, for how many gifts, for how much, and where the
 * charity's check of that certificate stands (09/11/2026). `key` opens its preview; it never carries the donor
 * record id or the identity fingerprint.
 */
export type PlanLine = { key: string; donorName: string; gifts: number; totalCents: number; status: CertificateStatus; changedSince: boolean };
/**
 * A gift that asked for an s18A receipt but whose donor chose "Add my details after paying" and hasn't yet:
 * not on the list until they do (decided 04/11/2026). Shown to the charity and to Givezy, never receipted as is.
 */
export type DetailsMissingLine = {
  donorName: string;
  paidAt: string;
  amountCents: number;
  missing: string[];
  /** Inside the window for adding details on Givezy (this tax year, or the one just closed until 31 May). */
  canAddOnGivezy: boolean;
};
/**
 * Paid s18A gifts left off this year's list for now for another reason than missing details (21/11/2026): on hold,
 * paid after the donor's receipt was issued, or paid before the mandate was signed. Grouped by reason, with each
 * gift's donor name (as the receipt prints it), date and amount: never an email, phone number or address.
 */
export type LeftOutGroupLines = { reason: LeftOutReason; amountCents: number; lines: { donorName: string; paidAt: string; amountCents: number }[] };
/**
 * `totalCents` and `toIssue` count what would be issued: every certificate except the declined ones (those still
 * to check are approved by "Approve all"). `fingerprint` covers every certificate and its decision.
 */
export type Plan = {
  taxYear: number;
  lines: PlanLine[];
  totalCents: number;
  toIssue: number;
  counts: Record<CertificateStatus, number>;
  fingerprint: string;
  detailsMissing: DetailsMissingLine[];
  leftOut: LeftOutGroupLines[];
  /**
   * What SARS needs on every receipt that the charity's own record lacks (its address, its SARS reference number).
   * While anything is listed, the list can't be approved or signed off: every receipt on it would be refused.
   */
  charityMissing: string[];
  /** Gifts paid online and gifts the charity recorded by hand, apart, with who recorded them (02/12/2026). */
  sources: PlanSources;
};

export type PlanSources = Omit<GiftSources, "byHand"> & {
  byHand: Omit<GiftSources["byHand"], "recorders" | "gifts"> & {
    recorders: (GiftSources["byHand"]["recorders"][number] & { name: string })[];
    /** Each hand-recorded gift with its donor's name, date, who recorded it and its proof documents (02/12/2026). */
    gifts: (GiftSources["byHand"]["gifts"][number] & { donorName: string; paidAt: string; recorderName: string; proofs: GiftProofLine[] })[];
  };
};
/** A proof document as Givezy sees it before signing off: open it, or mark it not accepted. */
export type GiftProofLine = { id: string; fileName: string; status: "submitted" | "not_accepted"; note: string | null };

/**
 * A fingerprint of exactly what would be issued: each receipt's donor, identity, donations and amount, and
 * (since 09/11/2026) the charity's decision on it and when it was made. Pure. The same receipts in any order
 * give the same fingerprint; any change, including a certificate approved, declined, corrected or reopened
 * after the list was approved, gives a different one, so the run goes back to the charity.
 */
export function fingerprintPlan(receipts: PlanLineInput[]): string {
  return createHash("sha256").update(planLines(receipts).join("\n")).digest("hex");
}

type PlanLineInput = Pick<PlannedReceipt, "donorId" | "donorIdentity" | "donationIds" | "totalCents"> & { status?: string; decidedAt?: string | null };
const planLines = (receipts: PlanLineInput[]) =>
  receipts.map((r) => `${r.donorId}|${r.donorIdentity}|${[...r.donationIds].sort().join(",")}|${r.totalCents}${r.status ? `|${r.status}|${r.decidedAt ?? ""}` : ""}`).sort();

/**
 * Each line of a list hashed on its own (the lines fingerprintPlan hashes together), kept with a run that stopped for
 * time (04/12/2026). A Finish pass cut off after issuing some of the rest leaves the list shorter than the saved
 * fingerprint: the next Finish checks that what is left is the saved lines less exactly as many as were issued since,
 * so it carries on rather than sending the list back. Hashes only: no donor id, identity or amount is kept.
 */
export function planLineHashes(receipts: PlanLineInput[]): string[] {
  return planLines(receipts).map((l) => createHash("sha256").update(l).digest("hex").slice(0, 32)).sort();
}

/** The tax years a charity can approve receipts for now: the last two that have closed. */
export function closedTaxYears(now: Date): number[] {
  const current = taxYearFor(now);
  return [current - 1, current - 2];
}

const store = () => supabaseReceiptStore(createAdminClient());

/**
 * What would be issued for one charity and tax year, if it were approved now: the same planning as the
 * issuing job, with each donor's name from their latest gift (as the receipt prints it). A few queries
 * in all, however many donors, because the charity opens this page often.
 */
export async function loadPlan(charityId: string, taxYear: number, now: Date = new Date()): Promise<Plan> {
  const { receipts, skipped, donations, charities } = await decidedPlan(charityId, taxYear);
  const held = skipped.filter((k) => k.reason === "details_missing").map((k) => k.donationId);
  const window = completionWindow(now);
  const left = groupLeftOut(skipped, donations);
  const names = await namesFor([...receipts.flatMap((r) => r.donationIds), ...held, ...left.flatMap((g) => g.donationIds)], donations);
  const byId = new Map(donations.map((d) => [d.id, d]));
  const charity = charities.find((c) => c.id === charityId);
  const leftOut: LeftOutGroupLines[] = left.map((g) => ({
    reason: g.reason,
    amountCents: g.amountCents,
    lines: g.donationIds
      .map((id) => ({ donorName: names.get(id)?.name || "Name missing", paidAt: names.get(id)?.paidAt ?? "", amountCents: receiptableCents(byId.get(id) ?? { amountCents: 0 }) }))
      .sort((a, b) => a.donorName.localeCompare(b.donorName, "en-ZA") || a.paidAt.localeCompare(b.paidAt)),
  }));
  const detailsMissing = held
    .map((id) => ({
      donorName: names.get(id)?.name || "Name missing",
      paidAt: names.get(id)?.paidAt ?? "",
      amountCents: receiptableCents(byId.get(id) ?? { amountCents: 0 }),
      missing: byId.get(id)?.detailsMissing ?? [],
      canAddOnGivezy: inCompletionWindow(byId.get(id)?.taxYear ?? taxYear, window),
    }))
    .sort((a, b) => a.donorName.localeCompare(b.donorName, "en-ZA") || a.paidAt.localeCompare(b.paidAt));
  const lines: PlanLine[] = receipts
    .map((r) => {
      const latest = r.donationIds.map((id) => names.get(id)).filter((n) => n !== undefined).sort((a, b) => b.paidAt.localeCompare(a.paidAt))[0];
      return { key: r.key, donorName: latest?.name || "Name missing", gifts: r.donationIds.length, totalCents: r.totalCents, status: r.status, changedSince: r.changedSince };
    })
    .sort((a, b) => a.donorName.localeCompare(b.donorName, "en-ZA"));
  const issuing = lines.filter((l) => l.status !== "declined");
  return {
    taxYear,
    lines,
    totalCents: issuing.reduce((t, l) => t + l.totalCents, 0),
    toIssue: issuing.length,
    counts: countStatuses(lines),
    fingerprint: fingerprintPlan(receipts),
    detailsMissing,
    leftOut,
    // Only when there is something to receipt: a charity with no s18A gifts that year is never asked for anything.
    charityMissing: receipts.length && charity ? missingForCharity(charity) : [],
    sources: await withRecorderNames(giftSources(receipts, donations), names),
  };
}

/**
 * Who recorded each hand-recorded gift, by name, and each gift's proof (Admin reads it before signing off). One read
 * each, only when there are any.
 */
async function withRecorderNames(s: GiftSources, donors: Map<string, { paidAt: string; name: string }>): Promise<PlanSources> {
  const ids = s.byHand.recorders.map((r) => r.userId).filter((id): id is string => id !== null);
  const names = new Map<string, string>();
  if (ids.length) {
    const { data, error } = await createAdminClient().from("profiles").select("id, full_name, email").in("id", ids);
    if (error) throw error;
    for (const p of data ?? []) names.set(p.id as string, String((p.full_name as string | null)?.trim() || p.email || ""));
  }
  const gone = "an account no longer on Givezy";
  const nameOf = (userId: string | null) => (userId && names.get(userId)) || gone;
  const proofs = s.byHand.gifts.length ? await proofsForGifts(s.byHand.gifts.map((g) => g.id)) : new Map<string, GiftProofLine[]>();
  return {
    ...s,
    byHand: {
      ...s.byHand,
      recorders: s.byHand.recorders.map((r) => ({ ...r, name: nameOf(r.userId) })),
      gifts: s.byHand.gifts.map((g) => ({
        ...g,
        donorName: donors.get(g.id)?.name || "Name missing",
        paidAt: donors.get(g.id)?.paidAt ?? "",
        recorderName: nameOf(g.recordedBy),
        proofs: proofs.get(g.id) ?? [],
      })),
    },
  };
}

/**
 * The planned certificates of one charity's tax year with the charity's decision on each: the same planning and
 * the same decisions the issuing job uses, so the fingerprint shown is the one a sign-off checks.
 */
export async function decidedPlan(charityId: string, taxYear: number): Promise<{ receipts: DecidedReceipt[]; skipped: Skipped[]; donations: PlanDonation[]; charities: (PlanCharity & CharityRow)[] }> {
  const s = store();
  // The three reads don't depend on each other: side by side (24/11/2026), then the charities of the gifts found.
  const [donations, receipted, decisions] = await Promise.all([s.listDonations(taxYear, charityId), s.receiptedDonationIds(taxYear, charityId), s.listDecisions(taxYear, charityId)]);
  const charities = await s.listCharities([...new Set(donations.map((d) => d.charityId))]);
  const { receipts, skipped } = planReceipts({ taxYear, donations, charities, alreadyReceipted: receipted });
  return { receipts: applyDecisions(receipts, decisions), skipped, donations, charities };
}

/**
 * The donor name typed with each donation, and when it was paid: from the gifts already read when they carry the name
 * (11/12/2026: a large charity's page made about 60 reads in a row for names it already had), the rest read here.
 */
async function namesFor(ids: string[], donations: PlanDonation[]): Promise<Map<string, { paidAt: string; name: string }>> {
  const known = new Map<string, { paidAt: string; name: string }>();
  for (const d of donations) if (d.donorName !== undefined) known.set(d.id, { paidAt: String(d.paidAt ?? ""), name: d.donorName });
  const rest = ids.filter((id) => !known.has(id));
  if (rest.length) for (const [id, n] of await namesByDonation(rest)) known.set(id, n);
  return known;
}

/** The donor name typed with each donation, and when it was paid. */
async function namesByDonation(ids: string[]): Promise<Map<string, { paidAt: string; name: string }>> {
  const out = new Map<string, { paidAt: string; name: string }>();
  const db = createAdminClient();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db
      .from("donations")
      .select("id, paid_at, donation_checkout_details(donor_type, first_name, last_name, organisation_name)")
      .in("id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const d of data ?? []) {
      const det = (Array.isArray(d.donation_checkout_details) ? d.donation_checkout_details[0] : d.donation_checkout_details) as Parameters<typeof receiptDonorName>[0] | null;
      out.set(d.id as string, { paidAt: String(d.paid_at ?? ""), name: det ? receiptDonorName(det) : "" });
    }
  }
  return out;
}

/** A charity's runs, newest first. */
export async function listRuns(charityId: string): Promise<ReceiptRun[]> {
  const { data, error } = await createAdminClient().from("receipt_runs").select(RUN_COLUMNS).eq("charity_id", charityId).order("created_at", { ascending: false }).limit(20);
  if (error) throw error;
  return (data ?? []) as ReceiptRun[];
}

/** One run, with the charity's name. */
export async function getRun(runId: string): Promise<(ReceiptRun & { charity_name: string }) | null> {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return null;
  const { data, error } = await createAdminClient().from("receipt_runs").select(`${RUN_COLUMNS}, charities(name_en)`).eq("id", runId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const c = (Array.isArray(data.charities) ? data.charities[0] : data.charities) as { name_en: string } | null;
  return { ...(data as unknown as ReceiptRun), charity_name: c?.name_en ?? "A charity" };
}

/** Runs the charity approved that wait for Givezy's sign-off, oldest first, with the charity's name. */
export async function listWaitingRuns(now = new Date()): Promise<(ReceiptRun & { charity_name: string; stuck: boolean })[]> {
  const { data, error } = await createAdminClient()
    .from("receipt_runs")
    .select(`${RUN_COLUMNS}, charities(name_en)`)
    .in("status", ["charity_approved", "issuing"])
    .order("charity_approved_at");
  if (error) throw error;
  return (data ?? []).map((r) => {
    const c = (Array.isArray(r.charities) ? r.charities[0] : r.charities) as { name_en: string } | null;
    const run = r as unknown as ReceiptRun & { signed_off_at: string | null };
    // A sign-off running longer than STUCK_MINUTES most likely stopped part way (see markRunStopped).
    const stuck = run.status === "issuing" && Boolean(run.signed_off_at) && now.getTime() - Date.parse(run.signed_off_at!) > STUCK_MINUTES * 60_000;
    return { ...run, charity_name: c?.name_en ?? "A charity", stuck };
  });
}

/** Runs that finished with something left to do (a PDF or an email that failed). */
export async function listUnfinishedRuns(): Promise<(ReceiptRun & { charity_name: string })[]> {
  const { data, error } = await createAdminClient()
    .from("receipt_runs")
    .select(`${RUN_COLUMNS}, charities(name_en)`)
    .eq("status", "done")
    .order("finished_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  const runs = (data ?? []).map((r) => {
    const c = (Array.isArray(r.charities) ? r.charities[0] : r.charities) as { name_en: string } | null;
    return { ...(r as unknown as ReceiptRun), charity_name: c?.name_en ?? "A charity" };
  });
  // What Finish would actually do now, from the receipts themselves (not the count saved with the run, which
  // goes stale when a receipt is withdrawn or emailed some other way). Each charity and year is read once.
  const s = store();
  const seen = new Set<string>();
  const out: typeof runs = [];
  for (const r of runs) {
    const key = `${r.charity_id}|${r.tax_year}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const [noPdf, toEmail] = await Promise.all([s.listIssuedWithoutPdf(r.tax_year, r.charity_id), s.listToEmail(r.tax_year, r.charity_id)]);
    // Approved receipts a sign-off ran out of time for are still to issue: Finish carries on with them.
    if (noPdf.length || toEmail.length || (r.summary?.remaining ?? 0) > 0) out.push(r);
  }
  return out;
}

/** Whether a finished run still has PDFs or emails to do (a receipt not yet emailed counts). Pure. */
export function runNeedsFinishing(summary: JobSummary | null): boolean {
  if (!summary) return false;
  return (summary.remaining ?? 0) > 0 || summary.failed.length > 0 || summary.emailFailed > 0 || summary.pdfsMade < summary.issued || summary.emailed < summary.issued;
}

export type ApproveResult = { ok: true; run: ReceiptRun; approvedNow: string[] } | { ok: false; why: "nothing" | "changed" | "open" | "finishing" } | { ok: false; why: "charity_details"; missing: string[] };

/**
 * "Approve all": the charity approves every certificate still to check and sends the list to Givezy. Refused
 * when the list (or a decision on it) changed since it was shown. Declined certificates stay out. The ids of the
 * approvals made here are returned, so Undo takes back exactly this action.
 */
export async function approveRun(args: { charityId: string; taxYear: number; fingerprint: string; userId: string }): Promise<ApproveResult> {
  const db = createAdminClient();
  const before = await decidedPlan(args.charityId, args.taxYear);
  if (fingerprintPlan(before.receipts) !== args.fingerprint) return { ok: false, why: "changed" };
  if (!before.receipts.some((r) => r.status !== "declined")) return { ok: false, why: "nothing" };
  // Every receipt would be refused at sign-off without the charity's address or SARS reference number: say so now.
  const charity = before.charities.find((c) => c.id === args.charityId);
  const missing = charity ? missingForCharity(charity) : [];
  if (missing.length) return { ok: false, why: "charity_details", missing };
  const open = await openRun(args.charityId, args.taxYear);
  if (open) return { ok: false, why: "open" };
  // A signed-off run that stopped for time still has approved receipts to issue: no second run for the year until
  // Finish has issued them, so the receipts counted since its sign-off are all its own (code review, 04/12/2026).
  if (await runStillIssuing(args.charityId, args.taxYear)) return { ok: false, why: "finishing" };
  const toCheck = before.receipts.filter((r) => r.status === "to_check");
  let approvedNow: string[] = [];
  if (toCheck.length) {
    // An approval changed since was replaced (its certificate changed); a new one is written for what is shown now.
    const { data, error } = await db
      .from("receipt_plan_decisions")
      .upsert(
        toCheck.map((r) => ({
          charity_id: args.charityId, tax_year: args.taxYear, donor_id: r.donorId, donor_identity: r.donorIdentity, decision: "approved",
          certificate_fingerprint: certificateFingerprint(r), decided_by: args.userId, decided_at: new Date().toISOString(), decline_emailed_at: null,
        })),
        { onConflict: "charity_id,tax_year,donor_id,donor_identity" },
      )
      .select("id");
    if (error) throw error;
    approvedNow = (data ?? []).map((d) => d.id as string);
  }
  const after = await decidedPlan(args.charityId, args.taxYear);
  const issuing = after.receipts.filter((r) => r.status === "approved" || r.status === "edited");
  // Something else changed in between (a gift paid, refunded, or a decision by someone else): nothing is sent.
  if (after.receipts.some((r) => r.status === "to_check") || !issuing.length) {
    await removeDecisions(args.charityId, approvedNow);
    return { ok: false, why: "changed" };
  }
  const { data, error } = await db
    .from("receipt_runs")
    .insert({
      charity_id: args.charityId,
      tax_year: args.taxYear,
      plan_fingerprint: fingerprintPlan(after.receipts),
      receipts_planned: issuing.length,
      total_cents: issuing.reduce((t, r) => t + r.totalCents, 0),
      charity_approved_by: args.userId,
    })
    .select(RUN_COLUMNS)
    .single();
  if (error) {
    await removeDecisions(args.charityId, approvedNow);
    // Another person at the charity approved it a moment ago (one open run per year).
    if (/duplicate key|receipt_runs_one_open/.test(error.message)) return { ok: false, why: "open" };
    throw error;
  }
  await logAudit({
    actorUserId: args.userId, action: "receipts.run_approved", entityType: "charity", entityId: args.charityId,
    details: { runId: data.id, taxYear: args.taxYear, receipts: issuing.length, approvedNow: approvedNow.length, declined: after.receipts.filter((r) => r.status === "declined").length },
  });
  return { ok: true, run: data as ReceiptRun, approvedNow };
}

/** Remove approvals made by one action (Approve all), when it didn't go through or was taken back. */
export async function removeDecisions(charityId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const { error } = await createAdminClient().from("receipt_plan_decisions").delete().eq("charity_id", charityId).eq("decision", "approved").in("id", ids);
  if (error) throw error;
}

/** The run of this charity's tax year waiting for Givezy or being issued, if any. */
export async function openRun(charityId: string, taxYear: number): Promise<ReceiptRun | null> {
  const { data, error } = await createAdminClient()
    .from("receipt_runs")
    .select(RUN_COLUMNS)
    .eq("charity_id", charityId)
    .eq("tax_year", taxYear)
    .in("status", ["charity_approved", "issuing"])
    .maybeSingle();
  if (error) throw error;
  return (data as ReceiptRun | null) ?? null;
}

/** A finished run that stopped for time with approved receipts still to issue: Finish carries on issuing it. */
const stillToIssue = (r: { remaining?: unknown }) => Number(r.remaining ?? 0) > 0;

/** Whether a signed-off run of this charity and year stopped with approved receipts still to issue (Finish carries on). */
export async function runStillIssuing(charityId: string, taxYear: number): Promise<boolean> {
  const { data, error } = await createAdminClient().from("receipt_runs").select("remaining:summary->remaining").eq("charity_id", charityId).eq("tax_year", taxYear).eq("status", "done");
  if (error) throw error;
  return (data ?? []).some((r) => stillToIssue(r as { remaining?: unknown }));
}

/**
 * Whether any of this charity's runs, of any tax year, is issuing receipts or will issue more (06/12/2026): one being
 * issued now ("issuing"), or one that stopped for time with receipts still to issue (runStillIssuing). Correcting the
 * charity's receipt details waits for both, so one run never prints two versions. Throws when it can't be read.
 */
export async function charityRunUnderway(charityId: string): Promise<"issuing" | "remaining" | null> {
  const { data, error } = await createAdminClient().from("receipt_runs").select("status, remaining:summary->remaining").eq("charity_id", charityId).in("status", ["issuing", "done"]);
  if (error) throw error;
  const rows = (data ?? []) as { status: string; remaining?: unknown }[];
  if (rows.some((r) => r.status === "issuing")) return "issuing";
  if (rows.some((r) => r.status === "done" && stillToIssue(r))) return "remaining";
  return null;
}

/** Take back an approval, or send a run back to the charity. Only while it still waits for sign-off. */
export async function cancelRun(args: { runId: string; charityId?: string; userId: string; reason: string }): Promise<boolean> {
  let q = createAdminClient()
    .from("receipt_runs")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancelled_reason: args.reason })
    .eq("id", args.runId)
    .eq("status", "charity_approved");
  if (args.charityId) q = q.eq("charity_id", args.charityId);
  const { data, error } = await q.select("id, charity_id");
  if (error) throw error;
  if (!data?.length) return false;
  await logAudit({ actorUserId: args.userId, action: "receipts.run_cancelled", entityType: "charity", entityId: data[0].charity_id as string, details: { runId: args.runId, reason: args.reason } });
  return true;
}

/**
 * Givezy didn't accept a proof document (decision 10, Yehuda 07/12/2026): besides the list it was marked on (sent back
 * first, by cancelRun), every other list of the same charity waiting for Givezy's sign-off in a tax year of the gifts it
 * covers goes back too, in one update, with the same reason. A list being issued, or already issued, is never touched:
 * only "charity_approved" changes. One audit entry names them all. Returns the ids sent back (none is fine).
 */
export async function sendBackListsForProof(args: { charityId: string; taxYears: number[]; exceptRunId: string; proofId: string; userId: string; reason: string }): Promise<string[]> {
  if (!args.taxYears.length) return [];
  const { data, error } = await createAdminClient()
    .from("receipt_runs")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancelled_reason: args.reason })
    .eq("charity_id", args.charityId)
    .in("tax_year", args.taxYears)
    .eq("status", "charity_approved")
    .neq("id", args.exceptRunId)
    .select("id, tax_year");
  if (error) throw error;
  const ids = (data ?? []).map((r) => r.id as string);
  if (ids.length) {
    await logAudit({
      actorUserId: args.userId,
      action: "receipts.runs_cancelled_for_proof",
      entityType: "charity",
      entityId: args.charityId,
      details: { proofId: args.proofId, markedOn: args.exceptRunId, runIds: ids, taxYears: (data ?? []).map((r) => r.tax_year as number), reason: args.reason },
    });
  }
  return ids;
}

/** s18A gifts from the last days of the tax year still waiting for the payment provider. */
export async function pendingAtYearEnd(charityId: string, taxYear: number): Promise<number> {
  const { end } = taxYearRange(taxYear);
  const lastDays = new Date(Date.parse(`${end}T00:00:00+02:00`) - 3 * 86_400_000).toISOString();
  const { count, error } = await createAdminClient()
    .from("donations")
    .select("id", { count: "exact", head: true })
    .eq("charity_id", charityId)
    .eq("status", "pending")
    .eq("wants_18a", true)
    .gte("created_at", lastDays)
    .lte("created_at", `${end}T23:59:59+02:00`);
  if (error) throw error;
  return count ?? 0;
}

export type SignOffResult =
  | { ok: true; summary: JobSummary; emailed: boolean }
  | { ok: false; why: "switched_off" | "gone" | "changed" | "error" | "charity_details"; message?: string };

function job(runId: string) {
  let printer: { toPdf(html: string): Promise<Buffer>; close(): Promise<void> } | null = null;
  const siteUrl = process.env.SITE_URL ?? "";
  return {
    // Receipt emails link to the site: without its address they would be broken, so nothing is emailed.
    mailer: siteUrl
      ? { transport: getEmailTransport(), siteUrl, platformName: platformConfig.appName, onEmailFailed: (r: IssuedReceipt, e: unknown) => (wasCutOff(e) ? markRetryUnknown("s18a_receipt", r.id, e) : recordFailedEmail("s18a_receipt", r.id, { error: e })) }
      : undefined,
    render: async ({ details, reference }: { details: Parameters<typeof buildReceiptHtml>[0]["details"]; reference: string }) => {
      // Loaded only when a PDF is made, so pages that never make one don't load Chrome's driver.
      const pdf = await import("./pdf");
      // One Chrome for the whole run, launched on the first PDF (23/11/2026).
      printer ??= pdf.pdfPrinter();
      return printer.toPdf(buildReceiptHtml({ details, reference, fontCss: pdf.loadFontCss(), platformName: platformConfig.appName, logoHtml: pdf.loadLogoHtml() }));
    },
    /** Closes the run's Chrome, if one was started. */
    close: async () => {
      await printer?.close();
      printer = null;
    },
    runId,
  };
}

/** A sign-off or Finish is one web request of at most 60 seconds (maxDuration on the page); the job stops 15 seconds short of it. */
export const REQUEST_MS = 60_000;
/**
 * How long a Finish pass's mark holds off another press: the request's whole life (the page's maxDuration, which a test
 * keeps equal to REQUEST_MS) plus a margin for the clocks, after which a mark left by a pass that was cut off expires.
 */
export const FINISH_CLAIM_MS = REQUEST_MS + 10_000;

const today = (now: Date) => formatDate(now).split("/").reverse().join("-");

/**
 * Givezy signs off: the list is checked again, then the receipts are issued, their PDFs made and
 * emailed. If the list changed since the charity approved it, nothing is issued and the run goes back.
 */
export async function signOffRun(args: { runId: string; userId: string; now?: Date; deadline?: number }): Promise<SignOffResult> {
  if (!receiptsEnabled()) return { ok: false, why: "switched_off" };
  const now = args.now ?? new Date();
  const db = createAdminClient();
  const { data: run, error } = await db.from("receipt_runs").select(RUN_COLUMNS).eq("id", args.runId).maybeSingle();
  if (error) throw error;
  if (!run || run.status !== "charity_approved") return { ok: false, why: "gone" };
  const plan = await loadPlan(run.charity_id, run.tax_year);
  if (plan.fingerprint !== run.plan_fingerprint) {
    await cancelRun({ runId: run.id, userId: args.userId, reason: CHANGED_REASON });
    return { ok: false, why: "changed" };
  }
  // Every receipt would fail on the charity's own missing details: nothing is claimed, so it can be signed off once
  // they are added (adminCharityMissingWords says where).
  if (plan.charityMissing.length) return { ok: false, why: "charity_details", message: `Nothing was issued. ${adminCharityMissingWords(plan.charityMissing)} Once that's done, send again.` };
  // Claim it, so two people signing off at once can't run it twice.
  const { data: claimed, error: claimError } = await db
    .from("receipt_runs")
    .update({ status: "issuing", signed_off_by: args.userId, signed_off_at: now.toISOString() })
    .eq("id", run.id)
    .eq("status", "charity_approved")
    .select("id");
  if (claimError) throw claimError;
  if (!claimed?.length) return { ok: false, why: "gone" };
  await logAudit({ actorUserId: args.userId, action: "receipts.run_signed_off", entityType: "charity", entityId: run.charity_id, details: { runId: run.id, taxYear: run.tax_year } });

  const j = job(run.id);
  let summary: JobSummary;
  try {
    summary = await runReceiptsJob({
      store: store(),
      taxYear: run.tax_year,
      today: today(now),
      now,
      mode: "issue",
      charityId: run.charity_id,
      mailer: j.mailer,
      render: j.render,
      deadline: args.deadline ?? Date.now() + REQUEST_MS,
      fingerprint: fingerprintPlan,
      lines: planLineHashes,
      // The list is checked again at the last moment, so a gift paid or refunded since the check above is
      // never issued without the charity's approval.
      checkPlan: (receipts) => {
        if (fingerprintPlan(receipts) !== run.plan_fingerprint) throw new PlanChanged();
      },
    });
  } catch (e) {
    if (e instanceof PlanChanged) {
      const { error: backError } = await db
        .from("receipt_runs")
        .update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancelled_reason: CHANGED_REASON })
        .eq("id", run.id)
        .eq("status", "issuing");
      if (backError) throw backError;
      return { ok: false, why: "changed" };
    }
    // The job stopped before or between receipts. Receipts it issued stay issued (they are safe to
    // finish), so the run is marked done with the error, and "Finish" makes the rest. What it issued and made is
    // counted from the receipts themselves, as markRunStopped does, never written as none (review 23/11/2026).
    const made = await issuedSince(run.charity_id, run.tax_year, now.toISOString()).catch((countError: unknown) => {
      console.error("[receipts] could not count what the stopped run issued", run.id, countError instanceof Error ? countError.message : countError);
      return { issued: 0, pdfsMade: 0 };
    });
    summary = { taxYear: run.tax_year, mode: "issue", planned: run.receipts_planned, ...made, emailed: 0, emailFailed: 0, skippedByReason: {}, needsAttention: [], checkIdentities: [], failed: [{ what: "the run", message: e instanceof Error ? e.message : String(e) }] };
  } finally {
    await j.close().catch(() => undefined);
  }
  const { error: doneError } = await db.from("receipt_runs").update({ status: "done", finished_at: new Date().toISOString(), summary }).eq("id", run.id);
  // Left as "issuing", the run shows as stuck on the admin page, where it can be marked stopped (see below).
  if (doneError) console.error("[receipts] could not mark the run done", run.id, doneError.message);
  return { ok: true, summary, emailed: Boolean(j.mailer) };
}

/** Receipts a run issued (still issued, from its sign-off on), and how many of them have their PDF. */
async function issuedSince(charityId: string, taxYear: number, signedOffAt: string): Promise<{ issued: number; pdfsMade: number }> {
  const db = createAdminClient();
  const base = () => db.from("s18a_receipts").select("id", { count: "exact", head: true }).eq("charity_id", charityId).eq("tax_year", taxYear).eq("status", "issued").gte("issued_at", signedOffAt);
  const [all, withPdf] = await Promise.all([base(), base().not("pdf_path", "is", null)]);
  if (all.error) throw all.error;
  if (withPdf.error) throw withPdf.error;
  return { issued: all.count ?? 0, pdfsMade: withPdf.count ?? 0 };
}

class PlanChanged extends Error {}
const CHANGED_REASON = "The list changed after it was approved (a gift was refunded or paid late, or a receipt on it was approved, declined or corrected again), so nothing was issued. Please check the new list and approve it again.";

/** How long a sign-off may take before the admin page offers to mark it stopped. */
export const STUCK_MINUTES = 15;

/**
 * A sign-off that never finished (the server stopped part way). Its receipts issued so far stay issued; the
 * run is marked done with a note, so "Finish" makes the missing PDFs and emails and nothing is issued twice.
 */
export async function markRunStopped(args: { runId: string; userId: string; now?: Date }): Promise<boolean> {
  const now = args.now ?? new Date();
  const cutoff = new Date(now.getTime() - STUCK_MINUTES * 60_000).toISOString();
  const db = createAdminClient();
  const { data: run, error } = await db.from("receipt_runs").select(RUN_COLUMNS).eq("id", args.runId).eq("status", "issuing").lt("signed_off_at", cutoff).maybeSingle();
  if (error) throw error;
  if (!run) return false;
  const { count, error: countError } = await db
    .from("s18a_receipts")
    .select("id", { count: "exact", head: true })
    .eq("charity_id", run.charity_id)
    .eq("tax_year", run.tax_year)
    .eq("status", "issued")
    .gte("issued_at", run.signed_off_at as string);
  if (countError) throw countError;
  const summary: JobSummary = {
    taxYear: run.tax_year, mode: "issue", planned: run.receipts_planned, issued: count ?? 0, pdfsMade: 0, emailed: 0, emailFailed: 0,
    skippedByReason: {}, needsAttention: [], checkIdentities: [], failed: [{ what: "the run", message: "It stopped part way. Finish makes the missing PDFs and emails." }],
  };
  const { data: done, error: doneError } = await db
    .from("receipt_runs")
    .update({ status: "done", finished_at: now.toISOString(), summary })
    .eq("id", run.id)
    .eq("status", "issuing")
    .select("id");
  if (doneError) throw doneError;
  if (!done?.length) return false;
  await logAudit({ actorUserId: args.userId, action: "receipts.run_marked_stopped", entityType: "charity", entityId: run.charity_id, details: { runId: run.id, issued: count ?? 0 } });
  return true;
}

/** A run's summary while a Finish pass is going: when it started (cleared when it ends). */
type RunSummary = JobSummary & { finishingSince?: string };
const withoutMark = (s: RunSummary | null): JobSummary | null => {
  if (!s) return null;
  const { finishingSince: _mark, ...rest } = s;
  void _mark;
  return rest;
};
const FINISH_RUNNING: SignOffResult = { ok: false, why: "error", message: "Finish is already running for this list (someone pressed it a moment ago). Nothing was done twice. Wait a minute, then open the page again." };

/**
 * Make any missing PDFs and send any unsent emails for a finished run, and carry on issuing the approved receipts a
 * run that stopped for time left (exactly those, checked against the list as it was left). Never issues anything else.
 */
export async function finishRun(args: { runId: string; userId: string; now?: Date; deadline?: number }): Promise<SignOffResult> {
  if (!receiptsEnabled()) return { ok: false, why: "switched_off" };
  const now = args.now ?? new Date();
  const db = createAdminClient();
  const { data: run, error } = await db.from("receipt_runs").select(RUN_COLUMNS).eq("id", args.runId).maybeSingle();
  if (error) throw error;
  if (!run || run.status !== "done") return { ok: false, why: "gone" };
  // One Finish at a time (review 30/11/2026), so two (two admins, two tabs, a retry after a timeout) can't run together:
  // the second would overwrite the first's record of what is left. A pass marks the run's summary as being finished
  // (finishingSince) when it starts and clears the mark when it ends (04/12/2026). While the mark is there, and younger
  // than FINISH_CLAIM_MS (no pass outlives its request), a second press is refused; once a pass has ended, the next press
  // carries on at once; a mark left by a pass that was cut off expires after FINISH_CLAIM_MS. The mark is set by a
  // compare-and-set on finished_at: the claim writes only if finished_at is still what this press read, so of two
  // presses at the same moment Postgres lets one write (the other's condition no longer matches once the first has
  // committed), and the other is refused.
  const read = (run.summary ?? null) as RunSummary | null;
  const markedAt = read?.finishingSince ? new Date(read.finishingSince).getTime() : NaN;
  if (Number.isFinite(markedAt) && now.getTime() - markedAt < FINISH_CLAIM_MS) return FINISH_RUNNING;
  const before = withoutMark(read);
  // A sign-off that ran out of time left approved receipts unissued (summary.remaining): this pass carries on with them
  // in the same way, after checking the list is still exactly what was left (23/11/2026). Otherwise it only makes
  // missing PDFs and sends unsent emails, and never issues a receipt.
  const carryOn = Boolean(before?.remaining && before.remaining > 0 && before.remainingFingerprint);
  // What is actually issued so far, counted from the receipts (04/12/2026): a pass cut off after issuing some left the
  // summary's count, and its record of what is left, behind. Read before the claim, so a failed read holds nothing up.
  const issuedNow = carryOn && run.signed_off_at ? (await issuedSince(run.charity_id, run.tax_year, run.signed_off_at as string)).issued : null;
  const issuedByLostPass = issuedNow === null ? 0 : Math.max(0, issuedNow - (before?.issued ?? 0));

  const claimedAt = now.toISOString();
  const claim = db.from("receipt_runs").update({ finished_at: claimedAt, summary: { ...(read ?? {}), finishingSince: claimedAt } }).eq("id", run.id).eq("status", "done");
  const { data: claimed, error: claimError } = await (run.finished_at ? claim.eq("finished_at", run.finished_at) : claim.is("finished_at", null)).select("id");
  if (claimError) throw claimError;
  if (!claimed?.length) return FINISH_RUNNING;
  // Every write from here on is this pass's only while its claim stands (a pass that outlived its mark never overwrites the next).
  const save = (summary: JobSummary) => db.from("receipt_runs").update({ finished_at: new Date().toISOString(), summary }).eq("id", run.id).eq("finished_at", claimedAt).select("id");

  const j = job(run.id);
  let step: JobSummary;
  try {
    step = await runReceiptsJob({
      store: store(), taxYear: run.tax_year, today: today(now), now, mode: carryOn ? "issue" : "finish", charityId: run.charity_id, mailer: j.mailer, render: j.render,
      deadline: args.deadline ?? Date.now() + REQUEST_MS,
      fingerprint: fingerprintPlan,
      lines: planLineHashes,
      checkPlan: carryOn
        ? (receipts) => {
            if (fingerprintPlan(receipts) === before!.remainingFingerprint) return;
            // A pass cut off after issuing some of the rest: what is left must be the saved lines less exactly as many
            // as were issued since. Anything else (a gift refunded or paid late, a decision changed) is a changed list.
            const saved = before!.remainingLines;
            if (!saved || !issuedByLostPass) throw new PlanChanged();
            const savedSet = new Set(saved);
            const left = planLineHashes(receipts);
            if (!left.every((l) => savedSet.has(l)) || saved.length - left.length !== issuedByLostPass) throw new PlanChanged();
          }
        : undefined,
    });
  } catch (e) {
    if (!(e instanceof PlanChanged)) {
      // Nothing more is known: the mark is cleared so the next press needn't wait (best effort; it expires anyway).
      await db.from("receipt_runs").update({ summary: before }).eq("id", run.id).eq("finished_at", claimedAt).then(() => undefined, () => undefined);
      throw e;
    }
    // The list changed since the run stopped (a gift refunded or paid late, a decision changed): the rest is not issued.
    const stopped: JobSummary = { ...before!, issued: issuedNow ?? before!.issued, remaining: 0, remainingFingerprint: undefined, remainingLines: undefined, stoppedForTime: false, failed: [{ what: "the rest of the receipts", message: "The list changed after the run stopped, so the rest were not issued. Ask the charity to approve the new list." }] };
    const { error: stopError } = await save(stopped);
    if (stopError) console.error("[receipts] could not save the changed run", run.id, stopError.message);
    return { ok: false, why: "changed" };
  } finally {
    await j.close().catch(() => undefined);
  }
  // The issued count is what was issued before this pass (counted from the receipts when carrying on) plus this pass's;
  // this pass adds PDFs and emails, and replaces what failed.
  const summary: JobSummary = {
    ...(before ?? step),
    mode: "issue",
    issued: carryOn ? (issuedNow ?? before?.issued ?? 0) + step.issued : (before?.issued ?? 0),
    pdfsMade: (before?.pdfsMade ?? 0) + step.pdfsMade,
    emailed: (before?.emailed ?? 0) + step.emailed,
    emailFailed: step.emailFailed,
    failed: step.failed,
    remaining: carryOn ? (step.remaining ?? 0) : 0,
    remainingFingerprint: carryOn ? step.remainingFingerprint : undefined,
    remainingLines: carryOn ? step.remainingLines : undefined,
    stoppedForTime: step.stoppedForTime ?? false,
  };
  const { data: savedRows, error: doneError } = await save(summary);
  if (doneError || !savedRows?.length) {
    console.error("[receipts] could not save what Finish did", run.id, doneError?.message ?? "its claim was taken over");
    return { ok: false, why: "error", message: "Finish ran, but its result could not be saved, so this page may still show the old numbers. Nothing was lost and nothing is sent twice: open the page again and press Finish once more." };
  }
  await logAudit({ actorUserId: args.userId, action: "receipts.run_finished", entityType: "charity", entityId: run.charity_id, details: { runId: run.id, pdfs: step.pdfsMade, emailed: step.emailed, issued: carryOn ? step.issued : 0, remaining: summary.remaining } });
  return { ok: true, summary, emailed: Boolean(j.mailer) };
}

/** A receipt whose email may or may not have gone, waiting for a person (23/11/2026). */
export type UnknownEmailReceipt = { receiptId: string; reference: string; charityName: string; donorName: string; why: string | null; flaggedAt: string };

/** Issued receipts whose email was cut off mid-send or taken over after a stopped run: a run never sends these again by itself. */
export async function listUnknownReceiptEmails(): Promise<UnknownEmailReceipt[]> {
  const db = createAdminClient();
  const { data, error } = await db.from("email_retries").select("ref_id, last_error, updated_at").eq("kind", "s18a_receipt").eq("status", "unknown").order("updated_at").limit(100);
  // Before the email_retries migration there is nothing flagged.
  if (error) {
    if (error.code === "PGRST205" || error.code === "42P01") return [];
    throw error;
  }
  if (!data?.length) return [];
  const { data: receipts, error: receiptError } = await db
    .from("s18a_receipts")
    .select("id, reference:details->>receipt_reference, charity_name:details->charity->>legal_name_en, donor_name:details->donor->>name")
    .in("id", data.map((d) => d.ref_id as string))
    .eq("status", "issued")
    .is("emailed_at", null);
  if (receiptError) throw receiptError;
  const byId = new Map((receipts ?? []).map((r) => [r.id as string, r]));
  return data.flatMap((d) => {
    const r = byId.get(d.ref_id as string);
    if (!r) return [];
    return [{ receiptId: r.id as string, reference: String(r.reference ?? ""), charityName: String(r.charity_name ?? ""), donorName: String(r.donor_name ?? ""), why: (d.last_error as string | null) ?? null, flaggedAt: d.updated_at as string }];
  });
}

export type UnknownEmailResult = { ok: true } | { ok: false; why: "not_flagged" | "gone" };

/**
 * "It arrived": a person checked and the donor has the receipt. The receipt is marked emailed, and the flag is closed.
 * Only for a receipt whose email was flagged "may have gone", and only while it is issued and not yet emailed.
 */
export async function markReceiptEmailArrived(args: { receiptId: string; userId: string; now?: Date }): Promise<UnknownEmailResult> {
  const db = createAdminClient();
  const now = (args.now ?? new Date()).toISOString();
  const { data: flag, error: flagError } = await db.from("email_retries").select("id").eq("kind", "s18a_receipt").eq("ref_id", args.receiptId).eq("status", "unknown").maybeSingle();
  if (flagError) throw flagError;
  if (!flag) return { ok: false, why: "not_flagged" };
  const { data, error } = await db.from("s18a_receipts").update({ emailed_at: now, email_claimed_at: null }).eq("id", args.receiptId).eq("status", "issued").is("emailed_at", null).select("id");
  if (error) throw error;
  if (!data?.length) return { ok: false, why: "gone" };
  const { error: closeError } = await db.from("email_retries").update({ status: "sent", claimed_at: null, updated_at: now }).eq("id", flag.id as string);
  if (closeError) console.error("[receipts] could not close the flag on a receipt email that arrived", args.receiptId, closeError.message);
  await logAudit({ actorUserId: args.userId, action: "receipt.email_confirmed_arrived", entityType: "s18a_receipt", entityId: args.receiptId, details: {} });
  return { ok: true };
}

/**
 * "Send again": a person checked and the donor does not have it. The flag and the claim are cleared, so the next Finish
 * (or the daily job) emails the receipt as usual. A second copy is possible only if the first turns up late.
 */
export async function allowReceiptEmailAgain(args: { receiptId: string; userId: string; now?: Date }): Promise<UnknownEmailResult> {
  const db = createAdminClient();
  const { data: flag, error: flagError } = await db.from("email_retries").select("id").eq("kind", "s18a_receipt").eq("ref_id", args.receiptId).eq("status", "unknown").maybeSingle();
  if (flagError) throw flagError;
  if (!flag) return { ok: false, why: "not_flagged" };
  // The claim first: a flag cleared while the claim stays would be taken over again as "may have gone".
  const { data, error } = await db.from("s18a_receipts").update({ email_claimed_at: null }).eq("id", args.receiptId).eq("status", "issued").is("emailed_at", null).select("id");
  if (error) throw error;
  if (!data?.length) return { ok: false, why: "gone" };
  const { error: deleteError } = await db.from("email_retries").delete().eq("id", flag.id as string);
  if (deleteError) throw deleteError;
  await logAudit({ actorUserId: args.userId, action: "receipt.email_send_again_allowed", entityType: "s18a_receipt", entityId: args.receiptId, details: {} });
  return { ok: true };
}
