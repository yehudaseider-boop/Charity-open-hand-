import type { Cause, Charity } from "../data/sample";
import type { RaisingNow } from "./live-charities";
import { secureStorage } from "./secure-storage";

/**
 * The last directory seen, kept on the phone so Discover, Home and a charity's page still open without a connection.
 * Public information only (approved charities), so it is kept after sign-out. Capped so it stays small.
 * Kept apart from directory.ts (which needs the database) so it can be tested on its own.
 */
export type Directory = { charities: Charity[]; causes: Cause[]; raising: RaisingNow[] };

const SAVED_KEY = "nediv-lev.directory";
const SAVED_MAX_CHARITIES = 120;
let lastSaved = "";

export async function readSaved(): Promise<{ savedAt: Date; data: Directory } | null> {
  try {
    const raw = await secureStorage.getItem(SAVED_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { savedAt?: string; data?: Directory };
    const savedAt = new Date(v.savedAt ?? "");
    if (!v.data || !Array.isArray(v.data.charities) || !Array.isArray(v.data.causes) || Number.isNaN(savedAt.getTime())) return null;
    lastSaved = JSON.stringify(v.data);
    // Dates come back from JSON as text: put them back as dates.
    const raising = (Array.isArray(v.data.raising) ? v.data.raising : []).map((r) => ({
      ...r,
      campaign: { ...r.campaign, endsAt: r.campaign.endsAt ? new Date(r.campaign.endsAt as unknown as string) : null },
    }));
    return { savedAt, data: { charities: v.data.charities, causes: v.data.causes, raising } };
  } catch {
    return null;
  }
}

export async function writeSaved(d: Directory): Promise<void> {
  const trimmed: Directory = { charities: d.charities.slice(0, SAVED_MAX_CHARITIES), causes: d.causes, raising: d.raising.slice(0, 10) };
  const json = JSON.stringify(trimmed);
  if (json === lastSaved) return;
  try {
    await secureStorage.setItem(SAVED_KEY, JSON.stringify({ savedAt: new Date().toISOString(), data: trimmed }));
    lastSaved = json;
  } catch {
    // Not saved: offline, Discover shows "Try again" instead of the last list.
  }
}

/**
 * One charity from the phone's saved copy, for a charity page opened from a link or a notice while offline
 * (QA 02/12/2026: it said "We couldn't load this charity" though the phone had it). Null when it isn't there.
 */
export async function savedCharity(slug: string): Promise<{ charity: Charity; savedAt: Date } | null> {
  const saved = await readSaved();
  const charity = saved?.data.charities.find((c) => c.slug === slug);
  return saved && charity ? { charity, savedAt: saved.savedAt } : null;
}
