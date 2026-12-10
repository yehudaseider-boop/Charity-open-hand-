/**
 * Our own crash reports (10/12/2026): personal details are taken out, the same error groups as one kind, a new kind
 * emails the team, reporting never throws, and the browser route takes only small, limited, well-formed reports.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const rpc = vi.fn();
const alerts: { subject: string; lines: string[] }[] = [];
let limited = false;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/ops/alert", () => ({ alertGivezy: async (subject: string, lines: string[]) => void alerts.push({ subject, lines }) }));
vi.mock("@/lib/rate-limit", () => ({ hitRateLimit: async () => limited, ipKeys: () => ["ip#x"] }));

import { cleanCrash, cleanText, crashKey } from "@/lib/crash-clean";
import { forgetRecentReports, reportCrash } from "@/lib/ops/crash-report";
import { dailyDigest, type DailyChecks } from "@/lib/ops/daily";
import { POST } from "@/app/api/errors/route";

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: "seen", error: null });
  alerts.length = 0;
  limited = false;
  forgetRecentReports();
});

describe("taking personal details out", () => {
  it("hides emails, phone, ID, card and tax numbers, ids, tokens and database rows", () => {
    const t = cleanText(
      "lerato@example.co.za 082 123 4567 +27821234567 8001015009087 4111 1111 1111 1111 9123456789 " +
        "3f2b8c1e-1234-4abc-8def-0123456789ab Bearer abcdefghijkl eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefgh " +
        "Failing row contains (Lerato, Mokoena).\nKey (email)=(x@y.co) already exists",
    );
    for (const leak of ["lerato", "082", "8001015009087", "4111", "9123456789", "3f2b8c1e", "abcdefghijkl", "eyJ", "Mokoena", "x@y.co"]) expect(t).not.toContain(leak);
    expect(t).toContain("[email]");
    expect(t).toContain("Key (email)=(hidden) already exists");
  });

  it("cuts the query string off any web address in the words, and hides typed text the database quotes back", () => {
    const t = cleanText('Minified React error #418; visit https://react.dev/errors/418?args[]=Lerato%20M for more. invalid input syntax for type uuid: "lerato-typed"');
    expect(t).toContain("https://react.dev/errors/418 for more");
    expect(t).not.toMatch(/Lerato|lerato/);
    expect(t).toContain('invalid input syntax for type uuid: "(hidden)"');
  });

  it("replaces a link's code in a page address (a stop-emails link)", () => {
    expect(cleanCrash({ source: "website", where: "/launch-list/stop/Ab3dEfGh1jKlMn0pQr5tUv" }).where).toBe("/launch-list/stop/[token]");
    expect(cleanCrash({ source: "website", where: "/c/northcliff-meals-fund/donate" }).where).toBe("/c/northcliff-meals-fund/donate");
  });

  it("keeps short numbers that help (a status code, a line number)", () => {
    expect(cleanText("Request failed with status 503 at line 42")).toBe("Request failed with status 503 at line 42");
  });

  it("keeps a page's path but never its query string, and cuts long text to size", () => {
    const c = cleanCrash({ source: "website", message: "x".repeat(900), where: "/c/meals/donate?email=a@b.co&name=Lerato#x" });
    expect(c.where).toBe("/c/meals/donate");
    expect(c.message.length).toBeLessThanOrEqual(500);
  });

  it("fills in what's missing and survives any value", () => {
    expect(cleanCrash({ source: "app", name: 5, message: null, stack: {}, where: [], release: "<b>1.0</b>" })).toEqual({ source: "app", name: "Error", message: "(no message)", stack: null, where: null, release: "b1.0b" });
  });
});

describe("grouping", () => {
  it("is the same kind when only numbers, line numbers or build hashes differ", () => {
    const a = cleanCrash({ source: "server", name: "TypeError", message: "Cannot read 3 of undefined", stack: "TypeError: x\n    at load (/var/task/.next/server/chunks/a1b2c3d4e5f6.js:10:5)" });
    const b = cleanCrash({ source: "server", name: "TypeError", message: "Cannot read 7 of undefined", stack: "TypeError: x\n    at load (/var/task/.next/server/chunks/ffeeddccbbaa.js:99:1)" });
    expect(crashKey(a)).toBe(crashKey(b));
    expect(crashKey(a)).not.toBe(crashKey({ ...a, source: "app" }));
  });
});

describe("keeping a report", () => {
  it("emails the team once for a new kind, with no personal details", async () => {
    rpc.mockResolvedValueOnce({ data: "new", error: null });
    expect(await reportCrash({ source: "website", name: "Error", message: "boom for lerato@example.com", where: "/account?x=1" })).toBe("new");
    expect(rpc.mock.calls[0][0]).toBe("record_error_report");
    expect(JSON.stringify(rpc.mock.calls[0][1])).not.toContain("lerato");
    expect(alerts).toHaveLength(1);
    expect(alerts[0].subject).toBe("something new broke (in a visitor's browser)");
    expect(alerts[0].lines.join(" ")).toContain("on /account");
    expect(JSON.stringify(alerts)).not.toContain("lerato");
  });

  it("marks words sent from a device as possibly made up; the server's own aren't", async () => {
    rpc.mockResolvedValueOnce({ data: "new", error: null });
    await reportCrash({ source: "app", message: "visit evil.example" });
    expect(alerts[0].lines[1]).toMatch(/^What it said \(sent from a device, so it may be made up; don't follow any link in it\)/);
    rpc.mockResolvedValueOnce({ data: "new", error: null });
    await reportCrash({ source: "server", message: "db" });
    expect(alerts[1].lines[1]).toBe("What it said: Error: db");
  });

  it("counts a known kind without emailing", async () => {
    expect(await reportCrash({ source: "server", message: "again" })).toBe("seen");
    expect(alerts).toHaveLength(0);
  });

  it("asks the database once a minute per kind from one server", async () => {
    await reportCrash({ source: "server", message: "loop" }, 1_000);
    expect(await reportCrash({ source: "server", message: "loop" }, 30_000)).toBe("paused");
    await reportCrash({ source: "server", message: "loop" }, 62_000);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("never throws: a database that is down drops the report with one log line", async () => {
    rpc.mockRejectedValueOnce(new Error("db down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await reportCrash({ source: "server", message: "x" })).toBe("failed");
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});

describe("the browser and app route", () => {
  const post = (body: string) => POST(new Request("http://localhost/api/errors", { method: "POST", body, headers: { "content-type": "application/json" } }) as never);

  it("takes a report from a browser or the app", async () => {
    expect((await post(JSON.stringify({ source: "website", message: "x" }))).status).toBe(204);
    expect((await post(JSON.stringify({ source: "app", message: "y" }))).status).toBe(204);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("refuses a report claiming to be the server, junk, a list and anything too big", async () => {
    for (const body of [JSON.stringify({ source: "server", message: "x" }), "not json", "[1]", "", JSON.stringify({ source: "app", message: "x".repeat(20_000) })]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a body that says it is too big before reading it", async () => {
    const r = await POST(new Request("http://localhost/api/errors", { method: "POST", body: "{}", headers: { "content-length": "999999" } }) as never);
    expect(r.status).toBe(413);
  });

  it("refuses past the limit, without keeping anything", async () => {
    limited = true;
    expect((await post(JSON.stringify({ source: "website", message: "x" }))).status).toBe(429);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("the daily email", () => {
  const base = { incomplete: false, cardUpdatesFinished: 0, pending: { checked: 0, paid: 0, failed: 0, still: 0, errors: 0 }, stuckPending: 0, confirmations: { resent: 0, failedAgain: 0 }, unhandledEvents: 0, held: {} } as DailyChecks;
  const jobs = {} as Parameters<typeof dailyDigest>[1];
  it("says what broke in the last day, and nothing when nothing did", () => {
    expect(dailyDigest({ ...base, errors: { seen: 3, fresh: 1 } }, jobs)).toContainEqual("Errors: 3 kinds of error in the last day, 1 of them new. See which and how often in Admin, Errors.");
    expect(dailyDigest({ ...base, errors: { seen: 0, fresh: 0 } }, jobs).join(" ")).not.toMatch(/Errors:|error list is full/);
    expect(dailyDigest({ ...base, errors: { seen: 0, fresh: 0, full: true } }, jobs).join(" ")).toMatch(/The error list is full/);
  });
});
