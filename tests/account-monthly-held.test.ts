/**
 * A monthly donation Givezy holds for a disputed payment (Yehuda, 07/12/2026): the server refuses to resume it (the
 * database's set_my_recurring_status), and the account page is sent back with "held" so it says why, instead of
 * "try again". Pause and cancel are unaffected. The database is a stand-in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const redirected: string[] = [];
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirected.push(to);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ requireViewer: async () => ({ userId: "u1" }) }));
let refusal: string | null = null;
const calls: { status: string }[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (_name: string, args: { p_status: string }) => {
      calls.push({ status: args.p_status });
      return { error: refusal ? { message: refusal } : null };
    },
  }),
}));

const { changeMonthly } = await import("@/app/account/monthly/actions");
const ID = "6f52c335-dd9e-4ee2-8843-7eee93fceb76";
const HELD = "This monthly donation is paused while a payment on it is looked into. Givezy will be in touch.";

async function press(status: string) {
  redirected.length = 0;
  const fd = new FormData();
  fd.set("id", ID);
  fd.set("status", status);
  await changeMonthly(fd).catch((e: Error) => {
    if (e.message !== "NEXT_REDIRECT") throw e;
  });
  return redirected[0];
}

beforeEach(() => {
  refusal = null;
  calls.length = 0;
});

describe("resuming a monthly donation Givezy holds", () => {
  it("is refused by the server, and the page says why", async () => {
    refusal = HELD;
    expect(await press("active")).toBe(`/account?monthly=held&m=${ID}`);
    expect(calls).toEqual([{ status: "active" }]);
  });
  it("any other refusal is still the plain 'try again'", async () => {
    refusal = "something else went wrong";
    expect(await press("active")).toBe("/account?monthly=error");
  });
  it("cancelling goes through as before", async () => {
    expect(await press("cancelled")).toBe(`/account?monthly=cancelled&m=${ID}`);
  });
});
