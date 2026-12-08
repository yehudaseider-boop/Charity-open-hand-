/**
 * Review 08/12/2026: an invitation's contact email was stored as typed, so " Ann@Charity.org " didn't match "ann@charity.org"
 * exactly. It is now kept trimmed and in lower case when the invitation is made.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const inserted = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ insert: async (row: Record<string, unknown>) => { inserted.push(row); return { error: null }; } }),
  }),
}));

import { createInvite } from "@/lib/charity/invites";

describe("charity invitation email", () => {
  it("is stored trimmed and in lower case", async () => {
    await createInvite("Meals for All", "  Ann.Smith@Charity.ORG ", "admin-1");
    expect(inserted[0]).toMatchObject({ contact_email: "ann.smith@charity.org", charity_name: "Meals for All", invited_by: "admin-1" });
  });
});
