/**
 * A team viewer doesn't see the charity's uploaded documents (Yehuda, 07/12/2026: "Yes, hide them"). The website
 * holds this itself, so it works before and after migration 20261207000021: the application page shows a plain line
 * in place of the list, and /documents/<id> (the signed link) refuses a viewer even where the database still lets the
 * row through. The rest of the team, and Givezy, are as before.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DOCUMENTS_HIDDEN, type Role } from "@/lib/charity/permissions";

vi.mock("server-only", () => ({}));
const ID = "11111111-2222-3333-4444-555555555555";
const DOC = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
let role: Role | null = "viewer";
const audits: unknown[] = [];

vi.mock("@/lib/auth", () => ({
  requireViewer: async () => ({ userId: "u1" }),
  signedInWithPassword: async () => false,
}));
vi.mock("@/lib/audit", () => ({ logAudit: async (e: unknown) => void audits.push(e) }));
vi.mock("@/lib/charity/team", () => ({
  viewerRole: async () => role,
  isOwner: async () => role === "owner",
  viewerCan: async () => role === "owner" || role === "admin",
}));
vi.mock("@/components/done-panel", () => ({ DonePanel: () => null, formKey: () => "form" }));
vi.mock("@/app/charity-admin/[id]/application/actions", () => {
  const act = async () => ({});
  return { removeDocument: act, saveAddress: act, saveBank: act, saveContact: act, saveOrganisation: act, submitApplication: act, uploadDocument: act };
});
const NPO = { id: DOC, document_type: "npo_certificate", file_name: "npo-certificate-2026.pdf", storage_path: `${ID}/npo_certificate-1.pdf`, signed_on: null, uploaded_at: "2026-11-01T10:00:00Z" };
vi.mock("@/lib/charity/queries", () => ({
  loadCharityForManager: async () => {
    const details = role !== "viewer";
    return {
      charity: { id: ID, slug: "meals", status: "approved", name_en: "Meals", legal_name_en: "Meals NPC", s18a_reference: null },
      priv: { contact_set: true, bank_set: true },
      documents: details ? [NPO] : [],
      documentTypes: ["npo_certificate"],
      canBank: role === "owner" || role === "finance",
      canDetails: details,
      categoryIds: [],
    };
  },
}));

// The signed link: the database stand-in still lets a viewer read the row (as before the migration runs).
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { id: DOC, charity_id: ID, storage_path: NPO.storage_path }, error: null }) };
      return q;
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://files.test/signed" }, error: null }) }) },
  }),
}));

const { default: ApplicationPage } = await import("@/app/charity-admin/[id]/application/page");
const { GET } = await import("@/app/documents/[id]/route");

const page = async () => renderToStaticMarkup(await ApplicationPage({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve({}) } as never));
const open = () => GET(new Request(`https://x.test/documents/${DOC}`) as never, { params: Promise.resolve({ id: DOC }) } as never);

beforeEach(() => {
  role = "viewer";
  audits.length = 0;
});

describe("the application page's documents", () => {
  it("shows a viewer a plain line, not the list", async () => {
    const html = await page();
    expect(DOCUMENTS_HIDDEN).toBe("Viewers don't see your charity's documents. Ask your charity's owner if you need one.");
    expect(html).toContain("Viewers don&#x27;t see your charity&#x27;s documents. Ask your charity&#x27;s owner if you need one.");
    expect(html).not.toContain("npo-certificate-2026.pdf");
    expect(html).not.toContain("No documents uploaded yet.");
  });

  it.each(["owner", "admin", "finance", "fundraiser"] as Role[])("shows the %s the list", async (r) => {
    role = r;
    const html = await page();
    expect(html).toContain("npo-certificate-2026.pdf");
    expect(html).not.toContain("Viewers don&#x27;t see your charity&#x27;s documents");
  });
});

describe("opening a document (/documents/<id>)", () => {
  it("refuses a viewer, even where the database lets the row through, and logs nothing", async () => {
    const r = await open();
    expect(r.status).toBe(404);
    expect(audits).toEqual([]);
  });

  it("refuses someone with no role on the team", async () => {
    role = null;
    expect((await open()).status).toBe(404);
  });

  it.each(["owner", "admin", "finance", "fundraiser"] as Role[])("opens it for the %s, and logs it", async (r) => {
    role = r;
    const res = await open();
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://files.test/signed");
    expect(audits).toHaveLength(1);
  });
});
