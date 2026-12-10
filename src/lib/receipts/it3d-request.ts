import "server-only";
import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { getViewer } from "@/lib/auth";
import { crossSiteRequest } from "@/lib/same-site";
import { can } from "@/lib/charity/permissions";
import { memberRole } from "@/lib/charity/team";
import { hasSecondStep } from "@/lib/mfa";
import { hitRateLimit } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { taxYearFor } from "@/lib/dates";
import pkg from "../../../package.json";
import { buildIt3d, type It3dPeriod, type It3dResult } from "./it3d";
import { loadIt3dCharity, loadIt3dReceipts } from "./it3d-store";

/**
 * The IT3(d) downloads hold donors' full ID numbers, so they are for the roles with downloads (owner, admin and finance:
 * team roles, 10/11/2026), with the second step done, and limited like the other exports. A refusal is a status and
 * one plain message for the page to show (the page fetches the file and says what happened).
 */
export async function authoriseIt3d(charityId: string): Promise<{ userId: string } | { status: number; message: string }> {
  // Another site sending a signed-in person here would write false "downloaded" history and use up their downloads
  // (security review 18/11/2026): the same same-site check as the other exports.
  if (crossSiteRequest(await headers())) return { status: 403, message: "Please start the download from the Givezy page. Nothing was downloaded." };
  // The sign-in service too busy to answer is "try again", never a bare server error (review 10/12/2026).
  const user = await getViewer().catch(() => "busy" as const);
  if (user === "busy") return { status: 503, message: "We couldn't check your sign-in just now. Nothing was downloaded. Please try again in a moment." };
  if (!user || !/^[0-9a-f-]{36}$/i.test(charityId)) return { status: 401, message: "You're signed out. Sign in again, then try the download. Nothing was downloaded." };
  const supabase = await createClient();
  const [manageRead, adminRead] = await Promise.all([
    supabase.rpc("is_charity_admin", { target: charityId }),
    supabase.rpc("is_platform_admin"),
  ]);
  // A database too busy to answer is "try again", never "not available to you" (load test, 10/12/2026).
  if (manageRead.error || adminRead.error) return { status: 503, message: "We couldn't check your access just now. Nothing was downloaded. Please try again in a moment." };
  if (!manageRead.data && !adminRead.data) return { status: 404, message: "This download isn't available to you. Nothing was downloaded." };
  if (!(await hasSecondStep())) return { status: 403, message: "Please complete your second step first (refresh this page), then try again. Nothing was downloaded." };
  if (!can(await memberRole(charityId, user.userId), "export")) return { status: 403, message: "Your role doesn't include the SARS files, because they hold donors' ID numbers. Nothing was downloaded." };
  if (await hitRateLimit("charity-export", [`user:${user.userId}`], 10, 10)) {
    return { status: 429, message: "Too many downloads in a few minutes. Nothing was downloaded. Please wait a few minutes and try again." };
  }
  return { userId: user.userId };
}

/** The tax year and period asked for, or null when they make no sense. */
export function readChoice(year: unknown, period: unknown, now = new Date()): { taxYear: number; period: It3dPeriod } | null {
  const taxYear = Number(year);
  if (!Number.isInteger(taxYear) || taxYear < 2022 || taxYear > taxYearFor(now)) return null; // field 203: at least 2022
  if (period !== "first_half" && period !== "full_year") return null;
  return { taxYear, period };
}

/** Gather and build. The Source Identifier is passed straight through and never stored or logged. */
export async function prepareIt3d(charityId: string, choice: { taxYear: number; period: It3dPeriod }, opts: { testData?: boolean; sourceIdentifier?: string; now?: Date } = {}): Promise<It3dResult> {
  const [charity, receipts] = await Promise.all([loadIt3dCharity(charityId), loadIt3dReceipts(charityId, choice.taxYear)]);
  return buildIt3d({
    ...choice,
    now: opts.now ?? new Date(),
    testData: opts.testData ?? false,
    sourceIdentifier: opts.sourceIdentifier ?? "",
    sourceSystemVersion: pkg.version,
    uniqueFileId: randomUUID(),
    charity,
    receipts,
  });
}
