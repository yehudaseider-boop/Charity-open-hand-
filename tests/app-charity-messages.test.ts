/** "Messages from your charities" in the app (24/11/2026): the pure helpers (apps/mobile/src/lib/charity-messages.ts). */
import { describe, expect, it } from "vitest";
import { isLongMessage, isMissingTable, markedRead, restartedLine, stopOnCard, stopWithUndo, stoppedLine, toMessages, unchangedLine, undoneLine, unreadCount, withStop, type CharityMessage, type MessageRow } from "../apps/mobile/src/lib/charity-messages";
import { changedStop, currentStops, loadedStops, refreshStops } from "../apps/mobile/src/lib/news-stops-store";
import { requestNewsStops, setNewsStop, undoNewsStop, type NewsStopResult } from "../apps/mobile/src/lib/pay-api";
import { reportLabel, reportSubject } from "../apps/mobile/src/lib/report";

const row = (over: Partial<MessageRow> = {}): MessageRow => ({
  id: "m1",
  subject: " Thank you ",
  body: " Thank you for your gift. ",
  sent_at: "2026-11-20T10:00:00Z",
  read_at: null,
  charities: { name_en: "Northcliff Meals Fund", slug: "northcliff-meals-fund" },
  ...over,
});

type Bar = { text: string; label?: string; run?: () => void };
/** A screen's Undo bar: what it shows now, and everything it has shown, with a React-style setter. */
function screen() {
  const shown: (Bar | null)[] = [];
  let current: Bar | null = null;
  const show = (u: Bar | null | ((c: Bar | null) => Bar | null)) => {
    current = typeof u === "function" ? u(current) : u;
    shown.push(current);
  };
  return { shown, show, now: () => current };
}
const message: CharityMessage = { id: "m1", charityName: "Northcliff Meals Fund", charityId: "c1", slug: "n", subject: "s", body: "b", sentAt: new Date(), read: true };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("messages from charities", () => {
  it("are newest first, trimmed, with the charity's name, and new until read", () => {
    const list = toMessages([row(), row({ id: "m2", sent_at: "2026-11-22T10:00:00Z", read_at: "2026-11-22T11:00:00Z", charities: [{ name_en: "Linksfield Learning Centre", slug: "linksfield-learning-centre" }] })]);
    expect(list.map((m) => m.id)).toEqual(["m2", "m1"]);
    expect(list[1]).toMatchObject({ subject: "Thank you", body: "Thank you for your gift.", charityName: "Northcliff Meals Fund", read: false });
    expect(list[0]).toMatchObject({ charityName: "Linksfield Learning Centre", read: true });
    expect(unreadCount(list)).toBe(1);
    expect(unreadCount(markedRead(list, "m1"))).toBe(0);
  });
  it("leave out an empty or undated message, and name a charity that is no longer listed plainly", () => {
    const list = toMessages([row({ body: "  " }), row({ id: "m2", sent_at: "not a date" }), row({ id: "m3", charities: null })]);
    expect(list.map((m) => m.id)).toEqual(["m3"]);
    expect(list[0]).toMatchObject({ charityName: "A charity you gave to", slug: null });
  });
  it("a long one is shortened until Read all", () => {
    expect(isLongMessage("Thank you for your gift.")).toBe(false);
    expect(isLongMessage("a".repeat(400))).toBe(true);
    expect(isLongMessage("One\n\nTwo\n\nThree")).toBe(true);
  });
  it("before the database change there are simply none, never an error", () => {
    expect(isMissingTable({ code: "PGRST205" })).toBe(true);
    expect(isMissingTable({ code: "42P01" })).toBe(true);
    expect(isMissingTable({ code: "500" })).toBe(false);
    expect(isMissingTable(null)).toBe(false);
  });
});

describe("report and stop on a charity's message (store-rules check, 04/12/2026, Apple 1.2)", () => {
  it("each message carries its charity's id, for Stop; an old row without it has none", () => {
    expect(toMessages([row({ charity_id: "c1" })])[0].charityId).toBe("c1");
    expect(toMessages([row()])[0].charityId).toBeNull();
  });
  it("Report this names the message and the charity in the email to Givezy", () => {
    expect(reportSubject({ charityName: "Northcliff Meals Fund", slug: "northcliff-meals-fund", messageId: "m1" })).toBe("Report: a message from Northcliff Meals Fund (northcliff-meals-fund, m1)");
    // A charity that is no longer listed has no page, but the message is still found by its id.
    expect(reportSubject({ charityName: "A charity you gave to", slug: null, messageId: "m1" })).toBe("Report: a message from A charity you gave to (m1)");
    expect(reportLabel({ charityName: "Northcliff Meals Fund", slug: null, messageId: "m1" })).toBe("Report this message from Northcliff Meals Fund");
    // News and the charity's page say what they did before.
    expect(reportSubject({ charityName: "X", slug: "x", updateId: "u1" })).toBe("Report: an update from X (x, u1)");
    expect(reportSubject({ charityName: "X", slug: "x" })).toBe("Report: X's page (x)");
  });
  it("after Stop the screen says what stopped, with Undo; after Undo, that it is back on", () => {
    expect(stoppedLine("Northcliff Meals Fund")).toBe("Stopped. No more news, appeals or thank-yous from Northcliff Meals Fund, in the app or by email.");
    expect(restartedLine("Northcliff Meals Fund", null)).toBe("Turned back on. News and messages from Northcliff Meals Fund can reach you again.");
    // The checkout tick came back: only thank-yous return.
    expect(restartedLine("Northcliff Meals Fund", "checkout")).toBe("Turned back on. Thank-yous from Northcliff Meals Fund can reach you again. News and appeals stay off, as you chose when you gave.");
    const before = new Map([["c2", "checkout" as const]]);
    const after = withStop(before, "c1", "stop_link");
    expect([...after.entries()].sort()).toEqual([["c1", "stop_link"], ["c2", "checkout"]]);
    expect([...withStop(after, "c1", null).keys()]).toEqual(["c2"]);
    expect([...before.keys()]).toEqual(["c2"]);
  });
  it("the card says only what is true for the stop in place", () => {
    // The charity's own block: said plainly, nothing to turn back on.
    expect(stopOnCard("charity")).toEqual({ line: "This charity has stopped sending you news and messages.", action: null });
    expect(stopOnCard("stop_link")).toEqual({ line: "News and messages from this charity are stopped.", action: "restart" });
    // A checkout tick alone stops news and appeals, not thank-yous: no "stopped" line, Stop as usual.
    expect(stopOnCard("checkout")).toEqual({ line: null, action: "stop" });
    expect(stopOnCard(null)).toEqual({ line: null, action: "stop" });
    expect(stopOnCard(undefined)).toEqual({ line: null, action: "stop" });
  });
  it("the app reads each charity's kind of stop, and an older server's bare list as ticks only", async () => {
    const reply = (json: unknown) => async () => ({ status: 200, json });
    expect(await requestNewsStops("https://givezy.test", "tok", reply({ ok: true, charityIds: ["c1", "c2"], stops: { c1: "stop_link", c2: "charity" } }))).toEqual(new Map([["c1", "stop_link"], ["c2", "charity"]]));
    expect(await requestNewsStops("https://givezy.test", "tok", reply({ ok: true, charityIds: ["c1"] }))).toEqual(new Map([["c1", "checkout"]]));
    expect(await requestNewsStops("https://givezy.test", "tok", reply({ ok: true, stops: { c1: "everything" } }))).toBeNull();
    expect(await requestNewsStops("https://givezy.test", "tok", reply({ ok: false, message: "Please sign in again." }))).toBeNull();
  });
  it("the app asks our server to save it, with the donor's token, and hears whether anything changed and how to undo it", async () => {
    const sent: unknown[] = [];
    const ok = async (url: string, body: unknown, token?: string | null) => (sent.push([url, body, token]), { status: 200, json: { ok: true, stop: "stop_link", changed: true, undo: "u-1" } });
    expect(await setNewsStop("https://givezy.test", "tok", "c1", true, ok)).toEqual({ ok: true, stop: "stop_link", changed: true, undo: "u-1" });
    expect(await undoNewsStop("https://givezy.test", "tok", "c1", "u-1", ok)).toEqual({ ok: true, stop: "stop_link", changed: true, undo: "u-1" });
    expect(sent).toEqual([
      ["https://givezy.test/api/app/news-stop", { charityId: "c1", stop: true }, "tok"],
      ["https://givezy.test/api/app/news-stop", { charityId: "c1", undo: "u-1" }, "tok"],
    ]);
    const nothing = async () => ({ status: 200, json: { ok: true, stop: "charity", changed: false, undo: null } });
    expect(await setNewsStop("https://givezy.test", "tok", "c1", false, nothing)).toEqual({ ok: true, stop: "charity", changed: false, undo: null });
    const refused = async () => ({ status: 503, json: { ok: false, message: "We couldn't save that just now. Nothing was changed. Please try again." } });
    expect(await setNewsStop("https://givezy.test", "tok", "c1", false, refused)).toEqual({ ok: false, message: "We couldn't save that just now. Nothing was changed. Please try again." });
    // No usable reply: it may have reached our server, so never "Nothing was changed".
    const offline = async () => Promise.reject(new Error("offline"));
    const r = await setNewsStop("https://givezy.test", "tok", "c1", true, offline);
    expect(r).toEqual({ ok: false, reload: true, message: "We couldn't hear back from Givezy, so this may or may not have been saved. Please check your connection, then look at this message again." });
    const down = async () => ({ status: 502, json: "<html>Bad gateway</html>" });
    expect(((await undoNewsStop("https://givezy.test", "tok", "c1", "u-1", down)) as { message: string }).message).not.toMatch(/Nothing was changed/);
  });

  it("when nothing changed it says so, and never 'Turned back on'", () => {
    expect(unchangedLine("Northcliff Meals Fund", false, "charity")).toBe("Northcliff Meals Fund has stopped sending you news and messages, and only the charity can change that. Nothing was changed.");
    expect(unchangedLine("Northcliff Meals Fund", true, "stop_link")).toBe("News and messages from Northcliff Meals Fund were already stopped. Nothing was changed.");
    expect(unchangedLine("Northcliff Meals Fund", false, "checkout")).toBe("Thank-yous from Northcliff Meals Fund can already reach you. News and appeals stay off, as you chose when you gave. Nothing was changed.");
    expect(unchangedLine("Northcliff Meals Fund", false, null)).toBe("News and messages from Northcliff Meals Fund can already reach you. Nothing was changed.");
    for (const now of ["charity", "stop_link", "checkout", null] as const) for (const stop of [true, false]) expect(unchangedLine("X", stop, now)).not.toMatch(/Turned back on/);
    // Their stop is off, but the charity's own block is still there: nothing comes, so not "Turned back on".
    expect(restartedLine("Northcliff Meals Fund", "charity")).toBe("Your stop is off, but Northcliff Meals Fund has stopped sending you news and messages itself, so none will come.");
    expect(undoneLine("Northcliff Meals Fund", true, "stop_link")).toBe("Undone. News and messages from Northcliff Meals Fund are stopped again.");
    expect(undoneLine("Northcliff Meals Fund", true, "checkout")).toBe("Undone. Thank-yous from Northcliff Meals Fund can reach you. News and appeals stay off, as you chose when you gave.");
    expect(undoneLine("Northcliff Meals Fund", true, null)).toBe("Undone. News and messages from Northcliff Meals Fund can reach you again.");
    expect(undoneLine("Northcliff Meals Fund", false, null)).toBe("That was already put back. Nothing was changed.");
  });

  it("Undo asks our server to put back exactly that change (never the opposite button), and nothing changed means no Undo", async () => {
    const m: CharityMessage = { id: "m1", charityName: "Northcliff Meals Fund", charityId: "c1", slug: "n", subject: "s", body: "b", sentAt: new Date(), read: true };
    const asked: unknown[] = [];
    let answer: NewsStopResult = { ok: true, stop: "stop_link", changed: true, undo: "u-1" };
    const setStop = async (id: string, change: boolean | { undo: string }) => (asked.push([id, change]), answer);
    const { shown, show } = screen();
    const run = stopWithUndo(setStop, show);
    await run(m, true);
    expect(shown.at(-1)).toMatchObject({ text: stoppedLine("Northcliff Meals Fund"), label: "Undo" });
    answer = { ok: true, stop: "checkout", changed: true, undo: null };
    shown.at(-1)!.run!();
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toEqual([["c1", true], ["c1", { undo: "u-1" }]]);
    expect(shown.at(-1)).toEqual({ text: "Undone. Thank-yous from Northcliff Meals Fund can reach you. News and appeals stay off, as you chose when you gave." });
    // The charity's own block: Turn back on changes nothing, says so, offers no Undo.
    answer = { ok: true, stop: "charity", changed: false, undo: null };
    await run(m, false);
    expect(shown.at(-1)).toEqual({ text: unchangedLine("Northcliff Meals Fund", false, "charity") });
  });

  it("every screen shares one list of stops: a change on one shows on the others, and counts as a change", () => {
    loadedStops("u1", new Map([["c2", "checkout" as const]]));
    const before = currentStops().changes;
    changedStop("u1", "c1", "stop_link");
    expect([...currentStops().map.entries()].sort()).toEqual([["c1", "stop_link"], ["c2", "checkout"]]);
    expect(currentStops().changes).toBe(before + 1);
    // Someone else signed in on this phone: their change never mixes with the last person's.
    changedStop("u2", "c3", "stop_link");
    expect([...currentStops().map.keys()]).toEqual(["c3"]);
    expect(currentStops().owner).toBe("u2");
    loadedStops("u2", new Map());
    expect(currentStops().changes).toBe(before + 2);
  });

  it("review of fca21c89: honest lines when nothing changed, or Undo came too late", () => {
    expect(unchangedLine("Northcliff Meals Fund", true, null)).toBe("We couldn't find an email address on your account to stop these under. Nothing was changed.");
    expect(undoneLine("Northcliff Meals Fund", false, "charity")).toBe("Northcliff Meals Fund has stopped sending you news and messages itself, and only the charity can change that. Nothing was changed.");
    expect(undoneLine("Northcliff Meals Fund", false, "stop_link", true)).toBe("It's too late to undo that: it has changed since, or it was more than 15 minutes ago. Nothing was changed.");
  });

  it("review of fca21c89: no reply or a partly saved change asks the app to read the stops again; too late is passed on", async () => {
    const offline = async () => Promise.reject(new Error("offline"));
    expect(await undoNewsStop("https://givezy.test", "tok", "c1", "u-1", offline)).toMatchObject({ ok: false, reload: true });
    const partly = async () => ({ status: 503, json: { ok: false, partial: true, message: "We couldn't finish saving that. Some of it may have been saved. Please look again in a moment." } });
    expect(await setNewsStop("https://givezy.test", "tok", "c1", false, partly)).toEqual({ ok: false, reload: true, message: "We couldn't finish saving that. Some of it may have been saved. Please look again in a moment." });
    const late = async () => ({ status: 200, json: { ok: true, stop: "stop_link", changed: false, undo: null, tooLate: true } });
    expect(await undoNewsStop("https://givezy.test", "tok", "c1", "u-1", late)).toEqual({ ok: true, stop: "stop_link", changed: false, undo: null, tooLate: true });
  });

  it("review of fca21c89: the Undo bar goes once anything else changes the stops, but never clears another bar", async () => {
    const setStop = async (id: string) => {
      changedStop("u1", id, "stop_link");
      return { ok: true as const, stop: "stop_link" as const, changed: true, undo: "u-1" };
    };
    const a = screen();
    await stopWithUndo(setStop, a.show)(message, true);
    expect(a.now()).toMatchObject({ label: "Undo" });
    changedStop("u1", "c2", "stop_link");
    expect(a.now()).toBeNull();
    // Another bar showing (a different action) when the stops change: left alone.
    const b = screen();
    await stopWithUndo(setStop, b.show)(message, true);
    b.show({ text: "Something else" });
    changedStop("u1", "c2", null);
    expect(b.now()).toEqual({ text: "Something else" });
  });

  it("review of fca21c89: an Undo that fails offers Try again, which asks for the same Undo", async () => {
    const asked: unknown[] = [];
    let answer: NewsStopResult = { ok: true, stop: "stop_link", changed: true, undo: "u-1" };
    const setStop = async (id: string, change: boolean | { undo: string }) => (asked.push(change), answer);
    const s = screen();
    await stopWithUndo(setStop, s.show)(message, true);
    answer = { ok: false, message: "We couldn't hear back from Givezy.", reload: true };
    s.now()!.run!();
    await tick();
    expect(s.now()).toMatchObject({ text: "We couldn't hear back from Givezy.", label: "Try again" });
    answer = { ok: true, stop: null, changed: true, undo: null };
    s.now()!.run!();
    await tick();
    expect(asked).toEqual([true, { undo: "u-1" }, { undo: "u-1" }]);
    expect(s.now()).toEqual({ text: "Undone. News and messages from Northcliff Meals Fund can reach you again." });
  });

  it("review of fca21c89: screens asking at once make one request, and an answer older than a saved change isn't used", async () => {
    loadedStops("u9", new Map());
    let calls = 0;
    let release: (m: Map<string, "checkout">) => void = () => {};
    const fetch = () => (calls++, new Promise<Map<string, "checkout">>((r) => (release = r)));
    const one = refreshStops("u9", fetch);
    const two = refreshStops("u9", fetch);
    expect(calls).toBe(1);
    changedStop("u9", "c1", "stop_link");
    release(new Map([["c1", "checkout"]]));
    await Promise.all([one, two]);
    expect(currentStops().map.get("c1")).toBe("stop_link");
    // With no change in between, the answer is used.
    const three = refreshStops("u9", fetch);
    release(new Map([["c1", "checkout"]]));
    await three;
    expect(currentStops().map.get("c1")).toBe("checkout");
  });
});
