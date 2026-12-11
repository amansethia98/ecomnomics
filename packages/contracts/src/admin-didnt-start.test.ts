import { describe, expect, it } from "vitest";
import { composeAdminPanel, panelFromAdminRows } from "./owner-admin.js";

// 11 Dec 2026. The nightly job runs at 05:50 IST and is expected to have posted by 07:00 IST (= 01:30 UTC).
const outlets = [
  {
    name: "Outlet 1",
    city: "City",
    active: true,
    zomato: "connected" as const,
    swiggy: "connected" as const,
  },
];
const AT_7 = new Date("2026-12-11T01:30:00.000Z");
const AT_0659 = new Date("2026-12-11T01:29:59.000Z");
const fetchOf = (runId: string, createdAt: string, status = "stored", attemptCount = 1) => ({
  createdAt,
  platform: "zomato",
  status,
  runId,
  attemptCount,
  periodStart: "2026-12-10",
  outletName: "Outlet 1",
  reportKind: "daily",
});
const yesterdayFetch = fetchOf("nightly-20261210-0550", "2026-12-10T00:21:00.000Z");
const tonightFetch = fetchOf("nightly-20261211-0550", "2026-12-11T00:21:00.000Z");

function panel(over: {
  now?: Date;
  fetchRunCount?: number;
  fetchRunStarts?: string[];
  fetches?: ReturnType<typeof fetchOf>[];
  paused?: boolean;
}) {
  return composeAdminPanel({
    openFindings: 0,
    today: "2026-12-11",
    now: over.now ?? AT_7,
    restaurants: [
      {
        restaurantId: "r1",
        name: "Restaurant 1",
        outlets: over.paused ? [{ ...outlets[0]!, active: false }] : outlets,
        runs: [],
        fetches: over.fetches ?? [yesterdayFetch],
        fetchRunCount: over.fetchRunCount ?? 3,
        fetchRunStarts: over.fetchRunStarts ?? ["2026-12-10T00:20:00.000Z"],
      },
    ],
  });
}

describe("the Didn't start alarm fires only on proof", () => {
  it("fires at 07:00 IST when there is no run row for the night, the run table has had rows, and no download is stored for the night", () => {
    const p = panel({});
    expect(p.didntStart).toEqual({ day: "2026-12-11" });
    expect(p.needsYou).toBe(true);
  });

  it("does not fire when the fetch-run table has never had a row (before the first post, so before Saturday)", () => {
    const p = panel({ fetchRunCount: 0, fetchRunStarts: [] });
    expect(p.didntStart).toBeNull();
    expect(p.needsYou).toBe(false);
  });

  it("does not fire when a download is stored for the night", () => {
    expect(panel({ fetches: [yesterdayFetch, tonightFetch] }).didntStart).toBeNull();
  });

  it("does not fire when a fetch-run row exists for the night, even with no download yet", () => {
    expect(
      panel({ fetchRunStarts: ["2026-12-11T00:20:05.000Z", "2026-12-10T00:20:00.000Z"] })
        .didntStart,
    ).toBeNull();
  });

  it("does not fire before 07:00 IST", () => {
    expect(panel({ now: AT_0659 }).didntStart).toBeNull();
  });

  it("does not fire on a failed download for the night either, because a failed row proves the job started", () => {
    const failed = fetchOf(
      "nightly-20261211-0550",
      "2026-12-11T00:21:00.000Z",
      "download_failed",
      3,
    );
    expect(panel({ fetches: [yesterdayFetch, failed] }).didntStart).toBeNull();
  });

  it("still fires with an older run row (yesterday's) and a manual-run download from yesterday", () => {
    expect(panel({ fetchRunStarts: ["2026-12-10T00:20:00.000Z"], fetches: [] }).didntStart).toEqual(
      {
        day: "2026-12-11",
      },
    );
  });

  it("does not fire when every restaurant is paused", () => {
    expect(panel({ paused: true }).didntStart).toBeNull();
  });

  it("does not fire when the page is read on a different day than the night it describes", () => {
    const p = composeAdminPanel({
      openFindings: 0,
      today: "2026-12-11",
      now: new Date("2026-12-12T03:00:00.000Z"),
      restaurants: [
        {
          restaurantId: "r1",
          name: "Restaurant 1",
          outlets,
          runs: [],
          fetches: [yesterdayFetch],
          fetchRunCount: 3,
          fetchRunStarts: [],
        },
      ],
    });
    expect(p.didntStart).toBeNull();
  });

  it("reads the run count the API sends, even when no recent fetch-run rows came with it", () => {
    const rows = (fetchRunCount: number) => [
      {
        restaurantId: "r1",
        name: "Restaurant 1",
        outlets: [{ ...outlets[0]!, zomato: { resId: "1" }, swiggy: { rid: "1" } }],
        jobRuns: [],
        fetches: [yesterdayFetch],
        fetchRuns: [],
        fetchRunCount,
      },
    ];
    expect(panelFromAdminRows(rows(2), 0, AT_7).didntStart).toEqual({ day: "2026-12-11" });
    expect(panelFromAdminRows(rows(0), 0, AT_7).didntStart).toBeNull();
  });
});

describe("the fallback row agrees with its headline", () => {
  const two = (fetches: ReturnType<typeof fetchOf>[]) =>
    composeAdminPanel({
      openFindings: 0,
      today: "2026-12-11",
      now: AT_7,
      restaurants: [
        { restaurantId: "r1", name: "Restaurant 1", outlets, runs: [], fetches },
        { restaurantId: "r2", name: "Restaurant 2", outlets, runs: [], fetches: [] },
      ],
    });

  it("gives Result, Tries, Rows and Time from the same downloads and the same night as the headline", () => {
    const p = two([
      fetchOf("nightly-20261211-0550", "2026-12-11T00:21:00.000Z", "stored", 1),
      fetchOf("nightly-20261211-0550", "2026-12-11T00:21:00.000Z", "download_failed", 3),
    ]);
    expect(p.downloads).toEqual({ ok: 1, total: 2 });
    expect(p.night).toEqual({
      startedAt: "2026-12-11T00:20:00.000Z",
      endedAt: "2026-12-11T00:21:00.000Z",
    });
    expect(p.runs[0]).toMatchObject({ state: "partial", tries: 4, rows: 1, minutes: 1 });
    // the headline's counts are the sum of the rows' counts
    const rows = p.runs.reduce((sum, run) => sum + (run.rows ?? 0), 0);
    expect(rows).toBe(p.downloads?.ok);
  });

  it("counts Time in the same clock minutes the headline shows (05:50 to 05:51 is 1 min, even at 05:51:30)", () => {
    const p = two([fetchOf("nightly-20261211-0550", "2026-12-11T00:21:30.000Z")]);
    expect(p.runs[0]?.minutes).toBe(1);
  });

  it("shows no data in every field for a restaurant that has nothing stored for that night", () => {
    const p = two([fetchOf("nightly-20261211-0550", "2026-12-11T00:21:00.000Z")]);
    expect(p.runs[0]).toMatchObject({ state: "done", tries: 1, rows: 1, minutes: 1 });
    expect(p.runs[1]).toMatchObject({ state: "no_data", tries: null, rows: null, minutes: null });
  });

  it("uses only the newest night's downloads, never an older night's, for a restaurant", () => {
    const p = two([
      fetchOf("nightly-20261210-0550", "2026-12-10T00:25:00.000Z", "stored", 5),
      fetchOf("nightly-20261211-0550", "2026-12-11T00:21:00.000Z"),
    ]);
    expect(p.runs[0]).toMatchObject({ tries: 1, rows: 1 });
  });

  it("is a failed row when nothing was stored and a done row when everything was", () => {
    const failed = two([
      fetchOf("nightly-20261211-0550", "2026-12-11T00:21:00.000Z", "download_failed", 3),
    ]);
    expect(failed.runs[0]).toMatchObject({ state: "failed", tries: 3, rows: 0 });
    expect(failed.downloads).toEqual({ ok: 0, total: 1 });
  });
});
