/**
 * "Stop news and messages from this charity" in the phone app (store-rules check, 04/12/2026): setNewsStopped saves the
 * same choice as the email stop link ("stop_link", keyed fingerprints, every address the person has used). Turn back
 * on removes only the donor's own stops (a checkout "No news or appeals" tick made before Stop comes back); Undo
 * (undoNewsChange) puts back exactly what one Stop or Turn back on changed, remembered in the audit log (code review
 * 04/12/2026). A note the charity made is never touched, and nothing that changes nothing says it did. No database
 * change: "stop_link" is an existing kind of opt-out.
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
let longestIn = 0;
/** Writes that succeed before the next one fails (null: none fail), for a change that is only partly saved. */
let writesLeft: number | null = null;
/** How old new audit entries are, for an Undo that is too late. */
let auditAgeMs = 0;
/** Runs just before the next write: someone else changing a row between the read and the write. */
let beforeWrite: (() => void) | null = null;
const col = (r: Row, c: string) => {
  const [name, key] = c.split("->>");
  return key ? (r[name] as Record<string, unknown> | undefined)?.[key] : r[name];
};

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let newestFirst = false;
  const rows = () => {
    const list = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    return newestFirst ? [...list].reverse() : list;
  };
  // A write answers with the rows it changed when asked to (.select()), as Supabase does.
  const attempt = () => {
    if (beforeWrite) {
      const f = beforeWrite;
      beforeWrite = null;
      f();
    }
    if (failWrite) return false;
    if (writesLeft !== null) {
      if (writesLeft <= 0) return false;
      writesLeft--;
    }
    return true;
  };
  const answer = (fn: () => Row[]) => {
    const p = { select: () => p, then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => (attempt() ? Promise.resolve({ data: fn().map((r) => ({ ...r })), error: null }) : Promise.resolve({ data: null, error: { message: "down" } })).then(ok, bad) };
    return p;
  };
  const write = (fn: () => Row[]): Record<string, unknown> => ({
    eq: (c: string, v: unknown) => (filters.push((r) => col(r, c) === v), write(fn)),
    in: (c: string, v: unknown[]) => ((longestIn = Math.max(longestIn, v.length)), filters.push((r) => v.includes(col(r, c))), write(fn)),
    ...answer(fn),
  });
  const b = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => col(r, c) === v), b),
    in: (c: string, v: unknown[]) => ((longestIn = Math.max(longestIn, v.length)), filters.push((r) => v.includes(col(r, c))), b),
    order: () => ((newestFirst = true), b),
    limit: () => b,
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data: rows().map((r) => ({ ...r })), error: null }).then(ok, bad),
    insert: async (row: Row) => {
      if (failAudit) return { error: { message: "audit down" } };
      const t = (tables[table] ??= []);
      t.push({ id: t.length + 1, created_at: new Date(Date.now() - auditAgeMs).toISOString(), ...row });
      return { error: null };
    },
    delete: () =>
      write(() => {
        const gone = rows();
        tables[table] = (tables[table] ?? []).filter((r) => !gone.includes(r));
        return gone;
      }),
    update: (patch: Row) =>
      write(() => {
        const hit = rows();
        hit.forEach((r) => Object.assign(r, patch));
        return hit;
      }),
    upsert: (list: Row[], opts: { onConflict: string; ignoreDuplicates?: boolean }) =>
      answer(() => {
        const keys = opts.onConflict.split(",");
        const t = (tables[table] ??= []);
        const out: Row[] = [];
        for (const row of list) {
          const had = t.find((r) => keys.every((k) => r[k] === row[k]));
          if (had && opts.ignoreDuplicates) continue;
          if (had) Object.assign(had, row);
          else t.push({ ...row });
          out.push(row);
        }
        return out;
      }),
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
const { NewsChangePartlySaved, newsOptOutsFor, newsStopsFor, setNewsStopped, undoNewsChange } = await import("@/lib/charity/news-opt-outs");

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
  longestIn = 0;
  writesLeft = null;
  auditAgeMs = 0;
  beforeWrite = null;
});

const sortRows = (list: Row[]) => [...list].sort((a, b) => String(a.charity_id) + String(a.email_hash) < String(b.charity_id) + String(b.email_hash) ? -1 : 1);
const copy = (list: Row[]) => list.map((r) => ({ ...r }));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Stop or Turn back on that changed something, and its Undo id. */
async function changed(stop: boolean, charityId = "c1") {
  const r = await setNewsStopped("u1", charityId, stop);
  if (r === "gone" || !r.changed || !r.undo) throw new Error(`expected a change, got ${JSON.stringify(r)}`);
  return r;
}

describe("stopping news and messages from one charity in the app", () => {
  it("saves a stop link under every address, keyed, for that charity only, and says so with an Undo id", async () => {
    const r = await changed(true);
    expect(r.stop).toBe("stop_link");
    expect(r.undo).toMatch(UUID);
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
    tables.charity_email_opt_outs = copy(before);
    const r = await changed(true);
    expect(r.stop).toBe("charity");
    expect(sortRows(tables.charity_email_opt_outs)).toEqual(sortRows([{ ...before[0], source: "stop_link" }, before[1]]));
    // Remembered first, by keyed fingerprint only.
    expect(tables.audit_log).toMatchObject([
      { actor_user_id: "u1", action: "app.news_stopped", entity_type: "charity", entity_id: "c1", details: { change: r.undo, checkout_ticks: [emailHash("donor@x.co")], added: [] } },
    ]);
    expect(await undoNewsChange("u1", "c1", r.undo!)).toEqual({ stop: "charity", changed: true, undo: null });
    expect(sortRows(tables.charity_email_opt_outs)).toEqual(sortRows(before));
    // Twice changes nothing, and says so: the Undo is now the newest change.
    expect(await undoNewsChange("u1", "c1", r.undo!)).toEqual({ stop: "charity", changed: false, undo: null, tooLate: true });
  });

  it("a tick alone: Stop, Undo, and the tick is back; Turn back on with no stop of their own changes nothing and says so", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }];
    expect(await newsStopsFor("u1")).toEqual({ c1: "checkout" });
    const r = await changed(true);
    expect(await undoNewsChange("u1", "c1", r.undo!)).toEqual({ stop: "checkout", changed: true, undo: null });
    expect(tables.charity_email_opt_outs).toEqual([{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }]);
    const audits = tables.audit_log.length;
    expect(await setNewsStopped("u1", "c1", false)).toEqual({ stop: "checkout", changed: false, undo: null });
    expect(tables.charity_email_opt_outs).toHaveLength(1);
    expect(tables.audit_log).toHaveLength(audits);
  });

  it("Stop then Turn back on (not Undo) brings a checkout tick back too", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }];
    await changed(true);
    expect((await changed(false)).stop).toBe("checkout");
    expect(tables.charity_email_opt_outs).toEqual([{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }]);
  });

  it("Turn back on then Undo puts back only the stops it removed: a checkout tick stays a tick", async () => {
    // The reviewer's case: an email stop link under one address, the checkout tick under the other.
    const before = [
      { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "stop_link" },
      { charity_id: "c1", ...storedEmailHash("work@x.co"), source: "checkout" },
    ];
    tables.charity_email_opt_outs = copy(before);
    const r = await changed(false);
    expect(r.stop).toBe("checkout");
    expect(tables.charity_email_opt_outs).toEqual([before[1]]);
    expect(await undoNewsChange("u1", "c1", r.undo!)).toEqual({ stop: "stop_link", changed: true, undo: null });
    expect(sortRows(tables.charity_email_opt_outs)).toEqual(sortRows(before));
  });

  it("Stop over a tick, Turn back on, then Undo: the stop comes back over the tick, as it was before Turn back on", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }];
    await changed(true);
    const afterStop = sortRows(copy(tables.charity_email_opt_outs));
    const r = await changed(false);
    await undoNewsChange("u1", "c1", r.undo!);
    expect(sortRows(tables.charity_email_opt_outs)).toEqual(afterStop);
  });

  it("Stop when already stopped (the list didn't load) changes nothing, offers no Undo, and so can't remove the earlier stop", async () => {
    const before = [
      { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "stop_link" },
      { charity_id: "c1", ...storedEmailHash("work@x.co"), source: "stop_link" },
    ];
    tables.charity_email_opt_outs = copy(before);
    expect(await setNewsStopped("u1", "c1", true)).toEqual({ stop: "stop_link", changed: false, undo: null });
    expect(tables.audit_log).toEqual([]);
    expect(tables.charity_email_opt_outs).toEqual(before);
  });

  it("Stop then Undo when one address was already stopped removes only the stop it added", async () => {
    const earlier = { charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "stop_link" };
    tables.charity_email_opt_outs = [{ ...earlier }];
    const r = await changed(true);
    expect(tables.charity_email_opt_outs).toHaveLength(2);
    expect(await undoNewsChange("u1", "c1", r.undo!)).toEqual({ stop: "stop_link", changed: true, undo: null });
    expect(tables.charity_email_opt_outs).toEqual([earlier]);
  });

  it("with only the charity's own note, Turn back on changes nothing and says so", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "charity" }];
    expect(await setNewsStopped("u1", "c1", false)).toEqual({ stop: "charity", changed: false, undo: null });
    expect(tables.charity_email_opt_outs).toHaveLength(1);
    expect(tables.audit_log).toEqual([]);
  });

  it("Undo of Turn back on never writes over a row made since (the charity's own note stays)", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "stop_link" }];
    const r = await changed(false);
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "charity" }];
    expect(await undoNewsChange("u1", "c1", r.undo!)).toEqual({ stop: "charity", changed: false, undo: null });
    expect(tables.charity_email_opt_outs).toEqual([{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "charity" }]);
  });

  it("an Undo id that isn't this person's, or isn't for this charity, changes nothing", async () => {
    const r = await changed(true);
    const after = copy(tables.charity_email_opt_outs);
    // (The test database gives every user the same addresses, so the second person "sees" the same stop.)
    expect(await undoNewsChange("u2", "c1", r.undo!)).toEqual({ stop: "stop_link", changed: false, undo: null });
    expect(await undoNewsChange("u1", "c2", r.undo!)).toEqual({ stop: null, changed: false, undo: null });
    expect(await undoNewsChange("u1", "c1", "00000000-0000-4000-8000-000000000000")).toEqual({ stop: "stop_link", changed: false, undo: null });
    expect(tables.charity_email_opt_outs).toEqual(after);
    expect(await undoNewsChange("u1", "nope", r.undo!)).toBe("gone");
  });

  it("a tick under the old plain fingerprint stays as it is beside the stop, and Undo removes only the stop", async () => {
    const tick = { charity_id: "c1", email_hash: plain("work@x.co"), email_hash_v: 1, source: "checkout" };
    tables.charity_email_opt_outs = [{ ...tick }];
    const r = await changed(true);
    expect(tables.charity_email_opt_outs).toContainEqual(tick);
    expect(tables.charity_email_opt_outs).toContainEqual({ charity_id: "c1", ...storedEmailHash("work@x.co"), source: "stop_link" });
    expect((await undoNewsChange("u1", "c1", r.undo!)) as { stop: unknown }).toMatchObject({ stop: "checkout" });
    expect(tables.charity_email_opt_outs).toEqual([tick]);
    // And Turn back on after a Stop does the same.
    await changed(true);
    expect((await changed(false)).stop).toBe("checkout");
    expect(tables.charity_email_opt_outs).toEqual([tick]);
  });

  it("an old stop under the plain fingerprint, removed by Turn back on, comes back keyed with Undo", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", email_hash: plain("work@x.co"), email_hash_v: 1, source: "stop_link" }];
    const r = await changed(false);
    expect(tables.charity_email_opt_outs).toEqual([]);
    expect(await undoNewsChange("u1", "c1", r.undo!)).toEqual({ stop: "stop_link", changed: true, undo: null });
    expect(tables.charity_email_opt_outs).toEqual([{ charity_id: "c1", ...storedEmailHash("work@x.co"), source: "stop_link" }]);
  });

  it("pressing twice changes nothing, and a stop made before the keyed change counts as already stopped", async () => {
    tables.charity_email_opt_outs = [{ charity_id: "c1", email_hash: plain("work@x.co"), email_hash_v: 1, source: "stop_link" }];
    await changed(true);
    expect(await setNewsStopped("u1", "c1", true)).toMatchObject({ changed: false, undo: null });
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
    expect((await changed(false)).stop).toBe("charity");
    expect(tables.charity_email_opt_outs.map((r) => [r.charity_id, r.source])).toEqual([
      ["c1", "charity"],
      ["c2", "stop_link"],
      ["c1", "stop_link"],
    ]);
    expect(tables.charity_email_opt_outs[2].email_hash).toBe(emailHash("someone.else@x.co"));
    expect(await newsStopsFor("u1")).toEqual({ c1: "charity", c2: "stop_link" });
  });

  it("a person with many addresses is looked up 100 addresses at a time, for Stop as for the list", async () => {
    addresses = Array.from({ length: 150 }, (_, i) => `a${i}@x.co`);
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("a140@x.co"), source: "checkout" }];
    const r = await changed(true);
    expect(longestIn).toBeLessThanOrEqual(200);
    expect(tables.charity_email_opt_outs).toHaveLength(150);
    await undoNewsChange("u1", "c1", r.undo!);
    expect(tables.charity_email_opt_outs).toEqual([{ charity_id: "c1", ...storedEmailHash("a140@x.co"), source: "checkout" }]);
  });

  it("works for a charity that is no longer approved; a charity no longer on Givezy is 'gone' and nothing changes", async () => {
    expect((await changed(true, "c9")).stop).toBe("stop_link");
    tables.charity_email_opt_outs = [];
    expect(await setNewsStopped("u1", "nope", true)).toBe("gone");
    expect(tables.charity_email_opt_outs).toEqual([]);
  });

  it("no address on record: nothing to stop; a failed first write throws as it is, a failure after one is 'partly saved'", async () => {
    addresses = [];
    expect(await setNewsStopped("u1", "c1", true)).toEqual({ stop: null, changed: false, undo: null });
    expect(tables.charity_email_opt_outs).toEqual([]);
    addresses = ["donor@x.co"];
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }];
    // The audit entry is written last, with what was actually saved: failing there is a partly saved change.
    failAudit = true;
    await expect(setNewsStopped("u1", "c1", true)).rejects.toBeInstanceOf(NewsChangePartlySaved);
    failAudit = false;
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "checkout" }];
    failWrite = true;
    await expect(setNewsStopped("u1", "c1", true)).rejects.toThrow("down");
    tables.charity_email_opt_outs = [{ charity_id: "c1", ...storedEmailHash("donor@x.co"), source: "stop_link" }];
    await expect(setNewsStopped("u1", "c1", false)).rejects.toThrow("down");
  });
});

describe("review of fca21c89 (04/12/2026)", () => {
  const tick = (email: string) => ({ charity_id: "c1", ...storedEmailHash(email), source: "checkout" });
  const stopRow = (email: string) => ({ charity_id: "c1", ...storedEmailHash(email), source: "stop_link" });

  it("an old Undo can't undo a newer stop: Stop, Turn back on, an email stop link, then the old Undo changes nothing", async () => {
    const a = await changed(true);
    await changed(false);
    tables.charity_email_opt_outs = [stopRow("donor@x.co")];
    const after = copy(tables.charity_email_opt_outs);
    expect(await undoNewsChange("u1", "c1", a.undo!)).toEqual({ stop: "stop_link", changed: false, undo: null, tooLate: true });
    expect(tables.charity_email_opt_outs).toEqual(after);
  });

  it("an old Undo can't undo a newer stop: Stop, Turn back on, Stop again, then the first Undo changes nothing", async () => {
    const a = await changed(true);
    await changed(false);
    await changed(true);
    const after = copy(tables.charity_email_opt_outs);
    expect(await undoNewsChange("u1", "c1", a.undo!)).toMatchObject({ changed: false, tooLate: true });
    expect(tables.charity_email_opt_outs).toEqual(after);
  });

  it("an Undo more than 15 minutes old changes nothing", async () => {
    auditAgeMs = 16 * 60_000;
    const a = await changed(true);
    expect(await undoNewsChange("u1", "c1", a.undo!)).toMatchObject({ stop: "stop_link", changed: false, tooLate: true });
    expect(tables.charity_email_opt_outs).toHaveLength(2);
  });

  it("Turn back on keeps every tick an app Stop turned into a stop since the last Turn back on (a new address's too)", async () => {
    addresses = ["donor@x.co"];
    tables.charity_email_opt_outs = [tick("donor@x.co")];
    await changed(true);
    // Later they give with a new address and tick "No news or appeals" there, then press Stop again.
    addresses = ["donor@x.co", "work@x.co"];
    tables.charity_email_opt_outs.push(tick("work@x.co"));
    await changed(true);
    expect((await changed(false)).stop).toBe("checkout");
    expect(sortRows(tables.charity_email_opt_outs)).toEqual(sortRows([tick("donor@x.co"), tick("work@x.co")]));
  });

  it("a tick from before the last Turn back on doesn't come back later", async () => {
    addresses = ["donor@x.co"];
    tables.charity_email_opt_outs = [tick("donor@x.co")];
    await changed(true);
    await changed(false);
    // The tick has gone since, and an email stop link stopped them again.
    tables.charity_email_opt_outs = [stopRow("donor@x.co")];
    expect(await changed(false)).toMatchObject({ stop: null, changed: true });
    expect(tables.charity_email_opt_outs).toEqual([]);
  });

  it("Stop never writes over a row made a moment earlier, and records only what it actually wrote", async () => {
    tables.charity_email_opt_outs = [tick("donor@x.co")];
    beforeWrite = () => {
      // Between the read and the write, the charity records its own note under both addresses.
      tables.charity_email_opt_outs[0].source = "charity";
      tables.charity_email_opt_outs.push({ charity_id: "c1", ...storedEmailHash("work@x.co"), source: "charity" });
    };
    expect(await setNewsStopped("u1", "c1", true)).toEqual({ stop: "charity", changed: false, undo: null });
    expect(tables.charity_email_opt_outs.map((r) => r.source)).toEqual(["charity", "charity"]);
    expect(tables.audit_log).toEqual([]);
  });

  it("a change that fails after its first write says it was partly saved, never 'nothing was changed'", async () => {
    tables.charity_email_opt_outs = [tick("donor@x.co")];
    await changed(true);
    // Turn back on: the tick goes back (first write), then removing the other stop fails.
    writesLeft = 1;
    await expect(setNewsStopped("u1", "c1", false)).rejects.toBeInstanceOf(NewsChangePartlySaved);
    expect(tables.charity_email_opt_outs).toContainEqual(tick("donor@x.co"));
    // Stop: the new stop is added, then turning the tick into a stop fails.
    writesLeft = null;
    tables.charity_email_opt_outs = [tick("donor@x.co")];
    writesLeft = 1;
    await expect(setNewsStopped("u1", "c1", true)).rejects.toBeInstanceOf(NewsChangePartlySaved);
  });

  it("Turn back on records the ticks it put back by keyed fingerprint", async () => {
    tables.charity_email_opt_outs = [tick("donor@x.co")];
    await changed(true);
    await changed(false);
    expect(tables.audit_log.at(-1)).toMatchObject({ action: "app.news_restarted", details: { to_ticks: [emailHash("donor@x.co")], removed: [emailHash("work@x.co")] } });
  });
});
