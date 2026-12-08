import { beforeEach, describe, expect, it, vi } from "vitest";
import { giveButtonHint, giveButtonLabel, givesOnOneTap, giveVerb, inGiveWords, oneTapFromPhone } from "../apps/mobile/src/lib/one-tap";
import { endPress, NO_TOUCH_MS, onRelease, pressGave, startPress, TAP_MS, touchEnded, touchStarted, type ButtonNow, type Finger, type Press } from "../apps/mobile/src/lib/give-press";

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

// The button's own rules (lib/give-press.ts), touch by touch, the way the component runs them: a record when the
// touch goes down, noted when it ends, judged when it is released inside the button.
const ready: ButtonNow = { off: false, waiting: false, done: false, oneTap: false };

/** One finger touch: down at 0 with the button as `atDown`, up after `ms` with the button as `atUp`. */
function touch(ms: number, atDown: Partial<ButtonNow> = {}, atUp: Partial<ButtonNow> & { hint?: boolean } = atDown, opts: { fillGave?: boolean } = {}) {
  let p: Press | null = startPress({ ...ready, ...atDown }, 0, false);
  const fillStarted = p.fills;
  if (opts.fillGave) p = pressGave(p);
  const ended = endPress(p, ms, fillStarted && !opts.fillGave);
  return { fillStarted, stopFill: ended.stopFill, step: onRelease(ended.press, { ...ready, hint: false, ...atUp }, ms) };
}

describe("the Give button, one tap off", () => {
  it("a single quick tap gives nothing: it shows how", () => {
    expect(touch(120)).toEqual({ fillStarted: true, stopFill: true, step: "show-hint" });
  });
  it("a second quick tap while the hint shows gives (for anyone who can't hold)", () => {
    expect(touch(120, {}, { hint: true }).step).toBe("give");
  });
  it("lifting mid-hold never gives, and always stops the fill", () => {
    for (const ms of [TAP_MS, 500, 799]) expect(touch(ms)).toEqual({ fillStarted: true, stopFill: true, step: "nothing" });
  });
  it("a long press whose fill never finished gives nothing, however long", () => {
    for (const ms of [NO_TOUCH_MS, NO_TOUCH_MS + 1, 5_000]) expect(touch(ms).step).toBe("nothing");
  });
  it("a hold that already gave never gives again on a late lift, even if the button came back meanwhile", () => {
    expect(touch(2_000, {}, {}, { fillGave: true })).toEqual({ fillStarted: true, stopFill: false, step: "nothing" });
  });
  it("one tap switched on mid-hold: letting go still stops the fill and gives nothing", () => {
    expect(touch(500, { oneTap: false }, { oneTap: true })).toEqual({ fillStarted: true, stopFill: true, step: "nothing" });
  });
  it("a press that went down while busy never fills or gives, even if the button is ready when it lifts", () => {
    expect(touch(120, { off: true }, {})).toEqual({ fillStarted: false, stopFill: false, step: "nothing" });
    expect(touch(2_000, { done: true }, {}).step).toBe("nothing");
    expect(touch(120, { done: true }, { hint: true }).step).toBe("nothing");
  });
});

describe("the Give button, one tap on", () => {
  it("a single tap gives once, with no fill", () => {
    expect(touch(80, { oneTap: true })).toEqual({ fillStarted: false, stopFill: false, step: "give" });
  });
  it("never gives twice: while it is busy or has given, more taps do nothing", () => {
    expect(touch(80, { oneTap: true, done: true }).step).toBe("nothing");
    expect(touch(80, { oneTap: true, off: true }).step).toBe("nothing");
  });
  it("a finger resting on it while a payment is checked gives nothing when it lifts, even once the check ends", () => {
    expect(touch(8_000, { oneTap: true, off: true }, { oneTap: true })).toEqual({ fillStarted: false, stopFill: false, step: "nothing" });
  });
  it("with no amount yet, a tap only checks what is missing", () => {
    expect(touch(80, { oneTap: true, waiting: true }).step).toBe("check");
    // The amount arrived while the finger was down: still only a check, never a gift from that touch.
    expect(touch(80, { oneTap: true, waiting: true }, { oneTap: true }).step).toBe("nothing");
  });
  it("Enter on a keyboard gives at once when the button was ready", () => {
    const p = startPress(ready, 0, true);
    expect(p.fills).toBe(false);
    expect(onRelease(p, { ...ready, hint: false }, 50)).toBe("give");
    expect(onRelease(startPress({ ...ready, off: true }, 0, true), { ...ready, hint: false }, 50)).toBe("nothing");
  });
});

describe("a press with no touch just before (screen reader, switch control)", () => {
  it("gives when the button is ready, and only then", () => {
    expect(onRelease(null, { ...ready, hint: false }, 10_000)).toBe("give");
    expect(onRelease(null, { ...ready, off: true, hint: false }, 10_000)).toBe("nothing");
    expect(onRelease(null, { ...ready, done: true, hint: false }, 10_000)).toBe("nothing");
    expect(onRelease(null, { ...ready, waiting: true, hint: false }, 10_000)).toBe("check");
  });
  it("a touch that slid off long ago is not mistaken for this press", () => {
    const slid = endPress(startPress({ ...ready, off: true }, 0, false), 100, false).press;
    expect(onRelease(slid, { ...ready, hint: false }, 100 + NO_TOUCH_MS)).toBe("give");
    expect(onRelease(slid, { ...ready, hint: false }, 200)).toBe("nothing");
  });
});

describe("a finger that slides off the button and back on without lifting", () => {
  // React Native calls "press in" again when the finger comes back; the phone's touch start comes once per finger,
  // just before or just after the first "press in". Both orders are run.
  type Step = { finger: Finger; press: Press | null };
  const down = (st: Step, now: Partial<ButtonNow>, at: number, startFirst: boolean): Step => {
    let { finger, press } = st;
    if (startFirst) ({ finger, press } = touchStarted(finger, press));
    press = startPress({ ...ready, ...now }, at, false, finger, press);
    if (!startFirst) ({ finger, press } = touchStarted(finger, press));
    return { finger, press };
  };
  /** Slide off (press out) and back on (press in again), with the button as `now` when it comes back. */
  const slideOutAndBack = (st: Step, now: Partial<ButtonNow>, at: number): Step => {
    const out = endPress(st.press, at, false).press;
    return { finger: st.finger, press: startPress({ ...ready, ...now }, at + 50, false, st.finger, out) };
  };
  const lift = (st: Step, now: Partial<ButtonNow>, at: number) => onRelease(endPress(st.press, at, false).press, { ...ready, hint: false, ...now }, at);

  for (const startFirst of [true, false]) {
    const order = startFirst ? "touch start first" : "press in first";
    it(`one tap on, down while busy, back on once ready: lifting gives nothing (${order})`, () => {
      let st = down({ finger: { count: 0, down: false }, press: null }, { oneTap: true, off: true }, 0, startFirst);
      st = slideOutAndBack(st, { oneTap: true }, 5_000);
      expect(st.press?.fills).toBe(false);
      expect(lift(st, { oneTap: true }, 5_100)).toBe("nothing");
    });
    it(`hold mode, down while busy, back on once ready: no new fill, and lifting gives nothing (${order})`, () => {
      let st = down({ finger: { count: 0, down: false }, press: null }, { done: true }, 0, startFirst);
      st = slideOutAndBack(st, {}, 3_000);
      expect(st.press?.fills).toBe(false);
      expect(lift(st, {}, 3_100)).toBe("nothing");
    });
    it(`a hold that already gave, back on after the button came back: no new fill, nothing given (${order})`, () => {
      let st = down({ finger: { count: 0, down: false }, press: null }, {}, 0, startFirst);
      expect(st.press?.fills).toBe(true);
      st = { ...st, press: pressGave(st.press) };
      st = slideOutAndBack(st, {}, 1_500);
      expect(st.press?.fills).toBe(false);
      expect(lift(st, {}, 1_600)).toBe("nothing");
    });
    it(`a ready hold that slid off and back fills again, and lifting early still gives nothing (${order})`, () => {
      let st = down({ finger: { count: 0, down: false }, press: null }, {}, 0, startFirst);
      st = slideOutAndBack(st, {}, 400);
      expect(st.press?.fills).toBe(true);
      expect(lift(st, {}, 500)).toBe("nothing");
    });
    it(`after lifting outside, a new touch is judged afresh (${order})`, () => {
      let st = down({ finger: { count: 0, down: false }, press: null }, { oneTap: true, off: true }, 0, startFirst);
      st = { finger: touchEnded(st.finger), press: endPress(st.press, 100, false).press };
      st = down(st, { oneTap: true }, 10_000, startFirst);
      expect(lift(st, { oneTap: true }, 10_080)).toBe("give");
    });
  }
});

describe("the screen reader's hint", () => {
  it("says a tap only checks when there is no amount yet", () => {
    expect(giveButtonHint(true, false)).toBe("No amount to give yet. Tap to see what's needed.");
    expect(giveButtonHint(false, false)).toBe("No amount to give yet. Tap to see what's needed.");
    expect(giveButtonHint(true, true)).toBe("Gives at once.");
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
