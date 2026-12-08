// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keychain } from "./stubs/expo-secure-store";

// A shared phone (06/12/2026): the account provider with a stand-in for the sign-in service, so the sign-in events
// (a deliberate sign-out, a sign-in that ended, a restart, someone else signing in) can be sent by hand.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Session = { user: { id: string; email: string }; access_token: string };
const STORAGE_KEY = "sb-test-auth-token";
const fake = vi.hoisted(() => ({
  session: null as unknown,
  listener: null as null | ((event: string, s: unknown) => void),
  // The phone offline with an expired sign-in: Supabase's sign-out answers with an error and sends no SIGNED_OUT.
  signOutFails: false,
  // The service's own sign-out waiting behind a renewal that is still trying (offline): it answers when `finishSignOut` is called.
  signOutHangs: false,
  finishSignOut: null as null | (() => void),
  // Offline with a sign-in that needs renewing: the check keeps trying (about 30 seconds) until `answer` is called.
  slowCheck: false,
  answer: null as null | ((session: unknown) => void),
  checkDone: Promise.resolve() as Promise<unknown>,
  agreed: true,
}));

vi.mock("../apps/mobile/src/lib/supabase", () => {
  // Every query reads as empty, except agreeing to the Terms, which reads as done.
  const chain = (table: string): unknown =>
    new Proxy(
      {},
      {
        get(_t, prop) {
          // As on a real phone, every query waits behind a sign-in check that is still trying.
          if (prop === "then") return (ok: (v: unknown) => void) => void fake.checkDone.then(() => ok({ data: table === "consents" ? (fake.agreed ? [{ id: "c" }] : []) : [], error: null }));
          return () => chain(table);
        },
      },
    );
  return {
    supabase: {
      auth: {
        storageKey: "sb-test-auth-token",
        getSession: () =>
          fake.slowCheck
            ? (fake.answer
                ? fake.checkDone
                : (fake.checkDone = new Promise((ok) => (fake.answer = (session: unknown) => ok({ data: { session } })))))
            : Promise.resolve({ data: { session: fake.session } }),
        onAuthStateChange(cb: (event: string, s: unknown) => void) {
          fake.listener = cb;
          return { data: { subscription: { unsubscribe() {} } } };
        },
        async signOut() {
          if (fake.signOutHangs) await new Promise<void>((ok) => (fake.finishSignOut = ok));
          if (fake.signOutFails) return { error: new Error("offline") };
          fake.session = null;
          fake.listener?.("SIGNED_OUT", null);
          return { error: null };
        },
      },
      from: (table: string) => chain(table),
      rpc: async () => ({ data: null, error: null }),
    },
  };
});
vi.mock("../apps/mobile/node_modules/expo-linking/build/Linking.js", () => ({ createURL: () => "nedivlev://auth" }));
vi.mock("../apps/mobile/node_modules/expo-web-browser/build/WebBrowser.js", () => ({ openAuthSessionAsync: async () => ({ type: "cancel" }) }));
vi.mock("../apps/mobile/src/lib/test-build", () => ({ TEST_BUILD: false }));
vi.mock("../apps/mobile/src/lib/directory", () => ({ setDirectoryDemo: () => undefined }));
vi.mock("../apps/mobile/src/lib/card-rates", () => ({ fetchCardChargeRates: async () => ({ known: false }) }));

// Loaded by a path the website's type check doesn't follow: account.tsx pulls in phone-only files (directory, test
// build) that only the phone app's own type check can read. What the test uses is typed here.
type Account = { status: string; userId: string | null; loadError: boolean; fromPhone: boolean; live: { fromCache?: boolean } | null; signedOutNotice: boolean; dismissSignedOutNotice(): void; signOut(): Promise<void>; setLeaving(on: boolean): void; setDeleteRunning(on: boolean): void };
const accountPath = "../apps/mobile/src/lib/account";
const { AccountProvider, useAccount } = (await import(/* @vite-ignore */ accountPath)) as {
  AccountProvider: (p: { children?: React.ReactNode }) => React.ReactElement;
  useAccount: () => Account;
};
const { saveDetails, loadDetails } = await import("../apps/mobile/src/lib/donor-details");
const { cacheKey, writeGivingCache } = await import("../apps/mobile/src/lib/giving-cache");
const { secureStorage } = await import("../apps/mobile/src/lib/secure-storage");

let latest: Account;
let root: Root;
function Probe() {
  const a = useAccount();
  useEffect(() => {
    latest = a;
  });
  return null;
}
const session = (id: string): Session => ({ user: { id, email: `${id}@example.co.za` }, access_token: `t-${id}` });
const details = (first: string) => ({ first_name: first, last_name: "Smith", email: `${first.toLowerCase()}@example.co.za`, phone: "" });

const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });
async function open() {
  await act(async () => {
    root.render(createElement(AccountProvider, null, createElement(Probe)));
  });
  await settle();
}
async function send(event: string, s: Session | null) {
  fake.session = s;
  await act(async () => fake.listener?.(event, s));
  await settle();
}

beforeEach(() => {
  keychain.clear();
  fake.session = null;
  fake.listener = null;
  fake.signOutFails = false;
  fake.signOutHangs = false;
  fake.finishSignOut = null;
  fake.slowCheck = false;
  fake.answer = null;
  fake.checkDone = Promise.resolve();
  fake.agreed = true;
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

describe("the account on a shared phone", () => {
  it("a sign-in that ends by itself forgets the giving copy and the name and email, and says so", async () => {
    fake.session = session("ann");
    await secureStorage.setItem(STORAGE_KEY, "stored");
    await open();
    expect(latest.status).toBe("signed-in");
    await writeGivingCache("ann", "x");
    await saveDetails("ann", details("Ann"));
    await secureStorage.removeItem(STORAGE_KEY);
    await send("SIGNED_OUT", null);
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(true);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
    expect(await loadDetails("ann")).toBeNull();
    await act(async () => latest.dismissSignedOutNotice());
    expect(latest.signedOutNotice).toBe(false);
  });

  it("pressing Sign out forgets the same, with no notice", async () => {
    fake.session = session("ann");
    await open();
    await writeGivingCache("ann", "x");
    await saveDetails("ann", details("Ann"));
    await act(async () => latest.signOut());
    await settle();
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(false);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
    expect(await loadDetails("ann")).toBeNull();
  });

  it("after a restart, a sign-in that ended while the app was closed is found from the phone's note", async () => {
    await writeGivingCache("ann", "x");
    await saveDetails("ann", details("Ann"));
    // No session, and nothing stored: it really ended.
    await open();
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(true);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
    expect(await loadDetails("ann")).toBeNull();
  });

  it("an offline start is not an ending: nothing is forgotten, and the renewed sign-in shows them as signed in", async () => {
    await writeGivingCache("ann", "x");
    await secureStorage.setItem(STORAGE_KEY, "stored");
    await open();
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(false);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBe("x");
    await send("TOKEN_REFRESHED", session("ann"));
    expect(latest.status).toBe("signed-in");
    expect(latest.userId).toBe("ann");
  });

  it("someone else signing in takes the last person's giving copy and details off the phone, and keeps the new person's", async () => {
    fake.session = session("ann");
    await open();
    await writeGivingCache("ann", "x");
    await saveDetails("ann", details("Ann"));
    await saveDetails("ben", details("Ben"));
    await send("SIGNED_IN", session("ben"));
    expect(latest.userId).toBe("ben");
    expect(latest.signedOutNotice).toBe(false);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
    expect(await loadDetails("ann")).toBeNull();
    expect(await loadDetails("ben")).toMatchObject({ first_name: "Ben" });
  });

  it("a renewal that arrives after pressing Sign out never signs them back in", async () => {
    fake.session = session("ann");
    await open();
    await act(async () => latest.signOut());
    await settle();
    expect(latest.status).toBe("signed-out");
    await send("TOKEN_REFRESHED", session("ann"));
    expect(latest.status).toBe("signed-out");
    expect(latest.userId).toBeNull();
  });

  it("a SIGNED_OUT after a restart, before anyone settled, is found from the phone's note", async () => {
    await writeGivingCache("ann", "x");
    await saveDetails("ann", details("Ann"));
    // Offline at start: the stored sign-in is still there, so nothing is decided yet.
    await secureStorage.setItem(STORAGE_KEY, "stored");
    await open();
    expect(latest.signedOutNotice).toBe(false);
    // Then the service gives up on it.
    await secureStorage.removeItem(STORAGE_KEY);
    await send("SIGNED_OUT", null);
    expect(latest.signedOutNotice).toBe(true);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
    expect(await loadDetails("ann")).toBeNull();
  });

  it("Sign out while offline (an error, no SIGNED_OUT) still forgets, signs out, and says nothing", async () => {
    fake.session = session("ann");
    await secureStorage.setItem(STORAGE_KEY, "stored");
    await open();
    await writeGivingCache("ann", "x");
    await saveDetails("ann", details("Ann"));
    fake.signOutFails = true;
    await act(async () => latest.signOut());
    await settle();
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(false);
    expect(await secureStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
    expect(await loadDetails("ann")).toBeNull();
  });

  it("if a Sign out's forgetting didn't finish, the next start finishes it with no notice", async () => {
    // What Sign out leaves when the app is closed part way: its own note, and Ann's giving still on the phone.
    await writeGivingCache("ann", "x");
    await secureStorage.setItem("nediv-lev.left-on-purpose", "ann");
    await open();
    expect(latest.signedOutNotice).toBe(false);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
  });

  it("deleting the account: the sign-in ending is the person leaving, so no notice", async () => {
    fake.session = session("ann");
    await open();
    await act(async () => latest.setLeaving(true));
    await send("SIGNED_OUT", null);
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(false);
  });

  it("a renewal for the same person while deleting means the account is still there: a later ending is said again", async () => {
    fake.session = session("ann");
    await open();
    await act(async () => latest.setLeaving(true));
    await send("TOKEN_REFRESHED", session("ann"));
    expect(latest.status).toBe("signed-in");
    await send("SIGNED_OUT", null);
    expect(latest.signedOutNotice).toBe(true);
  });

  it("after Sign out while offline (no SIGNED_OUT), a stray renewal never brings the last person back", async () => {
    fake.session = session("ann");
    await secureStorage.setItem(STORAGE_KEY, "stored");
    await open();
    fake.signOutFails = true;
    await act(async () => latest.signOut());
    await settle();
    await send("TOKEN_REFRESHED", session("ann"));
    expect(latest.status).toBe("signed-out");
    expect(latest.userId).toBeNull();
  });

  it("a renewal while the delete request is still on its way doesn't end the leaving state: no notice if the account goes", async () => {
    fake.session = session("ann");
    await open();
    await act(async () => {
      latest.setLeaving(true);
      latest.setDeleteRunning(true);
    });
    await send("TOKEN_REFRESHED", session("ann"));
    // The server deletes the account and ends the sign-in.
    await send("SIGNED_OUT", null);
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(false);
  });
});

describe("opening the app offline with a sign-in that needs renewing (crash check, 08/12/2026)", () => {
  // As Supabase saves it: expires_at (seconds) is about an hour after the last renewal.
  const stored = (id: string, renewedDaysAgo = 0) =>
    JSON.stringify({ ...session(id), refresh_token: `r-${id}`, expires_at: Math.floor(Date.now() / 1000) + 3600 - renewedDaysAgo * 86_400 });
  const pastTheWait = () => act(async () => { await new Promise((r) => setTimeout(r, 3100)); for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });

  it("shows them signed in from the phone after 3 seconds, not a 30-second loading screen, and keeps their giving", async () => {
    fake.slowCheck = true;
    await writeGivingCache("ann", "x");
    await secureStorage.setItem(STORAGE_KEY, stored("ann"));
    await open();
    expect(latest.status).toBe("loading");
    await pastTheWait();
    expect(latest.status).toBe("signed-in");
    expect(latest.userId).toBe("ann");
    expect(latest.signedOutNotice).toBe(false);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBe("x");
    // The check gives up (still offline), and the service's own start-up answer says the same: nothing changes.
    await act(async () => fake.answer?.(null));
    await send("INITIAL_SESSION", null);
    expect(latest.status).toBe("signed-in");
    expect(latest.fromPhone).toBe(true);
    // The first load had no live sign-in to read with: it failed, and their saved copy stays.
    expect(latest.loadError).toBe(true);
    // Back online (the check answers at once), the renewal takes over quietly and their giving loads again.
    fake.slowCheck = false;
    await send("TOKEN_REFRESHED", session("ann"));
    expect(latest.status).toBe("signed-in");
    expect(latest.userId).toBe("ann");
    expect(latest.fromPhone).toBe(false);
    expect(latest.loadError).toBe(false);
    expect(latest.live).not.toBeNull();
    expect(latest.live?.fromCache).toBeFalsy();
  }, 10_000);

  it("Sign out from the stored copy signs out on the phone at once, while the service's own sign-out finishes later", async () => {
    fake.slowCheck = true;
    await writeGivingCache("ann", "x");
    await saveDetails("ann", details("Ann"));
    await secureStorage.setItem(STORAGE_KEY, stored("ann"));
    await open();
    await pastTheWait();
    expect(latest.fromPhone).toBe(true);
    // The service's sign-out waits behind the renewal still trying: Sign out must not wait for it.
    fake.signOutHangs = true;
    let done = false;
    await act(async () => {
      void latest.signOut().then(() => (done = true));
    });
    await settle();
    expect(done).toBe(true);
    expect(latest.status).toBe("signed-out");
    expect(latest.userId).toBeNull();
    expect(latest.signedOutNotice).toBe(false);
    expect(await secureStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
    expect(await loadDetails("ann")).toBeNull();
    // Much later the service's own sign-out finishes and says SIGNED_OUT: still the person leaving, so no notice.
    await act(async () => fake.finishSignOut?.());
    await settle();
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(false);
    // And a renewal that comes through after that never signs them back in.
    await send("TOKEN_REFRESHED", session("ann"));
    expect(latest.status).toBe("signed-out");
  }, 10_000);

  it("a late start-up answer after Sign out from the stored copy never signs them back in (review 08/12/2026)", async () => {
    fake.slowCheck = true;
    await writeGivingCache("ann", "x");
    await secureStorage.setItem(STORAGE_KEY, stored("ann"));
    await open();
    await pastTheWait();
    expect(latest.fromPhone).toBe(true);
    fake.signOutHangs = true;
    await act(async () => void latest.signOut());
    await settle();
    expect(latest.status).toBe("signed-out");
    // Back online, the start-up check (queued before the sign-out) answers with the renewed sign-in.
    await act(async () => fake.answer?.(session("ann")));
    await settle();
    expect(latest.status).toBe("signed-out");
    expect(latest.userId).toBeNull();
    // Still marked as having left on purpose, so a next start never shows them from the phone either.
    expect(await secureStorage.getItem("nediv-lev.left-on-purpose")).toBe("ann");
    await act(async () => fake.finishSignOut?.());
  }, 10_000);

  it("Delete account from the stored copy says to connect first, at once, and that nothing was deleted", async () => {
    const { offlineCopyProblem } = await import("../apps/mobile/src/lib/delete-account");
    expect(offlineCopyProblem("check")).toEqual({ title: "We couldn't check your account", message: "We couldn't reach Givezy. Please check your connection and try again. Nothing was deleted." });
    expect(offlineCopyProblem("press").title).toBe("Your account wasn't deleted");
    expect(offlineCopyProblem("press").message).toContain("Nothing was deleted, and what you typed is still here.");
    const source = (await import("node:fs")).readFileSync("apps/mobile/src/app/delete-account.tsx", "utf8");
    // Both the check and the Delete press answer before asking for a token, which would wait for the connection.
    for (const at of ["check", "press"]) {
      const i = source.indexOf(`offlineCopyProblem("${at}")`);
      expect(i).toBeGreaterThan(-1);
      expect(source.indexOf("account.fromPhone", i - 200)).toBeLessThan(i);
      expect(source.indexOf("account.deletionToken()", i)).toBeGreaterThan(i);
    }
  });

  it("a provider that is gone (the app's Try again) leaves the phone as it was when a late answer arrives", async () => {
    fake.slowCheck = true;
    // Ann's giving copy, and no stored sign-in: a start-up answer would take her copy off the phone.
    await writeGivingCache("ann", "x");
    await open();
    await act(async () => root.unmount());
    root = createRoot(document.createElement("div"));
    await act(async () => fake.answer?.(null));
    await settle();
    expect(await secureStorage.getItem(cacheKey("ann"))).toBe("x");
  }, 10_000);

  it("a sign-in that really ended still signs them out and says so", async () => {
    fake.slowCheck = true;
    await writeGivingCache("ann", "x");
    await secureStorage.setItem(STORAGE_KEY, stored("ann"));
    await open();
    await pastTheWait();
    expect(latest.status).toBe("signed-in");
    await secureStorage.removeItem(STORAGE_KEY);
    await send("SIGNED_OUT", null);
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(true);
    expect(await secureStorage.getItem(cacheKey("ann"))).toBeNull();
  }, 10_000);

  it("a quick answer wins: nothing stored is shown in its place", async () => {
    fake.slowCheck = true;
    await secureStorage.setItem(STORAGE_KEY, stored("ann"));
    await open();
    await act(async () => fake.answer?.(session("ann")));
    await settle();
    expect(latest.status).toBe("signed-in");
    await pastTheWait();
    expect(latest.userId).toBe("ann");
  }, 10_000);

  it("a stored sign-in the phone last renewed over 55 days ago isn't shown offline (Yehuda, 08/12/2026)", async () => {
    fake.slowCheck = true;
    await writeGivingCache("ann", "x");
    await secureStorage.setItem(STORAGE_KEY, stored("ann", 56));
    await open();
    await pastTheWait();
    // Their saved gifts and receipts stay hidden: the app waits for the connection, as for any sign-in.
    expect(latest.status).toBe("loading");
    expect(latest.userId).toBeNull();
    await act(async () => fake.answer?.(null));
  }, 10_000);

  it("with no usable stored sign-in it waits for the check, as before", async () => {
    const { storedSignIn } = await import("../apps/mobile/src/lib/session-end");
    expect(storedSignIn(null)).toBeNull();
    expect(storedSignIn("stored")).toBeNull();
    expect(storedSignIn(JSON.stringify({ user: { id: "ann" }, access_token: "t" }))).toBeNull();
    expect(storedSignIn(stored("ann"))?.user.id).toBe("ann");
    // 55 days (Yehuda, 08/12/2026): a phone that last reached our server longer ago doesn't show them offline.
    expect(storedSignIn(stored("ann", 54))?.user.id).toBe("ann");
    expect(storedSignIn(stored("ann", 56))).toBeNull();
    expect(storedSignIn(JSON.stringify({ ...JSON.parse(stored("ann")), expires_at: undefined }))).toBeNull();
    fake.slowCheck = true;
    await secureStorage.setItem(STORAGE_KEY, "stored");
    await open();
    await pastTheWait();
    expect(latest.status).toBe("loading");
    await act(async () => fake.answer?.(null));
    await settle();
    expect(latest.status).toBe("signed-out");
    expect(latest.signedOutNotice).toBe(false);
  }, 10_000);

  it("never shows someone who pressed Sign out and whose sign-out didn't finish", async () => {
    const { markLeftOnPurpose } = await import("../apps/mobile/src/lib/session-end");
    fake.slowCheck = true;
    await secureStorage.setItem(STORAGE_KEY, stored("ann"));
    await markLeftOnPurpose("ann");
    await open();
    await pastTheWait();
    expect(latest.status).toBe("loading");
    expect(latest.userId).toBeNull();
  }, 10_000);

  it("a sign-out that arrives before the wait ends is never undone by the stored sign-in", async () => {
    fake.slowCheck = true;
    await secureStorage.setItem(STORAGE_KEY, stored("ann"));
    await open();
    await send("SIGNED_OUT", null);
    await pastTheWait();
    expect(latest.status).toBe("signed-out");
    expect(latest.userId).toBeNull();
  }, 10_000);

  it("someone who hasn't agreed to the current terms is asked once the renewal comes through", async () => {
    fake.slowCheck = true;
    fake.agreed = false;
    await secureStorage.setItem(STORAGE_KEY, stored("ann"));
    await open();
    await pastTheWait();
    expect(latest.status).toBe("signed-in");
    await act(async () => fake.answer?.(null));
    await send("TOKEN_REFRESHED", session("ann"));
    expect(latest.status).toBe("agreeing");
  }, 10_000);

  it("never replaces their saved giving with an empty read before the sign-in is renewed", async () => {
    fake.slowCheck = true;
    await writeGivingCache("ann", "x");
    await secureStorage.setItem(STORAGE_KEY, stored("ann"));
    await open();
    await pastTheWait();
    // The check gives up (no live sign-in), and the queries answer empty, as an anonymous read would.
    await act(async () => fake.answer?.(null));
    await settle();
    expect(latest.status).toBe("signed-in");
    expect(await secureStorage.getItem(cacheKey("ann"))).toBe("x");
  }, 10_000);
});
