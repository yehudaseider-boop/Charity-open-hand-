/**
 * "Stop news and messages from this charity" in the phone app (store-rules check, 04/12/2026): setNewsStopped saves the
 * same choice as the email stop link ("stop_link", keyed fingerprints, every address the person has used), and Turn
 * back on removes only the donor's own stops, never a note the charity made. No database change: "stop_link" is an
 * existing kind of opt-out.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const KEY = Buffer.alloc(32, 3).toString("base64");
const plain = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let addresses: string[] = [];
let failWrite = false;

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
  const b = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data: rows().map((r) => ({ ...r })), error: null }).then(ok, bad),
    delete: () => {
      const del = {
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), del),
        in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), del),
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
          if (failWrite) return Promise.resolve({ error: { message: "down" } }).then(ok, bad);
          const gone = new Set(rows());
          tables[table] = (tables[table] ?? []).filter((r) => !gone.has(r));
          return Promise.resolve({ error: null }).then(ok, bad);
        },
      };
      return del;
    },
    upsert: async (list: Row[], opts: { onConflict: string }) => {
      if (failWrite) return { error: { message: "down" } };
      const keys = opts.onConflict.split(",");
      const t = (tables[table] ??= []);
      for (const row of list) {
        const had = t.find((r) => keys.every((k) => r[k] === row[k]));
        if (had) Object.assign(had, row);
        else t.push({ ...row });
      }
      return { error: null };
    },
  };
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: query,
    rpc: async (name: string) => (name === "user_email_addresses" ? { data: addresses, error: null } : { data: null, error: { message: `no ${name}` } }),
  }),
}));

const { emailHash, storedEmailHash } = await import("@/lib/email-fingerprint");
const { newsOptOutsFor, setNewsStopped } = await import("@/lib/charity/news-opt-outs");

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", KEY);
  tables = {
    charities: [
      { id: "c1", status: "approved" },
      { id: "c2", status: "approved" },
      { id: "c9", status: "pending" },
    ],
    charity_email_opt_outs: [],
  };
  addresses = ["donor@x.co", "work@x.co"];
  failWrite = false;
});

const optOuts = () => tables.charity_email_opt_outs.map((r) => ({ ...r })).sort((a, b) => String(a.charity_id + String(a.email_hash)).localeCompare(String(b.charity_id + String(b.email_hash))));

describe("stopping news and messages from one charity in the app", () => {
  it("saves a stop link under every address, keyed, for that charity only", async () => {
    expect(await setNewsStopped("u1", "c1", true)).toBe(true);
    expect(tables.charity_email_opt_outs).toEqual([
      { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "stop_link" },
      { charity_id: "c1", ...storedEmailHash("work@x.co"), source: "stop_link" },
    ]);
    expect(await newsOptOutsFor("u1")).toEqual(["c1"]);
  });

  it("is the same choice as the email stop link: a checkout tick becomes a stop, the charity's own note stays", async () => {
    tables.charity_email_opt_outs = [
      { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" },
      { charity_id: "c1", ...storedEmailHash("work@x.co"), source: "charity" },
    ];
    await setNewsStopped("u1", "c1", true);
    expect(optOuts()).toEqual(
      [
        { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "stop_link" },
        { charity_id: "c1", ...storedEmailHash("work@x.co"), source: "charity" },
      ].sort((a, b) => String(a.charity_id + a.email_hash).localeCompare(String(b.charity_id + b.email_hash))),
    );
  });

  it("pressing twice changes nothing, and a stop made before the keyed change counts as already stopped", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", email_hash: plain("work@x.co"), email_hash_v: 1, source: "stop_link" }];
    await setNewsStopped("u1", "c1", true);
    await setNewsStopped("u1", "c1", true);
    expect(tables.charity_email_opt_outs).toHaveLength(2);
    expect(tables.charity_email_opt_outs).toContainEqual({ charity_id: "c1", email_hash: emailHash("donor@x.co"), email_hash_v: 2, source: "stop_link" });
  });

  it("Turn back on (and Undo) removes the donor's own stops and ticks, never the charity's note or another charity's", async () => {
    tables.charity_email_opt_outs = [
      { charity_id: "c1", email_hash: plain("donor@x.co"), email_hash_v: 1, source: "checkout" },
      { charity_id: "c1", ...storedEmailHash("work@x.co"), source: "stop_link" },
      { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "charity" },
      { charity_id: "c2", ...storedEmailHash("donor@x.co"), source: "stop_link" },
      { charity_id: "c1", ...storedEmailHash("someone.else@x.co"), source: "stop_link" },
    ];
    expect(await setNewsStopped("u1", "c1", false)).toBe(true);
    expect(tables.charity_email_opt_outs.map((r) => [r.charity_id, r.source])).toEqual([
      ["c1", "charity"],
      ["c2", "stop_link"],
      ["c1", "stop_link"],
    ]);
    expect(tables.charity_email_opt_outs[2].email_hash).toBe(emailHash("someone.else@x.co"));
  });

  it("a charity that isn't listed (unknown or not approved) changes nothing", async () => {
    expect(await setNewsStopped("u1", "c9", true)).toBe(false);
    expect(await setNewsStopped("u1", "nope", true)).toBe(false);
    expect(tables.charity_email_opt_outs).toEqual([]);
  });

  it("a person with no address on record has nothing to stop; a failed save throws, so the app says nothing was changed", async () => {
    addresses = [];
    expect(await setNewsStopped("u1", "c1", true)).toBe(true);
    expect(tables.charity_email_opt_outs).toEqual([]);
    addresses = ["donor@x.co"];
    failWrite = true;
    await expect(setNewsStopped("u1", "c1", true)).rejects.toThrow("down");
    await expect(setNewsStopped("u1", "c1", false)).rejects.toThrow("down");
  });
});
