import { describe, expect, it, vi } from "vitest";
import { installLogScrub, scrubLogArgs, scrubText } from "@/lib/log-scrub";

// Shaped like the database client's error: an Error with code, details and hint on it.
class DbError extends Error {
  details: string; hint: string | null; code: string;
  constructor(c: { message: string; details: string; hint?: string; code: string }) {
    super(c.message); this.name = "PostgrestError"; this.details = c.details; this.hint = c.hint ?? null; this.code = c.code;
  }
}
const ROW = "Failing row contains (11, Lerato, Khumalo, lerato@example.com, 0821234567, 12 Oak Street, 1234).";

describe("keeping personal details out of the logs (data audit, 10/12/2026)", () => {
  it("drops a database error's details and hint, and keeps its code and message", () => {
    const e = new DbError({ message: 'new row for relation "donors" violates check constraint "donors_phone"', details: ROW, hint: "lerato@example.com", code: "23514" });
    const [out] = scrubLogArgs([e]) as [Record<string, unknown> & Error];
    expect(out.message).toBe(e.message);
    expect(out.code).toBe("23514");
    expect(out).not.toHaveProperty("details");
    expect(out).not.toHaveProperty("hint");
    expect(JSON.stringify({ ...out, stack: out.stack })).not.toMatch(/Lerato|lerato@|0821234567|Oak Street/);
    // The error the code still holds is untouched.
    expect(e.details).toBe(ROW);
  });

  it("drops details from a plain error object, also inside another object or list", () => {
    const out = JSON.stringify(scrubLogArgs(["[checkout]", { error: { code: "23505", message: "duplicate key", details: "Key (email)=(a@b.co) already exists." } }, [{ details: ROW }]]));
    expect(out).not.toMatch(/a@b\.co|Lerato/);
    expect(out).toContain("23505");
  });

  it("takes a row or key value out of a piece of text", () => {
    expect(scrubText(`insert failed: ${ROW}`)).toBe("insert failed: Failing row contains (hidden).");
    expect(scrubText("Key (email)=(a@b.co) already exists.")).toBe("Key (email)=(hidden) already exists.");
    expect(scrubText("Key (charity_id)=(5) is not present in table \"charities\".")).toBe('Key (charity_id)=(hidden) is not present in table "charities".');
    expect(scrubText("nothing personal here")).toBe("nothing personal here");
  });

  it("scrubs an error kept as the cause of another", () => {
    const outer = new Error("couldn't save the donor", { cause: new DbError({ message: "bad row", details: ROW, code: "23514" }) });
    const [out] = scrubLogArgs([outer]) as [Error & { cause: Record<string, unknown> }];
    expect(out.cause).not.toHaveProperty("details");
  });

  it("never throws or loops, whatever it is given", () => {
    const loop: Record<string, unknown> = { a: 1 }; loop.self = loop;
    const deep = { a: { b: { c: { d: { e: { f: ROW } } } } } };
    expect(() => scrubLogArgs([loop, deep, null, undefined, 5, Symbol("s"), new Date(0), () => 1, 10n])).not.toThrow();
    const hostile = new Proxy({}, { ownKeys: () => { throw new Error("boom"); } });
    expect(scrubLogArgs([hostile])).toEqual(["[hidden: it couldn't be checked for personal details]"]);
  });

  it("wraps console.error and console.warn once, and they still log", () => {
    const seen: unknown[][] = [];
    const fake = { error: (...a: unknown[]) => seen.push(a), warn: (...a: unknown[]) => seen.push(a), log: vi.fn() } as unknown as Console;
    installLogScrub(fake); installLogScrub(fake);
    fake.error("[x]", { details: ROW, code: "1" });
    fake.warn(ROW);
    expect(seen).toEqual([["[x]", { code: "1" }], ["Failing row contains (hidden)."]]);
  });

  it("never hands back the original error, even nested deep or seen twice (review 10/12/2026)", () => {
    const e = Object.assign(new Error("insert failed"), { details: "Failing row contains (Lerato, lerato@example.com)." });
    const deep = { a: { b: { c: { d: { e: { err: e } } } } } };
    const out = JSON.stringify(scrubLogArgs([e, deep, { again: e }]), (_k, v) => (v instanceof Error ? { ...v, message: v.message } : v));
    expect(out).not.toContain("lerato");
    expect(out).toContain("insert failed");
  });

  it("keeps the stack trace after a hidden row", () => {
    expect(scrubText("Failing row contains (Lerato, x).\n    at insert (db.ts:1)")).toBe("Failing row contains (hidden).\n    at insert (db.ts:1)");
  });

  it("hides only the odd value, not the rest of the line", () => {
    const bad = { get boom() { throw new Error("no"); } };
    const out = scrubLogArgs(["kept", bad]);
    expect(out[0]).toBe("kept");
    expect(String(out[1])).toMatch(/hidden/);
  });
});
