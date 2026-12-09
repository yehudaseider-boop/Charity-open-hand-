import "server-only";
import { platformConfig } from "@/config/platform";
import { givezyCutCents } from "@/lib/fees";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Givezy's cut of a gift (Yehuda, 09/12/2026), for the server. Built switched off (`platformConfig.platformFee.on`):
 * while off, nothing here touches the database, so it keeps working before the database change that adds the
 * founding mark and the donation's cut column. Switch on only after that change (go-live list, "Platform fee").
 */
export function platformFeeOn(): boolean {
  return platformConfig.platformFee.on;
}

/**
 * The founding mark and the donations' cut column exist (the database change is applied). Every read of a saved cut
 * depends on this, never on `on`: a gift started with a cut keeps it whatever `on` says later.
 */
export function cutColumnsReady(): boolean {
  return platformConfig.platformFee.columnsReady;
}

/**
 * The cut on a gift of `amountCents` to this charity: 0 while switched off or for a founding charity. Reads the
 * charity's founding mark live. If it can't be read, it throws and nothing is charged: a founding charity is never
 * charged a cut by mistake.
 */
export async function cutForGift(charityId: string, amountCents: number): Promise<number> {
  if (!platformFeeOn()) return 0;
  if (!cutColumnsReady()) throw new Error("The platform fee is on but its database change isn't marked as applied (platformFee.columnsReady), so nothing was charged.");
  const { data, error } = await createAdminClient().from("charities").select("is_founding").eq("id", charityId).maybeSingle();
  if (error || !data) throw new Error(`Could not read whether the charity is a founding charity: ${error?.message ?? "not found"}`);
  return givezyCutCents(amountCents, { on: true, ratePpm: platformConfig.platformFee.ratePpm, founding: data.is_founding === true });
}

/**
 * The cut saved on a donation when it was set up (a charge is always split with what was saved). 0 before the
 * database change, when no donation can have one.
 */
export async function savedCut(donationId: string): Promise<number> {
  if (!cutColumnsReady()) return 0;
  const { data, error } = await createAdminClient().from("donations").select("givezy_cut_cents").eq("id", donationId).maybeSingle();
  // This copy of the site runs on a database without the change yet (live before its migration): no gift there can
  // have a cut, so collections and charges carry on as before instead of stopping.
  if (error && isMissingCutColumnError(error)) return 0;
  if (error || !data) throw new Error(`Could not read Givezy's cut on a donation: ${error?.message ?? "not found"}`);
  return Number(data.givezy_cut_cents ?? 0);
}

/**
 * The database doesn't have the platform fee's columns yet (its migration hasn't run there, for example on live
 * before go-live). Only a "no such column" answer naming one of them counts; any other error is never hidden.
 */
export function isMissingCutColumnError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const { code, message } = e as { code?: unknown; message?: unknown };
  const text = typeof message === "string" ? message : "";
  if (!/givezy_cut_cents|is_founding/.test(text)) return false;
  return code === "42703" || code === "PGRST204" || /does not exist|could not find|schema cache/i.test(text);
}

/** The column to save with a new donation: only when there is a cut, so inserts work before the database change. */
export function cutColumns(cutCents: number): { givezy_cut_cents?: number } {
  return cutCents > 0 ? { givezy_cut_cents: cutCents } : {};
}
