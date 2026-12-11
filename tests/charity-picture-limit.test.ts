/**
 * Logo and cover uploads have a daily limit per charity (security test 11/12/2026): each old picture is kept for Undo,
 * so a script submitting the form in a loop would otherwise fill the public folder. Past the limit nothing is
 * stored, and the person is told plainly.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
let overLimit = false;
const limits: { bucket: string; keys: string[]; limit: number; minutes: number; options?: unknown }[] = [];
const stored: string[] = [];

vi.mock("@/lib/charity/team", () => ({ refusal: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock("@/lib/auth", () => ({ requireViewer: async () => ({ userId: "u1", email: "admin@x.co" }) }));
vi.mock("@/lib/audit", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/rate-limit", () => ({
  hitRateLimit: async (bucket: string, keys: string[], limit: number, minutes: number, options?: unknown) => (limits.push({ bucket, keys, limit, minutes, options }), overLimit),
}));
vi.mock("@/lib/charity/queries", () => ({ loadCharityForManager: async () => ({ charity: { id: "c1", slug: "meals", name_en: "Meals Fund", status: "approved", logo_path: null } }) }));
vi.mock("@/lib/charity/charity-actions", () => ({ recordAction: async () => "a1" }));
vi.mock("@/lib/charity/file-check", () => ({ isRealImage: async () => true }));
vi.mock("@/lib/charity/picture-copies", () => ({
  storePicture: async (_b: unknown, path: string) => (stored.push(path), { path }),
  removePicture: async () => {},
}));
vi.mock("@/lib/charity/emails", () => ({ notifyCharity: async () => {}, publicChangeEmail: () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ storage: { from: () => ({}) }, from: () => ({}) }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }) }),
}));

const { uploadImage } = await import("@/app/charity-admin/[id]/profile/actions");
const CHARITY = "11111111-1111-4111-8111-111111111111";
const form = () => {
  const f = new FormData();
  f.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], "logo.jpg", { type: "image/jpeg" }));
  return f;
};

beforeEach(() => {
  overLimit = false;
  limits.length = 0;
  stored.length = 0;
});

describe("logo and cover uploads", () => {
  it("count against one daily limit per charity", async () => {
    await uploadImage(CHARITY, "logo", { ok: true }, form()).catch(() => undefined);
    await uploadImage(CHARITY, "cover", { ok: true }, form()).catch(() => undefined);
    expect(limits).toEqual([
      { bucket: "charity-picture", keys: [`charity:${CHARITY}`], limit: 20, minutes: 24 * 60, options: { forgetRefused: true } },
      { bucket: "charity-picture", keys: [`charity:${CHARITY}`], limit: 20, minutes: 24 * 60, options: { forgetRefused: true } },
    ]);
    expect(stored).toHaveLength(2);
  });

  it("a file that isn't a picture isn't counted", async () => {
    const f = new FormData();
    f.set("file", new File(["hello"], "notes.txt", { type: "text/plain" }));
    await uploadImage(CHARITY, "logo", { ok: true }, f);
    expect(limits).toEqual([]);
  });

  it("past the limit, store nothing and say so plainly", async () => {
    overLimit = true;
    const r = await uploadImage(CHARITY, "logo", { ok: true }, form());
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("logo and cover image 20 times today, the most for one day. Nothing was uploaded") });
    expect(stored).toEqual([]);
  });
});
