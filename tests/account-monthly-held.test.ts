/**
 * A monthly donation Givezy holds for a disputed payment (Yehuda, 07/12/2026): the server refuses to resume it (the
 * database's set_my_recurring_status), and the account page is sent back with "held" so it says why, instead of
 * "try again". Whether it is held is read from the monthly donation (held_reason), never from the refusal's wording
 * (review 07/12/2026), so a reworded refusal still says "held". Pause and cancel are unaffected. The database is a
 * stand-in.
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
/** held_reason on the monthly donation; `heldAfterFirstRead`: Givezy holds it between the first read and the rpc. */
let heldReason: string | null = null;
let heldAfterFirstRead: string | null = null;
let readFails = false;
let reads = 0;
const calls: { status: string }[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            reads++;
            if (readFails) return { data: null, error: { message: "connection lost" } };
            const held = reads > 1 && heldAfterFirstRead ? heldAfterFirstRead : heldReason;
            return { data: { held_reason: held }, error: null };
          },
        }),
      }),
    }),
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
  heldReason = null;
  heldAfterFirstRead = null;
  readFails = false;
  reads = 0;
  calls.length = 0;
});

describe("resuming a monthly donation Givezy holds", () => {
  it("is not even asked of the database: the page says why", async () => {
    heldReason = "a payment was disputed";
    expect(await press("active")).toBe(`/account?monthly=held&m=${ID}`);
    expect(calls).toEqual([]);
  });
  it("held between the read and the database's refusal: still 'held', whatever the refusal's wording", async () => {
    heldAfterFirstRead = "a payment was disputed";
    refusal = "Some reworded refusal from the database.";
    expect(await press("active")).toBe(`/account?monthly=held&m=${ID}`);
    expect(calls).toEqual([{ status: "active" }]);
  });
  it("the hold can't be read: the database's own check still refuses, and the page says 'try again'", async () => {
    readFails = true;
    refusal = HELD;
    expect(await press("active")).toBe("/account?monthly=error");
  });
  it("not held: resumes as before", async () => {
    expect(await press("active")).toBe(`/account?monthly=resumed&m=${ID}`);
  });
  it("any other refusal is still the plain 'try again'", async () => {
    refusal = "something else went wrong";
    expect(await press("active")).toBe("/account?monthly=error");
  });
  it("pausing and cancelling don't read the hold", async () => {
    heldReason = "a payment was disputed";
    expect(await press("cancelled")).toBe(`/account?monthly=cancelled&m=${ID}`);
    expect(reads).toBe(0);
  });
  it("cancelling goes through as before", async () => {
    expect(await press("cancelled")).toBe(`/account?monthly=cancelled&m=${ID}`);
  });
});
