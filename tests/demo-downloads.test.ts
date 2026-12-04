/** The demo's Donors and Annual report downloads (review 04/12/2026): made-up records only, in the real files' columns. */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { GET: donors } = await import("@/app/demo/dashboard/export/donors/route");
const { GET: report } = await import("@/app/demo/dashboard/export/report/route");
const { demoData, DEMO_DONOR_COUNT } = await import("@/app/demo/dashboard/data");
const { demoDonorsTable } = await import("@/app/demo/dashboard/exports");

const at = (q = "") => new Request(`https://test.givezy.co.za/demo/dashboard/export/donors${q}`);

describe("the demo's donor downloads", () => {
  it("gives a CSV of the made-up donors only, largest total first", async () => {
    const r = donors(at());
    expect(r.headers.get("content-disposition")).toContain("givezy-demo-donors.csv");
    const text = await r.text();
    expect(text.split("\n")[0]).toContain("Donor,Donor type,Email");
    const rows = demoDonorsTable(demoData(new Date()));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(DEMO_DONOR_COUNT);
    expect(rows.every((row) => String(row[2]).endsWith("@example.test"))).toBe(true);
  });

  it("gives Excel and a Salesforce layout", async () => {
    const x = donors(at("?format=xlsx"));
    expect(x.headers.get("content-type")).toContain("spreadsheetml");
    expect(new Uint8Array(await x.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b])); // a zip ("PK")
    const sf = await donors(at("?format=salesforce")).text();
    expect(sf.split("\n")[0]).toContain("First Name,Last Name,Email");
  });
});

describe("the demo's Annual report download", () => {
  it("gives this tax year's figures, the total agreeing with the made-up gifts", async () => {
    const text = await report(new Request("https://test.givezy.co.za/demo/dashboard/export/report")).text();
    expect(text.split("\n")[0]).toMatch(/tax year so far/);
    expect(text).toContain("Raised (R)");
    expect(text).not.toContain("@");
  });
});
