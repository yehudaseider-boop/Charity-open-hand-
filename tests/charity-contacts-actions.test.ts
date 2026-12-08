/**
 * The gates on importing a charity's own donor list: owner of an approved charity only, exactly the file that was
 * checked, and the confirmation ticked. Nothing reaches the store otherwise. Since 07/12/2026 (Yehuda, decision 11) a
 * real owner on the charity's team: a Givezy platform admin, who counts as owner elsewhere, is refused in plain words.
 * The real role check runs (src/lib/charity/team.ts), against a stand-in database.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
/** The person's place on the charity's team (null: not on it), and whether they are a Givezy platform admin. */
let teamRole: string | null = "owner";
let platformAdmin = false;
let status = "approved";
const stored: string[] = [];
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
const viewer = () => ({ userId: "u1", email: "admin@x.co", isPlatformAdmin: platformAdmin, managedCharityIds: ["c1"] });
vi.mock("@/lib/auth", () => ({ requireViewer: async () => viewer(), getViewer: async () => viewer(), claimedUserId: async () => "u1" }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({
          data: table === "charity_admins" ? (teamRole ? { role: teamRole } : null) : table === "profiles" ? { role: platformAdmin ? "platform_admin" : "donor" } : null,
          error: null,
        }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/charity/queries", () => ({ loadCharityForManager: async () => ({ charity: { id: "c1", name_en: "Meals Fund", status }, priv: null }) }));
vi.mock("@/lib/charity/charity-actions", () => ({ recordAction: async () => "a1" }));
vi.mock("@/lib/charity/donor-care", () => ({ listTags: async () => [] }));
vi.mock("@/lib/charity/contacts-store", () => ({
  contactEmails: async () => new Set<string>(),
  importContactsFile: async (a: { contacts: unknown[]; fileName: string }) => (stored.push(`import:${a.contacts.length}:${a.fileName}`), { ok: true, importId: "i1", contacts: a.contacts.length }),
  removeContactImport: async (_c: string, importId: string) => (stored.push(`remove:${importId}`), 3),
}));

const { checkContactImport, importContacts, removeContacts } = await import("@/app/charity-admin/[id]/donors/contact-actions");
const { fileFingerprint } = await import("@/lib/charity/recorded-gifts-store");
const { CONTACT_TEMPLATE_HEADINGS } = await import("@/lib/charity/contacts");

const text = `${CONTACT_TEMPLATE_HEADINGS.join(",")}\nSarah,Example,,sarah@example.co.za,0821234567,,,,,,,\n`;
const IMPORT_ID = "0f9a2c71-0b1d-4e5f-9a8b-123456789abc";
const form = (over: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ text, fingerprint: fileFingerprint(text), file_name: "donors.csv", confirm: "on", ...over })) f.set(k, v);
  return f;
};

beforeEach(() => {
  teamRole = "owner";
  platformAdmin = false;
  status = "approved";
  stored.length = 0;
});

describe("importing a charity's own donor list", () => {
  it("an admin who isn't the owner is refused at every step, and nothing reaches the store", async () => {
    teamRole = "admin";
    expect(await checkContactImport("c1", { state: "idle" }, form())).toEqual({ state: "refused", message: "Only your charity's owner can import donors. Nothing was imported." });
    expect(await importContacts("c1", { ok: false }, form())).toEqual({ ok: false, message: "Only your charity's owner can import donors. Nothing was imported." });
    expect(await removeContacts("c1", IMPORT_ID, { ok: false }, new FormData())).toEqual({ ok: false, message: "Only your charity's owner can remove imported donors. Nothing was removed." });
    expect(stored).toEqual([]);
  });

  it("a charity that isn't approved yet is refused", async () => {
    status = "pending_review";
    expect(await checkContactImport("c1", { state: "idle" }, form())).toMatchObject({ state: "refused", message: /once Givezy has approved/ });
    expect(await importContacts("c1", { ok: false }, form())).toMatchObject({ ok: false, message: /once Givezy has approved/ });
    expect(stored).toEqual([]);
  });

  it("a file that changed since it was checked is refused", async () => {
    expect(await importContacts("c1", { ok: false }, form({ fingerprint: "0".repeat(32) }))).toEqual({ ok: false, message: "The file changed since it was checked. Nothing was imported. Check it again first." });
    expect(stored).toEqual([]);
  });

  it("the confirmation not ticked gives the field error", async () => {
    const f = form();
    f.delete("confirm");
    expect(await importContacts("c1", { ok: false }, f)).toEqual({ ok: false, fieldErrors: { confirm: "Please confirm, so we know these people gave you their details" } });
    expect(stored).toEqual([]);
  });

  it("the owner of an approved charity, with the checked file and the box ticked, imports", async () => {
    expect(await checkContactImport("c1", { state: "idle" }, form())).toMatchObject({ state: "checked", good: 1, bad: 0, canImport: true });
    await expect(importContacts("c1", { ok: false }, form())).rejects.toThrow(/redirect:.*done=a1/);
    await expect(removeContacts("c1", IMPORT_ID, { ok: false }, new FormData())).rejects.toThrow(/redirect:.*done=a1/);
    expect(stored).toEqual(["import:1:donors.csv", `remove:${IMPORT_ID}`]);
  });

  it("a Givezy platform admin, who isn't on the charity's team, is refused in plain words at every step (07/12/2026)", async () => {
    teamRole = null;
    platformAdmin = true;
    const { GIVEZY_CANT_IMPORT } = await import("@/lib/charity/team");
    expect(GIVEZY_CANT_IMPORT).toBe(
      "Donor lists are imported or removed by the charity's own owner, because they confirm these people gave the charity their details. A Givezy admin can't do it for them. Nothing was changed.",
    );
    expect(await checkContactImport("c1", { state: "idle" }, form())).toEqual({ state: "refused", message: GIVEZY_CANT_IMPORT });
    expect(await importContacts("c1", { ok: false }, form())).toEqual({ ok: false, message: GIVEZY_CANT_IMPORT });
    expect(await removeContacts("c1", IMPORT_ID, { ok: false }, new FormData())).toEqual({ ok: false, message: GIVEZY_CANT_IMPORT });
    expect(stored).toEqual([]);
  });

  it("a Givezy platform admin who is also the charity's real owner may import", async () => {
    platformAdmin = true;
    await expect(importContacts("c1", { ok: false }, form())).rejects.toThrow(/redirect:.*done=a1/);
    expect(stored).toEqual(["import:1:donors.csv"]);
  });

  it("someone with no place on the team, and no Givezy role, gets the owner-only refusal", async () => {
    teamRole = null;
    expect(await importContacts("c1", { ok: false }, form())).toEqual({ ok: false, message: "Only your charity's owner can import donors. Nothing was imported." });
    expect(stored).toEqual([]);
  });
});
