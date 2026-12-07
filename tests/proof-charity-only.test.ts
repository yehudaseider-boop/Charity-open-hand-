/**
 * Decision 8 (Yehuda 07/12/2026, "Charity only"): proof for gifts recorded by hand is added and removed only by someone
 * on the charity's own team. A Givezy admin counts as an owner everywhere else on the dashboard, but here only a real
 * place on the team counts: Givezy checks the proof before the s18A receipts go out, so it never adds it. Covers the
 * check itself (real team.ts, with the database as a stand-in) and the proof page's add and remove actions, and a file
 * chosen while recording a gift.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));

const CHARITY = "11111111-2222-4333-8444-000000000001";
const GIFT = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const PROOF = "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b";

const state = vi.hoisted(() => ({
  viewer: null as null | { userId: string; isPlatformAdmin: boolean },
  team: new Map<string, string>(),
  platform: new Set<string>(),
  saved: [] as string[][],
  removed: [] as string[],
  recordedGifts: 0,
  actionKind: "proof_added",
  undone: [] as string[],
}));

vi.mock("@/lib/auth", () => ({
  getViewer: async () => state.viewer,
  claimedUserId: async () => null,
  requireViewer: async () => state.viewer,
}));
vi.mock("@/lib/audit", () => ({ logAudit: async () => undefined }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      const filters: Record<string, string> = {};
      const q = {
        select: () => q,
        eq(col: string, v: string) {
          filters[col] = v;
          return q;
        },
        async maybeSingle() {
          if (table === "charity_admins") {
            const role = state.team.get(`${filters.charity_id}:${filters.user_id}`);
            return { data: role ? { role } : null, error: null };
          }
          if (table === "profiles") return { data: { role: state.platform.has(filters.id) ? "platform_admin" : "donor" }, error: null };
          if (table === "charity_actions") return { data: { kind: state.actionKind }, error: null };
          return { data: null, error: null };
        },
      };
      return q;
    },
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock("@/lib/charity/queries", () => ({ loadCharityForManager: async () => ({ charity: { id: CHARITY, slug: "c", status: "approved" } }) }));
vi.mock("@/lib/charity/charity-actions", () => ({
  recordAction: async () => "act1",
  undoAction: async (_c: string, id: string) => (state.undone.push(id), { ok: true, row: null }),
}));
vi.mock("@/lib/charity/gift-proof-store", () => ({
  checkProofFile: async () => null,
  ownRecordedIds: async (_c: string, ids: string[]) => new Set(ids),
  saveProof: async (a: { donationIds: string[] }) => (state.saved.push(a.donationIds), { ok: true, proofId: PROOF }),
  countWaitingForProof: async () => 0,
  removeProof: async (a: { proofId: string }) => (state.removed.push(a.proofId), { ok: true, fileName: "slip.pdf" }),
  awaitingFinishMessage: () => "",
}));
vi.mock("@/lib/charity/recorded-gifts-store", () => ({
  campaignsByTitle: async () => new Map(),
  fileFingerprint: () => "f",
  recordGifts: async () => ((state.recordedGifts += 1), { ok: true, ids: [GIFT] }),
  recordedKeys: async () => new Set(),
  removeRecorded: async () => ({ ok: true }),
}));

const { GIVEZY_CANT_ADD_PROOF, proofRefusal, viewerAddsProof, memberRole } = await import("@/lib/charity/team");
const { refusedFor } = await import("@/lib/charity/permissions");
const { addProof, removeProofDocument } = await import("@/app/charity-admin/[id]/donations/proof-actions");
const { recordOneGift } = await import("@/app/charity-admin/[id]/donations/record-actions");
const { undoCharityAction } = await import("@/app/charity-admin/[id]/undo-action");

const proofForm = () => {
  const f = new FormData();
  f.set("proof", new File(["%PDF-1.4"], "slip.pdf", { type: "application/pdf" }));
  f.append("gift", GIFT);
  return f;
};
const asGivezyAdmin = () => {
  state.platform.add("g1");
  state.viewer = { userId: "g1", isPlatformAdmin: true };
};

beforeEach(() => {
  state.viewer = null;
  state.team = new Map();
  state.platform = new Set();
  state.saved = [];
  state.removed = [];
  state.recordedGifts = 0;
  state.actionKind = "proof_added";
  state.undone = [];
});

describe("who adds proof for gifts recorded by hand", () => {
  it("someone on the charity's team whose role records gifts may", async () => {
    for (const role of ["owner", "admin", "finance"]) {
      state.team.set(`${CHARITY}:u1`, role);
      state.viewer = { userId: "u1", isPlatformAdmin: false };
      expect(await proofRefusal(CHARITY)).toBeNull();
      expect(await viewerAddsProof(CHARITY)).toEqual({ ok: true, givezy: false });
    }
  });

  it("a Givezy admin who isn't on the team may not, and is told why and that nothing changed", async () => {
    asGivezyAdmin();
    expect(await proofRefusal(CHARITY)).toBe(GIVEZY_CANT_ADD_PROOF);
    expect(GIVEZY_CANT_ADD_PROOF).toMatch(/charity's own team.*Nothing was changed\.$/);
    expect(await viewerAddsProof(CHARITY)).toEqual({ ok: false, givezy: true });
    // Everywhere else they still count as an owner (they can still open and review the proof).
    expect(await memberRole(CHARITY, "g1")).toBe("owner");
  });

  it("a Givezy admin with a real place on the team is judged by that place", async () => {
    asGivezyAdmin();
    state.team.set(`${CHARITY}:g1`, "fundraiser");
    expect(await proofRefusal(CHARITY)).toBe(refusedFor("gifts"));
    state.team.set(`${CHARITY}:g1`, "finance");
    expect(await proofRefusal(CHARITY)).toBeNull();
  });

  it("a team role that doesn't record gifts, or someone signed out, may not", async () => {
    state.team.set(`${CHARITY}:u1`, "fundraiser");
    state.viewer = { userId: "u1", isPlatformAdmin: false };
    expect(await proofRefusal(CHARITY)).toBe(refusedFor("gifts"));
    state.viewer = null;
    expect(await proofRefusal(CHARITY)).toBe(refusedFor("gifts"));
  });
});

describe("the proof page's actions", () => {
  it("refuse a Givezy admin who isn't on the team: nothing is added or removed", async () => {
    asGivezyAdmin();
    expect(await addProof(CHARITY, { ok: false }, proofForm())).toEqual({ ok: false, message: GIVEZY_CANT_ADD_PROOF });
    expect(await removeProofDocument(CHARITY, PROOF, { ok: false }, new FormData())).toEqual({ ok: false, message: GIVEZY_CANT_ADD_PROOF });
    expect(state.saved).toEqual([]);
    expect(state.removed).toEqual([]);
  });

  it("let the charity's own finance person add and remove proof", async () => {
    state.team.set(`${CHARITY}:u1`, "finance");
    state.viewer = { userId: "u1", isPlatformAdmin: false };
    await expect(addProof(CHARITY, { ok: false }, proofForm())).rejects.toThrow(/redirect:.*proof\?done=act1/);
    await expect(removeProofDocument(CHARITY, PROOF, { ok: false }, new FormData())).rejects.toThrow(/redirect:.*proof\?done=act1/);
    expect(state.saved).toEqual([[GIFT]]);
    expect(state.removed).toEqual([PROOF]);
  });
});

describe("a proof file chosen while recording a gift", () => {
  const giftForm = (withFile: boolean) => {
    const f = new FormData();
    f.set("date", "2026-12-01");
    f.set("amount", "250");
    f.set("method", "eft");
    f.set("donor_type", "individual");
    f.set("first_name", "Thandi");
    f.set("last_name", "Mokoena");
    if (withFile) f.set("proof", new File(["%PDF-1.4"], "slip.pdf", { type: "application/pdf" }));
    return f;
  };

  it("is refused for a Givezy admin before anything is recorded, keeping the form, with what to do instead", async () => {
    asGivezyAdmin();
    const r = await recordOneGift(CHARITY, { ok: false }, giftForm(true));
    expect(r).toMatchObject({ ok: false, message: "Some details need fixing. Nothing was recorded yet." });
    expect(r.fieldErrors?.proof).toMatch(/charity's own team.*Leave the file out/);
    expect(state.recordedGifts).toBe(0);
    expect(state.saved).toEqual([]);
  });
});

describe("Undo on \"proof added\" (it removes the proof)", () => {
  const ACTION = "act-1";
  const undo = () => undoCharityAction(CHARITY, ACTION, `/charity-admin/${CHARITY}/donations/proof`);

  it("is refused for a Givezy admin who isn't on the team: nothing is taken back", async () => {
    asGivezyAdmin();
    await expect(undo()).rejects.toThrow(/redirect:.*undo_failed=owner/);
    expect(state.undone).toEqual([]);
  });

  it("works for the charity's own team, and a Givezy admin can still undo other kinds of action", async () => {
    state.team.set(`${CHARITY}:u1`, "admin");
    state.viewer = { userId: "u1", isPlatformAdmin: false };
    await expect(undo()).rejects.toThrow(/redirect:.*undone=act-1/);
    asGivezyAdmin();
    state.actionKind = "gift_recorded";
    await expect(undo()).rejects.toThrow(/redirect:.*undone=act-1/);
    expect(state.undone).toEqual([ACTION, ACTION]);
  });
});
