import { beforeEach, describe, expect, it, vi } from "vitest";
import { giveButtonHint, giveButtonLabel, givesOnOneTap, giveVerb, inGiveWords, oneTapFromPhone } from "../apps/mobile/src/lib/one-tap";
import { onDown, onOut, onRelease, TAP_MS, type PressState } from "../apps/mobile/src/lib/give-press";

// The phone's secure storage as a map, each write answered when the test says so (or failing).
const store = new Map<string, string>();
const pending: { resolve: () => void; reject: (e: Error) => void }[] = [];
vi.mock("../apps/mobile/src/lib/secure-storage", () => ({
  secureStorage: {
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => new Promise<void>((resolve, reject) => pending.push({ resolve: () => (store.set(k, v), resolve()), reject })),
    removeItem: (k: string) => new Promise<void>((resolve, reject) => pending.push({ resolve: () => (store.delete(k), resolve()), reject })),
  },
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, AccessibilityInfo: { isScreenReaderEnabled: async () => false, addEventListener: () => ({ remove() {} }) } }));
const { chooseOneTap } = await import("../apps/mobile/src/lib/one-tap-store");

// "Give with one tap" (Yehuda, 07/12/2026): the app's Give button is held for about a second, unless one of these is on.
const none = { chosen: false, screenReader: false };

describe("when the Give button gives on one tap", () => {
  it("is held by default", () => {
    expect(givesOnOneTap(none)).toBe(false);
    expect(oneTapFromPhone(none)).toBe(false);
  });
  it("is one tap when the person chose it", () => {
    expect(givesOnOneTap({ ...none, chosen: true })).toBe(true);
    expect(oneTapFromPhone({ ...none, chosen: true })).toBe(false);
  });
  it("is one tap with a screen reader on, whatever the setting", () => {
    expect(givesOnOneTap({ ...none, screenReader: true })).toBe(true);
    expect(oneTapFromPhone({ ...none, screenReader: true })).toBe(true);
  });
});

describe("the Give button's words", () => {
  it("say hold only when it must be held", () => {
    expect(giveVerb(false)).toBe("Hold to give");
    expect(giveVerb(true)).toBe("Give");
  });
  it("still name the amount on one tap", () => {
    expect(giveButtonLabel("R180", false, false)).toBe("Hold to give R180");
    expect(giveButtonLabel("R180", false, true)).toBe("Give R180");
    expect(giveButtonLabel("R1 250", true, true)).toBe("Give R1 250 every month");
    expect(giveButtonLabel("R1 250", true, false)).toBe("Hold to give R1 250 every month");
  });
  it("without a total that can be given, are only the words", () => {
    expect(giveButtonLabel(null, true, false)).toBe("Hold to give");
    expect(giveButtonLabel(null, true, true)).toBe("Give");
  });
  it("tell a screen reader how it works", () => {
    expect(giveButtonHint(true)).toBe("Gives at once.");
    expect(giveButtonHint(false)).toMatch(/^Press and hold/);
  });
});

describe("messages on the give screen", () => {
  const msg = "Your details are still here. Hold to give when you're ready to try again.";
  it("ask for a hold only when the button needs one", () => {
    expect(inGiveWords(msg, false)).toBe(msg);
    expect(inGiveWords(msg, true)).toBe("Your details are still here. Give when you're ready to try again.");
    expect(inGiveWords("Hold to give again: we check first, and never charge twice.", true)).toBe("Give again: we check first, and never charge twice.");
  });
  it("match a lower-case hold too, keeping the first letter's case", () => {
    const failed = "The details are still here: hold to give to try again, or use another card.";
    expect(inGiveWords(failed, true)).toBe("The details are still here: give to try again, or use another card.");
    expect(inGiveWords(failed, false)).toBe(failed);
    expect(inGiveWords("Check your connection and hold to give again.", true)).toBe("Check your connection and give again.");
    expect(inGiveWords("HOLD TO GIVE", true)).toBe("Give");
  });
  it("leave other words alone", () => {
    expect(inGiveWords("Your gift is held as it was.", true)).toBe("Your gift is held as it was.");
  });
});

// The button's own rules (lib/give-press.ts), touch by touch.
const idle: PressState = { off: false, waiting: false, done: false, byKey: false, oneTap: false, holding: false, hint: false, sinceDownMs: 0 };

/** One touch: down, then lift after `ms`. Returns every step that gave. */
function touch(ms: number, s: Partial<PressState> = {}): string[] {
  const base = { ...idle, ...s };
  const down = onDown(base);
  const holding = down === "start-hold";
  const out = onOut({ holding, done: false });
  const release = onRelease({ ...base, holding: holding && out !== "stop-hold", sinceDownMs: ms });
  return [down, out, release].filter((x) => x === "give");
}

describe("the Give button, one tap off", () => {
  it("a single quick tap gives nothing: it shows how", () => {
    expect(onDown(idle)).toBe("start-hold");
    expect(onRelease({ ...idle, sinceDownMs: 120 })).toBe("show-hint");
    expect(touch(120)).toEqual([]);
  });
  it("a second quick tap while the hint shows gives (for anyone who can't hold)", () => {
    expect(onRelease({ ...idle, hint: true, sinceDownMs: 120 })).toBe("give");
  });
  it("lifting mid-hold never gives, and always stops the fill", () => {
    for (const ms of [TAP_MS, 500, 799, 1200]) expect(touch(ms)).toEqual([]);
    expect(onOut({ holding: true, done: false })).toBe("stop-hold");
    expect(onRelease({ ...idle, sinceDownMs: 600 })).toBe("nothing");
  });
  it("one tap switched on mid-hold: letting go still stops the fill and gives nothing", () => {
    // The touch went down with one tap off (the release is judged as it was then), and the fill was running.
    expect(onOut({ holding: true, done: false })).toBe("stop-hold");
    expect(onRelease({ ...idle, oneTap: false, sinceDownMs: 500 })).toBe("nothing");
  });
});

describe("the Give button, one tap on", () => {
  it("a single tap gives once, with no fill", () => {
    expect(onDown({ ...idle, oneTap: true })).toBe("nothing");
    expect(onOut({ holding: false, done: false })).toBe("nothing");
    expect(touch(80, { oneTap: true })).toEqual(["give"]);
  });
  it("never gives twice: once it has given, more taps do nothing", () => {
    expect(onRelease({ ...idle, oneTap: true, done: true })).toBe("nothing");
    expect(onRelease({ ...idle, oneTap: true, off: true })).toBe("nothing");
  });
  it("with no amount yet, a tap only checks what is missing", () => {
    expect(onRelease({ ...idle, oneTap: true, waiting: true })).toBe("check");
  });
});

describe("saving the one-tap choice", () => {
  beforeEach(() => {
    store.clear();
    pending.length = 0;
  });
  const settle = async () => {
    // Saves run one after another: answer each in turn.
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 0));
      pending.shift()?.resolve();
    }
    await new Promise((r) => setTimeout(r, 0));
  };
  it("keeps the last choice after a quick off and on, and ignores the answer to the older one", async () => {
    const first = chooseOneTap(true);
    const second = chooseOneTap(false);
    const third = chooseOneTap(true);
    await settle();
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(await third).toBe(true);
    expect(store.get("nediv-lev.give-one-tap")).toBe("1");
  });
  it("says when the phone couldn't keep it", async () => {
    const answer = chooseOneTap(true);
    await new Promise((r) => setTimeout(r, 0));
    pending.shift()?.reject(new Error("keychain full"));
    expect(await answer).toBe(false);
  });
  it("an older failed save doesn't show the newer one as not saved", async () => {
    const first = chooseOneTap(true);
    const second = chooseOneTap(false);
    await new Promise((r) => setTimeout(r, 0));
    pending.shift()?.reject(new Error("keychain full"));
    await settle();
    expect(await first).toBeNull();
    expect(await second).toBe(true);
    expect(store.has("nediv-lev.give-one-tap")).toBe(false);
  });
});
