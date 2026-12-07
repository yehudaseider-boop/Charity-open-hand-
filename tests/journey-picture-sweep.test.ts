/**
 * The nightly clean-up of journey pictures nothing uses (Yehuda 07/12/2026): only a `journey-*` picture at least a week
 * old that no journey email, recorded action or possibly-sent email can have goes; anything it can't read keeps the
 * files; a few charities a night, in turn, by the deadline. The database and storage are in-memory stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
type Row = Record<string, unknown>;
const audits: Row[] = [];
vi.mock("@/lib/audit", () => ({ logAudit: async (e: Row) => void audits.push(e) }));

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-08T00:30:00Z");
let clock = NOW;

type StoredFile = { path: string; created_at: string };
let files: StoredFile[];
let charities: string[];
/** journey_id and position: left out, made up from the step's place in the list (each its own journey, place 1). */
let steps: { charity_id: string; image_path: string | null; journey_id?: string; position?: number }[];
/** Runs once, after the first page of journey emails is read (a journey saved between two pages). */
let afterFirstStepsPage: (() => void) | null = null;
const stepsRead: string[] = [];
let actions: { charity_id: string; undo: unknown; details: unknown }[];
/** image_path: the picture the email carried ('' none); left out (null) for a send that didn't record it. */
let sends: { charity_id: string; created_at: string; image_path?: string | null }[];
/** Before migration 20261207000003: the send log has no picture column. */
let sendsHavePictures: boolean;
const sendReads: string[] = [];
/** Tables (or "list", "remove") that fail, for these charities ("*" for all). */
let failing: Map<string, Set<string>>;
let msPerList = 0;
const listed: string[] = [];

const fails = (what: string, charityId: string) => failing.get(what)?.has(charityId) || failing.get(what)?.has("*");

function table(name: string) {
  const filters: [string, unknown][] = [];
  const isNull: string[] = [];
  const within: [string, unknown[]][] = [];
  let selected = "";
  let after = "";
  let orFilter = "";
  let limit = Infinity;
  let from = 0;
  let desc = false;
  const q: Record<string, unknown> = {
    select: (cols?: string) => ((selected = cols ?? ""), q),
    eq: (c: string, v: unknown) => (filters.push([c, v]), q),
    is: (c: string, v: unknown) => (expect(v).toBeNull(), isNull.push(c), q),
    in: (c: string, v: unknown[]) => (within.push([c, v]), q),
    not: () => q,
    or: (f: string) => ((orFilter = f), q),
    gt: (_c: string, v: string) => ((after = v), q),
    order: (_c: string, o?: { ascending?: boolean }) => ((desc = o?.ascending === false), q),
    limit: (n: number) => ((limit = n), q),
    range: (a: number, b: number) => ((from = a), (limit = b - a + 1), q),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
      const charityId = String(filters.find(([c]) => c === "charity_id")?.[1] ?? "");
      if (fails(name, charityId)) return Promise.resolve({ data: null, error: { code: "XX000", message: `${name} unreadable` } }).then(ok, bad);
      let rows: Row[];
      if (name === "charities") rows = [...charities].sort().filter((id) => id > after).map((id) => ({ id }));
      else if (name === "charity_journey_steps") {
        // Keyed like the database: (journey_id, position), in order, after the last one read (the "or" filter).
        const keyed = steps
          .map((s, i) => ({ ...s, journey_id: s.journey_id ?? `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`, position: s.position ?? 1 }))
          .filter((s) => s.charity_id === charityId && s.image_path !== null)
          .sort((a, b) => a.journey_id.localeCompare(b.journey_id) || a.position - b.position);
        const m = /^journey_id\.gt\.([^,]+),and\(journey_id\.eq\.([^,]+),position\.gt\.(\d+)\)$/.exec(orFilter);
        if (orFilter && (!m || m[1] !== m[2])) throw new Error(`unexpected filter ${orFilter}`);
        rows = m ? keyed.filter((s) => s.journey_id > m[1] || (s.journey_id === m[1] && s.position > Number(m[3]))) : keyed;
        stepsRead.push(orFilter);
        if (stepsRead.length === 1 && afterFirstStepsPage) {
          const run = afterFirstStepsPage;
          afterFirstStepsPage = null;
          queueMicrotask(run);
        }
      }
      else if (name === "charity_actions") rows = actions.filter((a) => a.charity_id === charityId);
      else if (name === "charity_journey_sends") {
        const asks = [selected, ...isNull, ...within.map(([c]) => c)].join(",");
        sendReads.push(asks);
        if (!sendsHavePictures && asks.includes("image_path")) {
          return Promise.resolve({ data: null, error: { code: "42703", message: 'column charity_journey_sends.image_path does not exist' } }).then(ok, bad);
        }
        rows = sends
          .filter((s) => s.charity_id === charityId)
          .filter((s) => isNull.every((c) => (s[c as "image_path"] ?? null) === null))
          .filter((s) => within.every(([c, v]) => v.includes(s[c as "image_path"])))
          .sort((a, b) => (desc ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at)));
        if (!sendsHavePictures) rows = rows.map(({ image_path: _, ...r }) => r);
      }
      else throw new Error(`unexpected table ${name}`);
      // Like the database, a read returns at most 1 000 rows (PostgREST's max_rows).
      return Promise.resolve({ data: rows.slice(from, from + Math.min(limit, 1_000)).map((r) => ({ ...r })), error: null }).then(ok, bad);
    },
  };
  return q;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: table,
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe("charity-public");
        return {
          list: async (folder: string, o: { limit: number; offset: number; search: string }) => {
            listed.push(folder);
            clock += msPerList;
            if (fails("list", folder)) return { data: null, error: { message: "storage unreachable" } };
            const inFolder = files
              .filter((f) => f.path.startsWith(`${folder}/`) && f.path.slice(folder.length + 1).startsWith(o.search))
              .sort((a, b) => a.path.localeCompare(b.path))
              .slice(o.offset, o.offset + o.limit)
              .map((f) => ({ name: f.path.slice(folder.length + 1), id: `obj-${f.path}`, created_at: f.created_at, updated_at: f.created_at, last_accessed_at: null, metadata: {} }));
            return { data: inFolder, error: null };
          },
          remove: async (paths: string[]) => {
            if (fails("remove", paths[0].split("/")[0])) return { data: null, error: { message: "remove refused" } };
            const gone = files.filter((f) => paths.includes(f.path));
            files = files.filter((f) => !paths.includes(f.path));
            return { data: gone.map((f) => ({ name: f.path })), error: null };
          },
        };
      },
    },
  }),
}));

const { sweepJourneyPictures, pictureSweepProblem, startingPlace } = await import("@/lib/charity/journey-picture-sweep");

const charity = (n: number) => `c0000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
let seq = 0;
/** A journey picture this many days old in the charity's folder. */
const picture = (c: number, daysOld: number, ext = "jpg") => {
  const path = `${charity(c)}/journey-a0000000-0000-0000-0000-${String(++seq).padStart(12, "0")}.${ext}`;
  files.push({ path, created_at: new Date(NOW - daysOld * DAY).toISOString() });
  return path;
};
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
const run = (deadline = Date.now() + 5_000, max?: number) => sweepJourneyPictures(deadline, max, new Date(NOW));

beforeEach(() => {
  seq = 0;
  files = [];
  charities = [charity(1)];
  steps = [];
  afterFirstStepsPage = null;
  stepsRead.length = 0;
  actions = [];
  sends = [];
  sendsHavePictures = true;
  sendReads.length = 0;
  failing = new Map();
  msPerList = 0;
  listed.length = 0;
  audits.length = 0;
  clock = NOW;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the nightly clean-up of unused journey pictures", () => {
  it("removes an old picture nothing uses, with one count-only audit entry", async () => {
    const unused = picture(1, 10);
    const r = await run();
    expect(r).toEqual({ charities: 1, picturesRemoved: 1, keptMaybeSent: 0, failed: 0, finished: true });
    expect(files.map((f) => f.path)).not.toContain(unused);
    expect(audits).toEqual([{ actorUserId: null, action: "charity.journey_pictures_removed", entityType: "charity", entityId: charity(1), details: { picturesRemoved: 1, by: "nightly" } }]);
    expect(pictureSweepProblem(r)).toBeNull();
  });

  it("keeps a picture any journey email has, switched on or off, of any journey", async () => {
    const inGeneral = picture(1, 30);
    const inCampaign = picture(1, 30, "png");
    steps = [
      { charity_id: charity(1), image_path: inGeneral },
      { charity_id: charity(1), image_path: null },
      { charity_id: charity(1), image_path: inCampaign },
    ];
    const r = await run();
    expect(r).toMatchObject({ picturesRemoved: 0, failed: 0 });
    expect(files.map((f) => f.path)).toEqual([inGeneral, inCampaign]);
    expect(audits).toEqual([]);
  });

  it("keeps a picture Undo could put back (named in a recorded action)", async () => {
    const before = picture(1, 9);
    actions = [{ charity_id: charity(1), undo: { type: "journey", before: { steps: [{ subject: "Hi", imagePath: before }] }, after: { steps: [] } }, details: {} }];
    expect(await run()).toMatchObject({ picturesRemoved: 0 });
    expect(files).toHaveLength(1);
  });

  it("keeps everything for a charity whose recorded actions fill a whole read (1 000 rows): it can't prove a picture is free", async () => {
    picture(1, 10);
    actions = Array.from({ length: 1_000 }, () => ({ charity_id: charity(1), undo: null, details: {} }));
    expect(await run()).toMatchObject({ picturesRemoved: 0, failed: 1 });
    expect(files).toHaveLength(1);
  });

  it("keeps a picture less than a week old, however unused", async () => {
    picture(1, 6.9);
    picture(1, 0);
    expect(await run()).toMatchObject({ picturesRemoved: 0, keptMaybeSent: 0 });
    expect(files).toHaveLength(2);
  });

  it("keeps a picture that existed when a journey email went (it may be in an inbox), and removes one uploaded after the last", async () => {
    const beforeSend = picture(1, 20);
    const afterSend = picture(1, 10);
    sends = [
      { charity_id: charity(1), created_at: at(25) },
      { charity_id: charity(1), created_at: at(15) },
      // Another charity's emails say nothing about this one's pictures.
      { charity_id: charity(2), created_at: at(1) },
    ];
    const r = await run();
    expect(r).toEqual({ charities: 1, picturesRemoved: 1, keptMaybeSent: 1, failed: 0, finished: true });
    expect(files.map((f) => f.path)).toEqual([beforeSend]);
    expect(files.map((f) => f.path)).not.toContain(afterSend);
  });

  it("an email logged within the hour before an upload counts as maybe having it", async () => {
    picture(1, 10);
    sends = [{ charity_id: charity(1), created_at: new Date(NOW - 10 * DAY - 30 * 60_000).toISOString() }];
    expect(await run()).toMatchObject({ picturesRemoved: 0, keptMaybeSent: 1 });
  });

  describe("the send log names each email's picture (07/12/2026)", () => {
    it("removes an old picture when every later email recorded a different picture, or none", async () => {
      const old = picture(1, 20);
      const other = picture(1, 30);
      steps = [{ charity_id: charity(1), image_path: other }];
      sends = [
        { charity_id: charity(1), created_at: at(15), image_path: other },
        { charity_id: charity(1), created_at: at(12), image_path: "" },
        // Unrecorded, but before the picture was uploaded: it can't have carried it.
        { charity_id: charity(1), created_at: at(25), image_path: null },
      ];
      const r = await run();
      expect(r).toEqual({ charities: 1, picturesRemoved: 1, keptMaybeSent: 0, failed: 0, finished: true });
      expect(files.map((f) => f.path)).toEqual([other]);
      expect(files.map((f) => f.path)).not.toContain(old);
    });

    it("keeps a picture a send names, however long ago and whatever came after", async () => {
      const sent = picture(1, 40);
      sends = [
        { charity_id: charity(1), created_at: at(35), image_path: sent },
        { charity_id: charity(1), created_at: at(2), image_path: "" },
      ];
      expect(await run()).toMatchObject({ picturesRemoved: 0, keptMaybeSent: 1, failed: 0 });
      expect(files.map((f) => f.path)).toEqual([sent]);
    });

    it("keeps a picture when a later send didn't record its picture (logged before the change)", async () => {
      const maybe = picture(1, 20);
      sends = [
        { charity_id: charity(1), created_at: at(15), image_path: null },
        { charity_id: charity(1), created_at: at(5), image_path: "" },
      ];
      expect(await run()).toMatchObject({ picturesRemoved: 0, keptMaybeSent: 1, failed: 0 });
      expect(files.map((f) => f.path)).toEqual([maybe]);
    });

    it("a picture many emails named (more than one read) is still found among others", async () => {
      const busy = picture(1, 20);
      const quiet = picture(1, 20);
      const unused = picture(1, 20);
      sends = [
        ...Array.from({ length: 1_200 }, (_, i) => ({ charity_id: charity(1), created_at: at(10 - i / 1_000), image_path: busy })),
        { charity_id: charity(1), created_at: at(3), image_path: quiet },
      ];
      expect(await run()).toMatchObject({ picturesRemoved: 1, keptMaybeSent: 2, failed: 0 });
      expect(files.map((f) => f.path)).toEqual([busy, quiet]);
      expect(files.map((f) => f.path)).not.toContain(unused);
    });

    it("before the migration (no picture column) every send counts as unrecorded: the older rule, nothing fails", async () => {
      sendsHavePictures = false;
      const beforeSend = picture(1, 20);
      picture(1, 10);
      sends = [{ charity_id: charity(1), created_at: at(15), image_path: "" }];
      expect(await run()).toEqual({ charities: 1, picturesRemoved: 1, keptMaybeSent: 1, failed: 0, finished: true });
      expect(files.map((f) => f.path)).toEqual([beforeSend]);
      expect(sendReads.some((r) => r.includes("image_path"))).toBe(true);
    });
  });

  it("never touches logos, covers, photos or other names in the folder, or another charity's folder", async () => {
    files = [
      { path: `${charity(1)}/logo-1.jpg`, created_at: at(90) },
      { path: `${charity(1)}/cover-2.2400x1800.jpg`, created_at: at(90) },
      { path: `${charity(1)}/journey-not-a-uuid.jpg`, created_at: at(90) },
      { path: `${charity(1)}/journey-a0000000-0000-0000-0000-000000000009.gif`, created_at: at(90) },
    ];
    expect(await run()).toMatchObject({ picturesRemoved: 0 });
    expect(files).toHaveLength(4);
  });

  it("removes nothing when the folder can't be listed, and says so", async () => {
    picture(1, 10);
    failing.set("list", new Set(["*"]));
    const r = await run();
    expect(r).toEqual({ charities: 0, picturesRemoved: 0, keptMaybeSent: 0, failed: 1, finished: true });
    expect(files).toHaveLength(1);
    expect(audits).toEqual([]);
    expect(pictureSweepProblem(r)).toBe(
      "Unused journey pictures could not be checked or removed for 1 charity tonight. They are kept as they are, nothing else changed, and the next nightly run tries again.",
    );
  });

  it("reads every journey email, more than one page of them, so a picture on the 1 001st is kept", async () => {
    const kept = picture(1, 10);
    const unused = picture(1, 10);
    for (let n = 0; n < 1_000; n++) steps.push({ charity_id: charity(1), image_path: `${charity(1)}/journey-other-${n}.jpg` });
    steps.push({ charity_id: charity(1), image_path: kept });
    const r = await run();
    expect(r).toMatchObject({ picturesRemoved: 1, failed: 0 });
    expect(files.map((f) => f.path)).toEqual([kept]);
    expect(unused).not.toBe(kept);
  });

  it("keeps a picture on a later page when a journey is saved between pages (shorter, so the rows move up)", async () => {
    const kept = picture(1, 10);
    const journey = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
    for (let n = 0; n < 1_000; n++) steps.push({ charity_id: charity(1), image_path: `${charity(1)}/journey-other-${n}.jpg`, journey_id: journey(n), position: 1 });
    steps.push({ charity_id: charity(1), image_path: kept, journey_id: journey(1_000), position: 1 });
    // Between the pages, an email early in the list is removed: counting rows, the kept picture's email would move
    // back into the first page's range and never be read.
    afterFirstStepsPage = () => {
      steps.splice(0, 1);
    };
    const r = await run();
    expect(r).toMatchObject({ picturesRemoved: 0, failed: 0 });
    expect(files.map((f) => f.path)).toEqual([kept]);
    expect(stepsRead).toHaveLength(2);
    expect(stepsRead[1]).toMatch(/^journey_id\.gt\./);
  });

  it.each(["charity_journey_steps", "charity_actions", "charity_journey_sends"])("removes nothing when %s can't be read", async (name) => {
    picture(1, 10);
    failing.set(name, new Set([charity(1)]));
    expect(await run()).toMatchObject({ picturesRemoved: 0, failed: 1 });
    expect(files).toHaveLength(1);
  });

  it("one charity failing doesn't stop the others; a refused delete keeps its files", async () => {
    charities = [charity(1), charity(2), charity(3)];
    picture(1, 10);
    const kept = picture(2, 10);
    picture(3, 10);
    failing.set("remove", new Set([charity(2)]));
    const r = await run();
    expect(r).toEqual({ charities: 2, picturesRemoved: 2, keptMaybeSent: 0, failed: 1, finished: true });
    expect(files.map((f) => f.path)).toEqual([kept]);
    expect(audits.map((a) => a.entityId).sort()).toEqual([charity(1), charity(3)]);
  });

  it("when the charities can't be read at all, it throws and the alert says nothing was removed", async () => {
    picture(1, 10);
    failing.set("charities", new Set(["*"]));
    await expect(run()).rejects.toThrow();
    expect(files).toHaveLength(1);
    expect(pictureSweepProblem({ failed: true })).toBe(
      "Unused journey pictures could not be checked tonight. Nothing was removed and they are kept as they are; the next nightly run tries again.",
    );
  });

  it("stops at the deadline: nothing once time is up, and part-way when listing runs long", async () => {
    charities = [1, 2, 3, 4].map(charity);
    [1, 2, 3, 4].forEach((c) => picture(c, 10));
    expect(await run(Date.now() - 1)).toEqual({ charities: 0, picturesRemoved: 0, keptMaybeSent: 0, failed: 0, finished: false });
    expect(files).toHaveLength(4);
    // Each folder takes a second to list; two and a half seconds are left: two folders tonight.
    msPerList = 1_000;
    const r = await run(Date.now() + 2_500);
    expect(r.finished).toBe(false);
    expect(listed.length).toBeLessThanOrEqual(3);
    expect(files.length).toBeGreaterThanOrEqual(2);
  });

  it("does at most the night's cap of charities, starting further on each night so all come round", async () => {
    charities = [1, 2, 3, 4, 5].map(charity);
    const r = await run(Date.now() + 5_000, 2);
    expect(r.finished).toBe(false);
    expect(new Set(listed).size).toBe(2);
    const nights = Array.from({ length: 5 }, (_, d) => startingPlace(5, new Date(NOW + d * DAY), 2));
    const covered = new Set(nights.flatMap((s) => [s, (s + 1) % 5]));
    expect(covered.size).toBe(5);
    expect(startingPlace(0, new Date(NOW), 2)).toBe(0);
  });
});

describe("the nightly job and the picture sweep", () => {
  const runNight = async (sweep: () => Promise<unknown>) => {
    vi.resetModules();
    const alerts: string[][] = [];
    vi.doMock("@/lib/ops/alert", () => ({ cronAllowed: () => true, alertGivezy: async (_s: string, lines: string[]) => (alerts.push(lines), "sent") }));
    vi.doMock("@/lib/ops/rest-window", () => ({ jobsResting: () => false, REST_SKIP_LOG: "" }));
    vi.doMock("@/lib/charity/left-over-donors", () => ({ sweepLeftOverDonors: async () => ({ removed: 0, finished: true }) }));
    vi.doMock("@/lib/charity/invite-sweep", () => ({ sweepExpiredInvites: async () => ({ removed: 0, finished: true }), inviteSweepProblem: () => null }));
    vi.doMock("@/lib/charity/empty-proof-sweep", () => ({ sweepEmptyProofs: async () => ({ charities: 0, proofsRemoved: 0, failed: 0, finished: true }), proofSweepProblem: () => null }));
    vi.doMock("@/lib/ops/vercel-housekeeping", () => ({ runVercelHousekeeping: async () => ({ nightlyBuild: "off", cleanup: { off: true } }), housekeepingProblems: () => [] }));
    vi.doMock("@/lib/charity/journey-picture-sweep", async () => ({ ...(await vi.importActual<object>("@/lib/charity/journey-picture-sweep")), sweepJourneyPictures: sweep }));
    const { GET } = await import("@/app/api/jobs/nightly/route");
    const res = await GET(new Request("https://x.test/api/jobs/nightly") as never);
    return { res, alerts };
  };

  it("reports what it did and alerts nobody when it went well", async () => {
    const { res, alerts } = await runNight(async () => ({ charities: 3, picturesRemoved: 2, keptMaybeSent: 1, failed: 0, finished: false }));
    expect(res.status).toBe(200);
    expect(alerts).toEqual([]);
    expect((await res.json()).journeyPictures).toEqual({ charities: 3, picturesRemoved: 2, keptMaybeSent: 1, failed: 0, finished: false });
  });

  it("tells Givezy when a charity's pictures could not be checked, or the sweep could not run", async () => {
    const some = await runNight(async () => ({ charities: 1, picturesRemoved: 0, keptMaybeSent: 0, failed: 2, finished: true }));
    expect(some.res.status).toBe(500);
    expect(some.alerts).toEqual([[expect.stringMatching(/^Unused journey pictures could not be checked or removed for 2 charities tonight\./)]]);
    const none = await runNight(async () => {
      throw new Error("database down");
    });
    expect(none.res.status).toBe(500);
    expect(none.alerts).toEqual([[expect.stringMatching(/^Unused journey pictures could not be checked tonight\./)]]);
  });
});
