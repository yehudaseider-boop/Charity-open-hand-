/**
 * Unused charity invitations are deleted 90 days after they expire (Yehuda 07/12/2026, decision 19, "Charity invitations
 * and POPIA"), every night: only unused ones, only once 90 days past their expiry; a used one stays; one count-only audit
 * entry; a failure is told to Givezy and the rest of the night still runs. The database is an in-memory stand-in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
type Row = Record<string, unknown>;
const audits: Row[] = [];
let failAudit = false;
vi.mock("@/lib/audit", () => ({
  logAudit: async (e: Row) => {
    if (failAudit) throw new Error("audit log down");
    audits.push(e);
  },
}));

type Invite = { id: string; contact_email: string; expires_at: string; used_at: string | null };
let invites: Invite[];
let failRead = false;
let failDelete = false;
/** How many deletes go through before the rest fail (a later page failing). */
let deletesBeforeFail = Infinity;
let deletes = 0;
/** Runs once, between the read and the delete (someone uses an invitation in between). */
let between: (() => void) | null = null;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table !== "charity_invites") throw new Error(`unexpected table ${table}`);
      const filters: ((r: Invite) => boolean)[] = [];
      let deleting = false;
      let limit = Infinity;
      const q: Record<string, unknown> = {
        select: () => q,
        delete: () => ((deleting = true), q),
        is: (c: keyof Invite, v: null) => (filters.push((r) => r[c] === v), q),
        lt: (c: keyof Invite, v: string) => (filters.push((r) => String(r[c]) < v), q),
        in: (c: keyof Invite, v: string[]) => (filters.push((r) => v.includes(String(r[c]))), q),
        order: () => q,
        limit: (n: number) => ((limit = n), q),
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
          const run = () => {
            if (deleting) {
              if (failDelete || deletes++ >= deletesBeforeFail) return { data: null, error: { message: "connection lost" } };
              between?.();
              between = null;
              const gone = invites.filter((r) => filters.every((f) => f(r)));
              invites = invites.filter((r) => !gone.includes(r));
              return { data: gone.map((r) => ({ id: r.id })), error: null };
            }
            if (failRead) return { data: null, error: { message: "database down" } };
            const found = [...invites].sort((a, b) => a.expires_at.localeCompare(b.expires_at)).filter((r) => filters.every((f) => f(r))).slice(0, limit);
            return { data: found.map((r) => ({ id: r.id })), error: null };
          };
          return Promise.resolve(run()).then(ok, bad);
        },
      };
      return q;
    },
  }),
}));

const { sweepExpiredInvites, inviteSweepProblem, inviteCutoff, KEEP_EXPIRED_INVITES_DAYS } = await import("@/lib/charity/invite-sweep");

const NOW = new Date("2026-12-08T00:30:00Z");
const DAY = 86_400_000;
let seq = 0;
/** An invitation that expired this many days before NOW (negative: still open). */
const invite = (expiredDaysAgo: number, used = false): Invite => {
  const i = { id: `i${String(++seq).padStart(4, "0")}`, contact_email: `c${seq}@x.test`, expires_at: new Date(NOW.getTime() - expiredDaysAgo * DAY).toISOString(), used_at: used ? "2026-06-01T10:00:00Z" : null };
  invites.push(i);
  return i;
};
const run = () => sweepExpiredInvites(Date.now() + 10_000, NOW);

beforeEach(() => {
  invites = [];
  audits.length = 0;
  failRead = false;
  failDelete = false;
  failAudit = false;
  deletesBeforeFail = Infinity;
  deletes = 0;
  between = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("deleting unused charity invitations 90 days after they expire", () => {
  it("keeps them 90 days after expiry", () => {
    expect(KEEP_EXPIRED_INVITES_DAYS).toBe(90);
    expect(inviteCutoff(NOW)).toBe("2026-09-09T00:30:00.000Z");
  });

  it("deletes only unused ones more than 90 days past their expiry, with one count-only audit entry", async () => {
    const old = invite(91);
    const older = invite(400);
    const justExpired = invite(10);
    const atNinety = invite(90);
    const open = invite(-5);
    const usedLongAgo = invite(300, true);
    const r = await run();
    expect(r).toEqual({ removed: 2, finished: true });
    expect(invites.map((i) => i.id).sort()).toEqual([justExpired, atNinety, open, usedLongAgo].map((i) => i.id).sort());
    expect(invites).not.toContainEqual(old);
    expect(invites).not.toContainEqual(older);
    expect(audits).toEqual([{ actorUserId: null, action: "privacy.expired_invites_removed", entityType: "charity_invite", entityId: null, details: { invitesRemoved: 2, by: "nightly" } }]);
    // No email address or charity name in the audit log.
    expect(JSON.stringify(audits)).not.toMatch(/@/);
    expect(inviteSweepProblem(r)).toBeNull();
  });

  it("does nothing, and logs nothing, when there is nothing to delete", async () => {
    invite(5);
    expect(await run()).toEqual({ removed: 0, finished: true });
    expect(invites).toHaveLength(1);
    expect(audits).toEqual([]);
  });

  it("keeps one used between the look and the delete", async () => {
    const i = invite(200);
    between = () => (i.used_at = NOW.toISOString());
    expect(await run()).toEqual({ removed: 0, finished: true });
    expect(invites).toHaveLength(1);
  });

  it("works through more than one page", async () => {
    for (let n = 0; n < 501; n++) invite(100 + n);
    expect(await run()).toEqual({ removed: 501, finished: true });
    expect(invites).toEqual([]);
  });

  it("stops at the deadline and leaves the rest for the next night", async () => {
    invite(100);
    expect(await sweepExpiredInvites(Date.now() - 1, NOW)).toEqual({ removed: 0, finished: false });
    expect(invites).toHaveLength(1);
  });

  it("throws when the invitations can't be read or deleted, and keeps them", async () => {
    invite(100);
    failRead = true;
    await expect(run()).rejects.toBeTruthy();
    failRead = false;
    failDelete = true;
    await expect(run()).rejects.toBeTruthy();
    expect(invites).toHaveLength(1);
    expect(inviteSweepProblem({ failed: true })).toBe(
      "Charity invitations unused for 90 days after they expired could not be deleted tonight. They are kept as they are; the next nightly run tries again.",
    );
  });

  it("says some were deleted and the rest kept when a later page fails, and still logs what was deleted", async () => {
    for (let n = 0; n < 501; n++) invite(100 + n);
    deletesBeforeFail = 1;
    const r = await run();
    expect(r).toEqual({ removed: 500, finished: false, pageFailed: true });
    expect(invites).toHaveLength(1);
    expect(audits).toEqual([expect.objectContaining({ action: "privacy.expired_invites_removed", details: { invitesRemoved: 500, by: "nightly" } })]);
    expect(inviteSweepProblem(r)).toBe(
      "Some unused charity invitations were deleted tonight (500), then the rest could not be: the rest are kept, and the next nightly run tries again.",
    );
  });

  it("says they were deleted but not logged when the audit entry fails, without throwing", async () => {
    invite(100);
    invite(200);
    failAudit = true;
    const r = await run();
    expect(r).toEqual({ removed: 2, finished: true, notLogged: true });
    expect(invites).toEqual([]);
    expect(inviteSweepProblem(r)).toBe("2 unused charity invitations were deleted tonight but not logged in the audit log.");
    expect(inviteSweepProblem({ removed: 1, finished: true, notLogged: true })).toBe("1 unused charity invitation was deleted tonight but not logged in the audit log.");
  });

  it("says both when a later page fails and the audit entry fails too", async () => {
    for (let n = 0; n < 501; n++) invite(100 + n);
    deletesBeforeFail = 1;
    failAudit = true;
    const r = await run();
    expect(r).toEqual({ removed: 500, finished: false, pageFailed: true, notLogged: true });
    expect(inviteSweepProblem(r)).toMatch(/^Some unused charity invitations were deleted tonight \(500\).* 500 unused charity invitations were deleted tonight but not logged in the audit log\.$/);
  });
});

describe("the nightly job", () => {
  it("runs the sweep, puts its count in the report, and tells Givezy when it fails while the rest still runs", async () => {
    vi.resetModules();
    const alerts: string[][] = [];
    let result: unknown = { removed: 3, finished: true };
    vi.doMock("@/lib/ops/alert", () => ({ cronAllowed: () => true, alertGivezy: async (_s: string, lines: string[]) => (alerts.push(lines), "sent") }));
    vi.doMock("@/lib/ops/rest-window", () => ({ jobsResting: () => false, REST_SKIP_LOG: "" }));
    vi.doMock("@/lib/charity/left-over-donors", () => ({ sweepLeftOverDonors: async () => ({ removed: 0, finished: true }) }));
    vi.doMock("@/lib/charity/empty-proof-sweep", () => ({ sweepEmptyProofs: async () => ({ charities: 0, proofsRemoved: 0, failed: 0, finished: true }), proofSweepProblem: () => null }));
    vi.doMock("@/lib/charity/journey-picture-sweep", () => ({ sweepJourneyPictures: async () => ({ charities: 0, picturesRemoved: 0, keptMaybeSent: 0, failed: 0, finished: true }), pictureSweepProblem: () => null }));
    vi.doMock("@/lib/ops/vercel-housekeeping", () => ({ runVercelHousekeeping: async () => ({ nightlyBuild: "asked", cleanup: { deleted: 0, failedDeletes: 0, left: 0 } }), housekeepingProblems: () => [] }));
    vi.doMock("@/lib/charity/invite-sweep", async (orig) => ({
      ...(await orig<typeof import("@/lib/charity/invite-sweep")>()),
      sweepExpiredInvites: async () => {
        if (result === "throw") throw new Error("database down");
        return result;
      },
    }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("@/app/api/jobs/nightly/route");
    const good = await GET(new Request("https://x.test/api/jobs/nightly") as never);
    expect(good.status).toBe(200);
    expect((await good.json()).expiredInvites).toEqual({ removed: 3, finished: true });
    expect(alerts).toEqual([]);

    result = { removed: 2, finished: true, notLogged: true };
    const partial = await GET(new Request("https://x.test/api/jobs/nightly") as never);
    expect(partial.status).toBe(500);
    expect(alerts).toEqual([["2 unused charity invitations were deleted tonight but not logged in the audit log."]]);
    alerts.length = 0;

    result = "throw";
    const bad = await GET(new Request("https://x.test/api/jobs/nightly") as never);
    expect(bad.status).toBe(500);
    const body = await bad.json();
    expect(body.expiredInvites).toEqual({ failed: true });
    expect(body.nightlyBuild).toBe("asked");
    expect(alerts).toEqual([[expect.stringMatching(/^Charity invitations unused for 90 days after they expired could not be deleted tonight/)]]);
  });
});
