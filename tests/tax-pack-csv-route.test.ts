/**
 * Review 08/12/2026: the tax pack spreadsheet checked who is signed in outside its error handling, so a database blip
 * while reading the account showed a bare error page. Now it gets the plain message, and someone not signed in is still
 * sent to sign in (Next's own redirect is passed on, not caught).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { redirect } from "next/navigation";

vi.mock("server-only", () => ({}));
const s = vi.hoisted(() => ({ viewer: "ok" as "ok" | "signed_out" | "db_down", loads: 0 }));
vi.mock("@/lib/auth", () => ({
  requireViewer: async (next: string) => {
    if (s.viewer === "db_down") throw new Error("could not read the profile");
    if (s.viewer === "signed_out") redirect(`/login?next=${encodeURIComponent(next)}`);
    return { userId: "u1" };
  },
}));
vi.mock("@/lib/tax-pack/load", () => ({ loadTaxPack: async () => { s.loads++; return { lines: [] }; } }));

import { GET } from "@/app/account/tax-pack/[year]/csv/route";

const call = () => GET(new Request("http://localhost/account/tax-pack/2027/csv"), { params: Promise.resolve({ year: "2027" }) } as never);

beforeEach(() => {
  s.viewer = "ok";
  s.loads = 0;
});

describe("tax pack spreadsheet", () => {
  it("a database blip while checking the account gets the plain message", async () => {
    s.viewer = "db_down";
    const res = await call();
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("We couldn't make your tax pack spreadsheet just now");
    expect(s.loads).toBe(0);
  });

  it("someone not signed in is still sent to sign in", async () => {
    s.viewer = "signed_out";
    const thrown = await call().then(() => null, (e: { digest?: string }) => e);
    expect(String(thrown?.digest ?? "")).toMatch(/^NEXT_REDIRECT;.*\/login\?next=/);
  });

  it("a signed-in donor gets the spreadsheet", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
  });
});
