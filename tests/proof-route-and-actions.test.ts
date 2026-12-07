/**
 * Proof for gifts recorded by hand (02/12/2026): the link that opens a document (/proofs/[id]) and the charity's add and
 * remove actions. Tests added in the review of 05/12/2026, with the strict id check (36 of any hex digits and dashes
 * used to pass as an id).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const ID = "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b";
const CHARITY = "11111111-2222-4333-8444-000000000001";
const GIFT = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const s = {
  user: { id: "u1" } as { id: string } | null,
  password: false,
  /** What row-level security lets this person read. */
  visible: true,
  link: { url: "https://files.example/signed?token=x", charityId: CHARITY } as { url: string; charityId: string } | null,
  audits: [] as { action: string; entityId: string }[],
  queried: [] as string[],
  // Actions
  refused: null as string | null,
  fileProblem: null as string | null,
  own: new Set<string>([GIFT]),
  saveResult: { ok: true, proofId: ID } as { ok: true; proofId: string } | { ok: false; message: string },
  saved: [] as { donationIds: string[] }[],
  removeResult: { ok: true, fileName: "slip.pdf" } as { ok: true; fileName: string } | { ok: false; why: string },
  removed: [] as string[],
  recorded: [] as string[],
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: s.user } }) },
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: (_c: string, v: string) => (s.queried.push(`${table}:${v}`), chain),
        maybeSingle: async () => ({ data: s.visible ? { id: ID, charity_id: CHARITY } : null, error: null }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/auth", () => ({
  signedInWithPassword: async () => s.password,
  requireViewer: async () => ({ userId: "u1" }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: async (a: { action: string; entityId: string }) => void s.audits.push({ action: a.action, entityId: a.entityId }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock("@/lib/charity/queries", () => ({ loadCharityForManager: async () => ({ charity: { id: CHARITY } }) }));
vi.mock("@/lib/charity/team", () => ({ refusal: async () => s.refused, proofRefusal: async () => s.refused }));
vi.mock("@/lib/charity/charity-actions", () => ({ recordAction: async (_c: string, _u: string, kind: string) => (s.recorded.push(kind), "act1") }));
vi.mock("@/lib/charity/gift-proof-store", () => ({
  proofLink: async () => s.link,
  checkProofFile: async () => s.fileProblem,
  ownRecordedIds: async (_c: string, ids: string[]) => new Set(ids.filter((i) => s.own.has(i))),
  saveProof: async (a: { donationIds: string[] }) => (s.saved.push({ donationIds: a.donationIds }), s.saveResult),
  countWaitingForProof: async () => 0,
  removeProof: async (a: { proofId: string }) => (s.removed.push(a.proofId), s.removeResult),
  awaitingFinishMessage: () => "Givezy is still issuing them. Nothing was removed.",
}));

const { GET } = await import("@/app/proofs/[id]/route");
const { addProof, removeProofDocument } = await import("@/app/charity-admin/[id]/donations/proof-actions");

const open = (id: string) =>
  GET(new NextRequest(`https://givezy.test/proofs/${id}`), { params: Promise.resolve({ id }) } as Parameters<typeof GET>[1]);

beforeEach(() => {
  s.user = { id: "u1" };
  s.password = false;
  s.visible = true;
  s.link = { url: "https://files.example/signed?token=x", charityId: CHARITY };
  s.audits = [];
  s.queried = [];
  s.refused = null;
  s.fileProblem = null;
  s.own = new Set([GIFT]);
  s.saveResult = { ok: true, proofId: ID };
  s.saved = [];
  s.removeResult = { ok: true, fileName: "slip.pdf" };
  s.removed = [];
  s.recorded = [];
});

describe("opening a proof document", () => {
  it("sends someone allowed to see it to a short-lived link, and logs the opening", async () => {
    const res = await open(ID);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://files.example/signed?token=x");
    expect(s.audits).toEqual([{ action: "gift_proof.viewed", entityId: ID }]);
  });

  it("sends a signed-out person, or one signed in with a password, to Sign in, and back here after", async () => {
    s.user = null;
    let res = await open(ID);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`https://givezy.test/login?next=${encodeURIComponent(`/proofs/${ID}`)}`);
    s.user = { id: "u1" };
    s.password = true;
    res = await open(ID);
    expect(res.headers.get("location")).toContain("/login?next=");
    expect(s.audits).toEqual([]);
  });

  it("says plainly it isn't available when the person may not see it, or the file is gone", async () => {
    s.visible = false;
    let res = await open(ID);
    expect(res.status).toBe(404);
    expect(await res.text()).toMatch(/isn't available/);
    s.visible = true;
    s.link = null;
    res = await open(ID);
    expect(res.status).toBe(404);
    expect(s.audits).toEqual([]);
  });

  it("refuses anything that isn't a real id before asking the database", async () => {
    for (const bad of ["------------------------------------", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "3f2a9c1e5b7d4e8f9a0b1c2d3e4f5a6b----", "not-an-id"]) {
      const res = await open(bad);
      expect(res.status).toBe(404);
    }
    expect(s.queried).toEqual([]);
  });
});

const form = (gifts: string[], file: File | null = new File(["%PDF-1.4"], "slip.pdf", { type: "application/pdf" })) => {
  const f = new FormData();
  if (file) f.set("proof", file);
  for (const g of gifts) f.append("gift", g);
  return f;
};

describe("adding proof", () => {
  it("saves the document for the charity's own gifts and shows what just happened", async () => {
    await expect(addProof(CHARITY, { ok: false }, form([GIFT]))).rejects.toThrow(`redirect:/charity-admin/${CHARITY}/donations/proof?done=act1`);
    expect(s.saved).toEqual([{ donationIds: [GIFT] }]);
    expect(s.recorded).toEqual(["proof_added"]);
  });

  it("refuses a role that may not record gifts, saving nothing", async () => {
    s.refused = "Your role doesn't include gifts recorded by hand. Nothing was changed.";
    expect(await addProof(CHARITY, { ok: false }, form([GIFT]))).toEqual({ ok: false, message: s.refused });
    expect(s.saved).toEqual([]);
  });

  it("names each problem (no file, a gift that isn't the charity's) and saves nothing", async () => {
    s.fileProblem = "Choose a file";
    const r = await addProof(CHARITY, { ok: false }, form(["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]));
    expect(r).toMatchObject({ ok: false, message: "Some things need fixing. No proof was added yet." });
    expect(r.fieldErrors?.proof).toBeTruthy();
    expect(r.fieldErrors?.gift).toMatch(/Refresh the page/);
    expect(s.saved).toEqual([]);
  });

  it("a made-up id among the gifts is refused, never looked up", async () => {
    const r = await addProof(CHARITY, { ok: false }, form([GIFT, "------------------------------------"]));
    expect(r).toMatchObject({ ok: false });
    expect(s.saved).toEqual([]);
  });

  it("when saving fails, says so and keeps the form for Try again", async () => {
    s.saveResult = { ok: false, message: "That didn't save, so no proof was added. Please try again." };
    expect(await addProof(CHARITY, { ok: false }, form([GIFT]))).toEqual({ ok: false, message: "That didn't save, so no proof was added. Please try again." });
    expect(s.recorded).toEqual([]);
  });
});

describe("removing proof", () => {
  it("removes it and shows what just happened", async () => {
    await expect(removeProofDocument(CHARITY, ID, { ok: false }, new FormData())).rejects.toThrow(/redirect:.*done=act1/);
    expect(s.removed).toEqual([ID]);
    expect(s.recorded).toEqual(["proof_removed"]);
  });

  it("refuses a made-up id without asking the store", async () => {
    expect(await removeProofDocument(CHARITY, "------------------------------------", { ok: false }, new FormData())).toEqual({ ok: false, message: "Nothing to remove." });
    expect(s.removed).toEqual([]);
  });

  it("says why it's kept: on a receipt, on a list waiting for Givezy, or already gone, and that nothing was removed", async () => {
    for (const [why, words] of [
      ["receipted", /on an s18A receipt.*Nothing was removed/],
      ["awaiting_sign_off", /approved.*Nothing was removed/],
      ["awaiting_finish", /Nothing was removed/],
      ["gone", /already been removed/],
    ] as const) {
      s.removeResult = { ok: false, why };
      expect(await removeProofDocument(CHARITY, ID, { ok: false }, new FormData())).toEqual({ ok: false, message: expect.stringMatching(words) });
    }
    expect(s.recorded).toEqual([]);
  });

  it("refuses a role that may not record gifts", async () => {
    s.refused = "Your role doesn't include gifts recorded by hand. Nothing was changed.";
    expect(await removeProofDocument(CHARITY, ID, { ok: false }, new FormData())).toEqual({ ok: false, message: s.refused });
    expect(s.removed).toEqual([]);
  });
});
