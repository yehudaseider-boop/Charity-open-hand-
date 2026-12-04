/**
 * "Stop news and messages from this charity" in the phone app (store-rules check, 04/12/2026): setNewsStopped saves the
 * same choice as the email stop link ("stop_link", keyed fingerprints, every address the person has used). Turn back
 * on and Undo put back the earlier state: a checkout "No news or appeals" tick made before Stop comes back (remembered in
 * the audit log, code review 04/12/2026), a note the charity made is never touched. No database change: "stop_link" is
 * an existing kind of opt-out.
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
let failAudit = false;

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let newestFirst = false;
  const rows = () => {
    const list = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    return newestFirst ? [...list].reverse() : list;
  };
  const write = (fn: () => void) => ({
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), write(fn)),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), write(fn)),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
      if (failWrite) return Promise.resolve({ error: { message: "down" } }).then(ok, bad);
      fn();
      return Promise.resolve({ error: null }).then(ok, bad);
    },
  });
  const b = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
    order: () => ((newestFirst = true), b),
    limit: () => b,
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data: rows().map((r) => ({ ...r })), error: null }).then(ok, bad),
    insert: async (row: Row) => {
      if (failAudit) return { error: { message: "audit down" } };
      (tables[table] ??= []).push({ ...row });
      return { error: null };
    },
    delete: () =>
      write(() => {
        const gone = new Set(rows());
        tables[table] = (tables[table] ?? []).filter((r) => !gone.has(r));
      }),
    update: (patch: Row) => write(() => rows().forEach((r) => Object.assign(r, patch))),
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
const { newsOptOutsFor, newsStopsFor, setNewsStopped } = await import("@/lib/charity/news-opt-outs");

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", KEY);
  tables = {
    charities: [
      { id: "c1", status: "approved" },
      { id: "c2", status: "approved" },
      { id: "c9", status: "pending" },
    ],
    charity_email_opt_outs: [],
    audit_log: [],
  };
  addresses = ["donor@x.co", "work@x.co"];
  failWrite = false;
  failAudit = false;
});

const sortRows = (list: Row[]) => [...list].sort((a, b) => String(a.charity_id) + String(a.email_hash) < String(b.charity_id) + String(b.email_hash) ? -1 : 1);

describe("stopping news and messages from one charity in the app", () => {
  it("saves a stop link under every address, keyed, for that charity only, and says so", async () => {
    expect(await setNewsStopped("u1", "c1", true)).toBe("stop_link");
    expect(tables.charity_email_opt_outs).toEqual([
      { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "stop_link" },
      { charity_id: "c1", ...storedEmailHash("work@x.co"), source: "stop_link" },
    ]);
    expect(await newsOptOutsFor("u1")).toEqual(["c1"]);
    expect(await newsStopsFor("u1")).toEqual({ c1: "stop_link" });
  });

  it("Stop then Undo puts back exactly what was there: a checkout tick survives, the charity's note is never touched", async () => {
    const before = [
      { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" },
      { charity_id: "c1", ...storedEmailHash("work@x.co"), source: "charity" },
    ];
    tables.charity_email_opt_outs = before.map((r) => ({ ...r }));
    expect(await setNewsStopped("u1", "c1", true)).toBe("charity");
    expect(sortRows(tables.charity_email_opt_outs)).toEqual(sortRows([{ ...before[0], source: "stop_link" }, before[1]]));
    // Remembered first, by keyed fingerprint only.
    expect(tables.audit_log).toEqual([
      { actor_user_id: "u1", action: "app.news_stopped", entity_type: "charity", entity_id: "c1", details: { checkout_ticks: [emailHash("donor@x.co")] } },
    ]);
    expect(await setNewsStopped("u1", "c1", false)).toBe("charity");
    expect(sortRows(tables.charity_email_opt_outs)).toEqual(sortRows(before));
  });

  it("a tick alone: Stop, Undo, and the tick is back (news and appeals stay off, thank-yous come)", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }];
    expect(await newsStopsFor("u1")).toEqual({ c1: "checkout" });
    expect(await setNewsStopped("u1", "c1", true)).toBe("stop_link");
    expect(await setNewsStopped("u1", "c1", false)).toBe("checkout");
    expect(tables.charity_email_opt_outs).toEqual([{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }]);
    // Turn back on when nothing of the donor's own is stopped changes nothing: the tick stays.
    expect(await setNewsStopped("u1", "c1", false)).toBe("checkout");
    expect(tables.charity_email_opt_outs).toHaveLength(1);
  });

  it("a tick under the old plain fingerprint stays as it is beside the stop, and Undo removes only the stop", async () => {
    const tick = { charity_id: "c1", email_hash: plain("work@x.co"), email_hash_v: 1, source: "checkout" };
    tables.charity_email_opt_outs = [{ ...tick }];
    await setNewsStopped("u1", "c1", true);
    expect(tables.charity_email_opt_outs).toContainEqual(tick);
    expect(tables.charity_email_opt_outs).toContainEqual({ charity_id: "c1", ...storedEmailHash("work@x.co"), source: "stop_link" });
    expect(await setNewsStopped("u1", "c1", false)).toBe("checkout");
    expect(tables.charity_email_opt_outs).toEqual([tick]);
  });

  it("pressing twice changes nothing, and a stop made before the keyed change counts as already stopped", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", email_hash: plain("work@x.co"), email_hash_v: 1, source: "stop_link" }];
    await setNewsStopped("u1", "c1", true);
    await setNewsStopped("u1", "c1", true);
    expect(tables.charity_email_opt_outs).toHaveLength(2);
    expect(tables.charity_email_opt_outs).toContainEqual({ charity_id: "c1", email_hash: emailHash("donor@x.co"), email_hash_v: 2, source: "stop_link" });
    expect(tables.audit_log).toHaveLength(1);
  });

  it("Turn back on removes the donor's own stops (email links too) for that charity only, never another charity's or another person's", async () => {
    tables.charity_email_opt_outs = [
      { charity_id: "c1", ...storedEmailHash("work@x.co"), source: "stop_link" },
      { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "charity" },
      { charity_id: "c2", ...storedEmailHash("donor@x.co"), source: "stop_link" },
      { charity_id: "c1", ...storedEmailHash("someone.else@x.co"), source: "stop_link" },
    ];
    expect(await setNewsStopped("u1", "c1", false)).toBe("charity");
    expect(tables.charity_email_opt_outs.map((r) => [r.charity_id, r.source])).toEqual([
      ["c1", "charity"],
      ["c2", "stop_link"],
      ["c1", "stop_link"],
    ]);
    expect(tables.charity_email_opt_outs[2].email_hash).toBe(emailHash("someone.else@x.co"));
    expect(await newsStopsFor("u1")).toEqual({ c1: "charity", c2: "stop_link" });
  });

  it("works for a charity that is no longer approved; a charity no longer on Givezy is 'gone' and nothing changes", async () => {
    expect(await setNewsStopped("u1", "c9", true)).toBe("stop_link");
    tables.charity_email_opt_outs = [];
    expect(await setNewsStopped("u1", "nope", true)).toBe("gone");
    expect(tables.charity_email_opt_outs).toEqual([]);
  });

  it("no address on record: nothing to stop; a failed save or audit write throws, so the app says nothing was changed", async () => {
    addresses = [];
    expect(await setNewsStopped("u1", "c1", true)).toBeNull();
    expect(tables.charity_email_opt_outs).toEqual([]);
    addresses = ["donor@x.co"];
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }];
    failAudit = true;
    await expect(setNewsStopped("u1", "c1", true)).rejects.toThrow("audit");
    expect(tables.charity_email_opt_outs[0].source).toBe("checkout");
    failAudit = false;
    failWrite = true;
    await expect(setNewsStopped("u1", "c1", true)).rejects.toThrow("down");
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "stop_link" }];
    await expect(setNewsStopped("u1", "c1", false)).rejects.toThrow("down");
  });
});
