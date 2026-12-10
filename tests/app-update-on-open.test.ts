/** The app takes a newer version while its opening screen is up, never for longer than allowed (10/12/2026). */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { downloadForNextTime, updateOnOpen, type UpdateCalls } from "../apps/mobile/src/lib/update-on-open";

const later = <T,>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));
function api(o: { available?: boolean; isNew?: boolean; checkMs?: number; fetchMs?: number; fail?: "check" | "fetch" | "reload" } = {}) {
  const log: string[] = [];
  const calls: UpdateCalls = {
    check: async () => {
      log.push("check");
      if (o.fail === "check") throw new Error("offline");
      return later(o.checkMs ?? 0, { isAvailable: o.available ?? true });
    },
    fetch: async () => {
      log.push("fetch");
      if (o.fail === "fetch") throw new Error("download failed");
      return later(o.fetchMs ?? 0, { isNew: o.isNew ?? true });
    },
    reload: async () => {
      log.push("reload");
      if (o.fail === "reload") throw new Error("refused");
    },
  };
  return { calls, log };
}

describe("updateOnOpen", () => {
  it("starts again on a newer version that comes in quickly", async () => {
    const { calls, log } = api();
    expect(await updateOnOpen(calls, { openedByLink: false })).toBe("started-again");
    expect(log).toEqual(["check", "fetch", "reload"]);
  });

  it("opens straight away when there is nothing newer", async () => {
    const { calls, log } = api({ available: false });
    expect(await updateOnOpen(calls, { openedByLink: false })).toBe("up-to-date");
    expect(log).toEqual(["check"]);
  });

  it("never starts again when opened by a link, but still downloads for next time", async () => {
    const { calls, log } = api();
    expect(await updateOnOpen(calls, { openedByLink: true })).toBe("kept-for-link");
    expect(log).toEqual(["check", "fetch"]);
  });

  it("opens on what it has once the time is up, on a slow check or a slow download", async () => {
    let r = api({ checkMs: 200 });
    expect(await updateOnOpen(r.calls, { openedByLink: false, waitMs: 50 })).toBe("next-time");
    expect(r.log).toEqual(["check"]);
    r = api({ fetchMs: 200 });
    const started = Date.now();
    expect(await updateOnOpen(r.calls, { openedByLink: false, waitMs: 50 })).toBe("next-time");
    expect(Date.now() - started).toBeLessThan(150);
    expect(r.log).toEqual(["check", "fetch"]);
  });

  it("opens on what it has when anything goes wrong", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    for (const fail of ["check", "fetch", "reload"] as const) {
      expect(await updateOnOpen(api({ fail }).calls, { openedByLink: false })).toBe("next-time");
    }
    expect(await updateOnOpen(api({ fail: "fetch" }).calls, { openedByLink: true })).toBe("kept-for-link");
    await later(10, null);
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("doesn't start again when the download turns out to be the version it has", async () => {
    const { calls, log } = api({ isNew: false });
    expect(await updateOnOpen(calls, { openedByLink: false })).toBe("up-to-date");
    expect(log).toEqual(["check", "fetch"]);
  });
});

describe("downloadForNextTime", () => {
  it("downloads only when there is something newer, and never throws", async () => {
    let r = api({ available: false });
    await downloadForNextTime(r.calls);
    expect(r.log).toEqual(["check"]);
    r = api();
    await downloadForNextTime(r.calls);
    expect(r.log).toEqual(["check", "fetch"]);
    await expect(downloadForNextTime(api({ fail: "check" }).calls)).resolves.toBeUndefined();
  });
});

describe("the app's opening screen", () => {
  it("waits for the version check as well as the fonts", () => {
    const layout = readFileSync(path.resolve(import.meta.dirname, "../apps/mobile/src/app/_layout.tsx"), "utf8");
    expect(layout).toMatch(/const fresh = useFreshUpdate\(\);/);
    expect(layout).toMatch(/const loaded = \(fontsLoaded \|\| Boolean\(fontError\)\) && fresh;/);
  });
});

describe("the opening screen's limits", () => {
  it("is shown after a hard limit whatever happens, and asks the phone about links only briefly", async () => {
    const { OPEN_HARD_LIMIT_MS, OPEN_WAIT_MS, LINK_ASK_MS, within } = await import("../apps/mobile/src/lib/update-on-open");
    expect(OPEN_HARD_LIMIT_MS).toBeGreaterThan(OPEN_WAIT_MS + LINK_ASK_MS);
    expect(await within(new Promise(() => undefined), 20)).toBe("late");
    const hook = readFileSync(path.resolve(import.meta.dirname, "../apps/mobile/src/lib/fresh-update.ts"), "utf8");
    expect(hook).toMatch(/setTimeout\(show, OPEN_HARD_LIMIT_MS\)/);
    expect(hook).toMatch(/within\(Linking\.getInitialURL\(\), LINK_ASK_MS\)/);
    expect(hook).toMatch(/Platform\.OS !== "web"/);
  });
});
