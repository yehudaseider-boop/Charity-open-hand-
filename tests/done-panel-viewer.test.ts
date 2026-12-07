/**
 * The done panel after "contact person saved" is read with the service role, so it must not show a team viewer the
 * contact's email address (Yehuda 07/12/2026: viewers don't see the charity's contact details). The rest of the team
 * still sees it.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "@/lib/charity/permissions";

vi.mock("server-only", () => ({}));
vi.mock("@/app/charity-admin/[id]/undo-action", () => ({ undoCharityAction: async () => ({}) }));
let role: Role | null = "viewer";
vi.mock("@/lib/charity/team", () => ({ viewerRole: async () => role }));
let row: { id: string; kind: string; details: Record<string, unknown>; undone_at: null; undo: null } = {
  id: "a1",
  kind: "contact_saved",
  details: { email: "thandi@meals.org.za" },
  undone_at: null,
  undo: null,
};
vi.mock("@/lib/charity/charity-actions", () => ({ loadAction: async () => ({ ...row, created_at: new Date().toISOString() }), undoFailureText: () => "" }));

const { DonePanel } = await import("@/components/done-panel");

const panel = async () =>
  renderToStaticMarkup(
    (await DonePanel({ charity: { id: "c1", slug: "meals", status: "approved" }, sp: { done: "a1" }, here: "/charity-admin/c1/application?step=contact" }))!,
  );

beforeEach(() => {
  role = "viewer";
  row = { id: "a1", kind: "contact_saved", details: { email: "thandi@meals.org.za" }, undone_at: null, undo: null };
});

describe("the contact-saved done panel", () => {
  it("doesn't name the contact's email for a viewer", async () => {
    const html = await panel();
    expect(html).toContain("Your contact person is saved. We&#x27;ll email them about your charity.");
    expect(html).not.toContain("thandi@meals.org.za");
  });

  it.each(["owner", "admin", "finance", "fundraiser"] as Role[])("names it for the %s", async (r) => {
    role = r;
    expect(await panel()).toContain("thandi@meals.org.za");
  });

  it("doesn't name it for someone with no role", async () => {
    role = null;
    expect(await panel()).not.toContain("thandi@meals.org.za");
  });
});

describe("the thank-you done panels on Donors: where replies go", () => {
  const thanks = (r: Role | null, kind: "donor_thanked" | "donors_thanked") => {
    role = r;
    row = {
      id: "a1",
      kind,
      details: kind === "donor_thanked" ? { name: "Sarah Cohen", replyTo: "office@meals.org.za" } : { sent: 2, sentNames: "Sarah and Sipho", replyTo: "office@meals.org.za" },
      undone_at: null,
      undo: null,
    };
  };
  const donors = async () =>
    renderToStaticMarkup((await DonePanel({ charity: { id: "c1", slug: "meals", status: "approved" }, sp: { done: "a1" }, here: "/charity-admin/c1/donors" }))!);

  it.each(["donor_thanked", "donors_thanked"] as const)("%s: a viewer is told replies go to the charity's contact email, not the address", async (kind) => {
    thanks("viewer", kind);
    const html = await donors();
    expect(html).toContain("If they reply, it goes to your charity&#x27;s contact email.");
    expect(html).not.toContain("office@meals.org.za");
  });

  it.each(["donor_thanked", "donors_thanked"] as const)("%s: the rest of the team sees the address", async (kind) => {
    for (const r of ["owner", "admin", "finance", "fundraiser"] as Role[]) {
      thanks(r, kind);
      expect([r, await donors()]).toEqual([r, expect.stringContaining("If they reply, it goes to office@meals.org.za.")]);
    }
  });
});
