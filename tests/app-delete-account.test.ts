/**
 * The app's side of deleting your own account (25/11/2026): the calls, how each answer reads, when the button is ready,
 * and what this phone forgets. The screen itself is checked by eye (see docs/decisions.md); these are its pure parts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkDeletion, deleteReady, mayDeleteAs, phoneKeysFor, REFUSED_AFTER_PRESS, REFUSED_AT_CHECK, requestDeletion, stageAfterRefusal } from "../apps/mobile/src/lib/delete-account";
import { DELETE_MESSAGES, type DeleteCode } from "@/lib/delete-account";

const site = "https://givezy.example/";
const sender = (reply: { status: number; json: unknown } | Error) => {
  const seen: { method: string; url: string; token: string; body?: unknown }[] = [];
  return {
    seen,
    send: async (method: "GET" | "POST", url: string, token: string, body?: unknown) => {
      seen.push({ method, url, token, body });
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
};

describe("the check before anything is typed", () => {
  it("asks our own server with the person's token, and reads 'ok' with whether to sign in again", async () => {
    const s = sender({ status: 200, json: { ok: true, signInAgain: true } });
    expect(await checkDeletion(site, "tok", s.send)).toEqual({ kind: "ok", signInAgain: true });
    expect(s.seen).toEqual([{ method: "GET", url: "https://givezy.example/api/app/delete-account", token: "tok", body: undefined }]);
    expect(await checkDeletion(site, "tok", sender({ status: 200, json: { ok: true } }).send)).toEqual({ kind: "ok", signInAgain: false });
  });

  it("shows a refusal up front, in the server's plain words", async () => {
    const r = await checkDeletion(site, "tok", sender({ status: 409, json: { ok: false, code: "manager", message: "x" } }).send);
    expect(r).toEqual({ kind: "refused", code: "manager", message: REFUSED_AT_CHECK.manager });
  });

  it("a manager or admin refused before anything was pressed is told plainly that nothing was deleted (04/12/2026)", async () => {
    for (const code of ["manager", "platform_admin"] as const) {
      const r = await checkDeletion(site, "tok", sender({ status: 409, json: { ok: false, code } }).send);
      const m = r.kind === "refused" ? r.message : "";
      expect(m).toMatch(/Nothing was deleted\./);
      expect(m).not.toMatch(/already started|part of your data/);
      expect(m).toMatch(/contact us/);
    }
  });

  it("other refusals at the check keep the shared words", async () => {
    const r = await checkDeletion(site, "tok", sender({ status: 409, json: { ok: false, code: "request_open" } }).send);
    expect(r).toEqual({ kind: "refused", code: "request_open", message: DELETE_MESSAGES.request_open });
  });

  it("an ended sign-in is not a refusal: the person signs in again", async () => {
    expect(await checkDeletion(site, "tok", sender({ status: 401, json: { ok: false, message: "Please sign in again." } }).send)).toEqual({ kind: "ok", signInAgain: true });
  });

  it("offline or a busy server: says nothing was deleted, and which side is the problem", async () => {
    const offline = await checkDeletion(site, "tok", sender(new Error("Network request failed")).send);
    expect(offline).toMatchObject({ kind: "no_answer" });
    expect((offline as { message: string }).message).toMatch(/connection/i);
    expect((offline as { message: string }).message).toMatch(/Nothing was deleted/);
    const busy = await checkDeletion(site, "tok", sender({ status: 503, json: null }).send);
    expect((busy as { message: string }).message).toMatch(/isn't answering properly/);
  });
});

describe("deleting", () => {
  it("sends exactly what was typed, to our server only", async () => {
    const s = sender({ status: 200, json: { ok: true } });
    expect(await requestDeletion(site, "tok", "delete", false, s.send)).toEqual({ kind: "done" });
    expect(s.seen[0]).toMatchObject({ method: "POST", url: "https://givezy.example/api/app/delete-account", token: "tok", body: { confirm: "delete" } });
  });

  it("a refusal says what was and was not deleted", async () => {
    const o = await requestDeletion(site, "tok", "DELETE", false, sender({ status: 502, json: { ok: false, code: "cancel_failed" } }).send);
    expect(o).toMatchObject({ kind: "refused", code: "cancel_failed" });
    expect(o.kind === "refused" && o.message).toMatch(/some of your monthly donations may already be stopped/);
  });

  it("an answer that is too old a sign-in goes to the fresh code step", async () => {
    expect((await requestDeletion(site, "tok", "DELETE", false, sender({ status: 401, json: { ok: false, code: "sign_in_again" } }).send)).kind).toBe("sign_in_again");
  });

  it("no answer keeps what was typed and says plainly that we can't tell yet, without hedging (04/12/2026)", async () => {
    const o = await requestDeletion(site, "tok", "DELETE", false, sender(new Error("timeout")).send);
    expect(o.kind).toBe("no_answer");
    const m = o.kind === "no_answer" ? o.message : "";
    expect(m).toMatch(/still here/);
    expect(m).toMatch(/can't tell whether your account was deleted/);
    expect(m).toMatch(/connection/);
    expect(m).not.toMatch(/that we know of/);
    const broken = await requestDeletion(site, "tok", "DELETE", false, sender({ status: 504, json: null }).send);
    const b = broken.kind === "no_answer" ? broken.message : "";
    expect(b).toMatch(/can't tell whether your account was deleted/);
    expect(b).not.toMatch(/that we know of|connection/);
  });

  it("a manager or admin refused after pressing Delete hears one case: the account is still there, and a person will check (04/12/2026)", async () => {
    for (const code of ["manager", "platform_admin"] as const) {
      const o = await requestDeletion(site, "tok", "DELETE", false, sender({ status: 409, json: { ok: false, code } }).send);
      expect(o).toEqual({ kind: "refused", code, message: REFUSED_AFTER_PRESS[code] });
      expect(REFUSED_AFTER_PRESS[code]).toMatch(/your account is still there/);
      expect(REFUSED_AFTER_PRESS[code]).not.toMatch(/If you had already started/);
    }
  });

  it("the app's own delete words have no exclamation marks", () => {
    for (const m of [...Object.values(REFUSED_AT_CHECK), ...Object.values(REFUSED_AFTER_PRESS)]) expect(m).not.toContain("!");
  });

  it("after an unanswered try, a dead sign-in means the account may already be gone", async () => {
    const o = await requestDeletion(site, "tok", "DELETE", true, sender({ status: 401, json: { ok: false, message: "Please sign in again." } }).send);
    expect(o.kind).toBe("maybe_done");
  });
});

describe("where the screen goes after a refusal", () => {
  it("a temporary refusal goes back to the confirm step (typed text kept, Try again), never the dead end", () => {
    for (const code of ["incomplete", "cancel_failed", "unavailable", "busy", "payment_in_progress", "confirm"] as DeleteCode[]) expect(stageAfterRefusal(code), code).toBe("confirm");
  });
  it("only a manager, a Givezy admin, an open request or the reviewer gets the dead-end card", () => {
    for (const code of ["manager", "platform_admin", "request_open", "reviewer"] as DeleteCode[]) expect(stageAfterRefusal(code), code).toBe("dead_end");
  });
  it("what the server really sends for a busy or half-finished try is decided from its code, via the outcome", async () => {
    for (const [status, code] of [[429, "busy"], [503, "unavailable"], [502, "cancel_failed"], [409, "payment_in_progress"], [500, "incomplete"]] as const) {
      const o = await requestDeletion(site, "tok", "DELETE", false, sender({ status, json: { ok: false, code } }).send);
      expect(o.kind).toBe("refused");
      expect(o.kind === "refused" && stageAfterRefusal(o.code)).toBe("confirm");
    }
    const manager = await requestDeletion(site, "tok", "DELETE", false, sender({ status: 409, json: { ok: false, code: "manager" } }).send);
    expect(manager.kind === "refused" && stageAfterRefusal(manager.code)).toBe("dead_end");
  });
});

describe("the button", () => {
  it("is ready only for DELETE or the person's own email, and never while it is running", () => {
    expect(deleteReady("DELETE", "a@example.com", false)).toBe(true);
    expect(deleteReady("a@example.com", "a@example.com", false)).toBe(true);
    expect(deleteReady("delete", "a@example.com", true)).toBe(false);
    expect(deleteReady("", "a@example.com", false)).toBe(false);
    expect(deleteReady("nope", null, false)).toBe(false);
    expect(deleteReady("", null, false)).toBe(false);
  });
});

describe("what the phone forgets", () => {
  it("only this person's own copies, never the shared slot or someone else's", () => {
    const keys = phoneKeysFor("user-1");
    expect(keys.length).toBeGreaterThan(4);
    for (const k of keys) {
      expect(k).toMatch(/^nediv-lev\.(.+\.u\.user-1|seen\.user-1)$/);
      expect(k).not.toContain("user-2");
    }
    expect(keys).toContain("nediv-lev.giving-goals.u.user-1");
    expect(keys).toContain("nediv-lev.income-log.u.user-1");
    expect(keys).toContain("nediv-lev.seen.user-1");
  });
});

describe("the set-aside copies are forgotten too (review 02/12/2026)", () => {
  it("includes the goals and income log kept aside after an unreadable record", () => {
    const keys = phoneKeysFor("user-1");
    expect(keys).toContain("nediv-lev.giving-goals.set-aside.u.user-1");
    expect(keys).toContain("nediv-lev.income-log.set-aside.u.user-1");
  });

  it("covers every store in the app that keeps a set-aside copy", () => {
    const dir = "apps/mobile/src/lib";
    const keys = phoneKeysFor("user-1");
    let found = 0;
    for (const f of readdirSync(dir)) {
      const src = readFileSync(`${dir}/${f}`, "utf8");
      const key = /const KEY = "([^"]+)";/.exec(src)?.[1];
      if (!key || !src.includes("const BACKUP_KEY = `${KEY}.set-aside`;")) continue;
      found += 1;
      expect(keys, f).toContain(`${key}.u.user-1`);
      expect(keys, f).toContain(`${key}.set-aside.u.user-1`);
    }
    expect(found).toBeGreaterThanOrEqual(3);
  });
});

describe("who may delete their account in the app (review 30/11/2026)", () => {
  it("a person still to agree to the current Terms can delete, not only a fully signed-in one", () => {
    expect(mayDeleteAs("signed-in")).toBe(true);
    // Before this, the delete screen let them in but the token was refused, so they went round in a loop.
    expect(mayDeleteAs("agreeing")).toBe(true);
  });
  it("never signed out, still loading, or in the sample preview", () => {
    for (const s of ["signed-out", "loading", "preview"]) expect(mayDeleteAs(s)).toBe(false);
  });
});
