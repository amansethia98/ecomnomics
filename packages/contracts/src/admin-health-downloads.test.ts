import { describe, expect, it } from "vitest";
import { composeAdminPanel } from "./owner-admin.js";

// 11 Dec 2026, made-up names. The Platform health headline counts restaurants with a stored download that night.
const outlets = [
  {
    name: "Outlet 1",
    city: "City",
    active: true,
    zomato: "connected" as const,
    swiggy: "connected" as const,
  },
];
const fetchOf = (runId: string, createdAt: string, status = "stored") => ({
  createdAt,
  platform: "zomato",
  status,
  runId,
  attemptCount: 1,
  periodStart: "2026-12-10",
  outletName: "Outlet 1",
  reportKind: "daily",
});
const tonight = fetchOf("nightly-20261211-0550", "2026-12-11T00:21:00.000Z");
const jobRun = (status: string, startedAt: string, endedAt: string | null) => ({
  status,
  startedAt,
  endedAt,
  costPaise: null,
});

function panel(
  restaurants: Array<{
    name: string;
    fetches?: ReturnType<typeof fetchOf>[];
    runs?: ReturnType<typeof jobRun>[];
    paused?: boolean;
  }>,
  extra: { now?: Date } = {},
) {
  return composeAdminPanel({
    openFindings: 0,
    today: "2026-12-11",
    now: extra.now ?? new Date("2026-12-11T04:00:00.000Z"),
    restaurants: restaurants.map((r, i) => ({
      restaurantId: "r" + i,
      name: r.name,
      outlets: r.paused ? [{ ...outlets[0]!, active: false }] : outlets,
      runs: r.runs ?? [],
      fetches: r.fetches ?? [],
    })),
  });
}

describe("the Platform health headline comes from that night's stored downloads", () => {
  it("says '1 restaurant updated' when the one restaurant stored a download last night and there is no job run", () => {
    expect(panel([{ name: "Restaurant 1", fetches: [tonight] }]).health).toBe(
      "1 restaurant updated",
    );
  });

  it("says 'All 2 restaurants updated' when both stored a download last night", () => {
    expect(
      panel([
        { name: "Restaurant 1", fetches: [tonight] },
        { name: "Restaurant 2", fetches: [tonight] },
      ]).health,
    ).toBe("All 2 restaurants updated");
  });

  it("says '1 of 2 restaurants updated' when only one of two stored a download last night", () => {
    expect(
      panel([
        { name: "Restaurant 1", fetches: [tonight] },
        { name: "Restaurant 2", fetches: [] },
      ]).health,
    ).toBe("1 of 2 restaurants updated");
  });

  it("says '0 of 1 restaurants updated' when last night's downloads all failed", () => {
    const failed = fetchOf("nightly-20261211-0550", "2026-12-11T00:21:00.000Z", "download_failed");
    expect(panel([{ name: "Restaurant 1", fetches: [failed] }]).health).toBe(
      "0 of 1 restaurants updated",
    );
  });

  it("leaves a paused restaurant out of the count", () => {
    expect(
      panel([
        { name: "Restaurant 1", fetches: [tonight] },
        { name: "Restaurant 2", fetches: [], paused: true },
      ]).health,
    ).toBe("1 restaurant updated");
  });

  it("does not follow a job run: a finished job run with no stored download gives no headline", () => {
    const p = panel([
      {
        name: "Restaurant 1",
        runs: [jobRun("succeeded", "2026-12-11T00:20:30.000Z", "2026-12-11T00:23:10.000Z")],
      },
    ]);
    expect(p.health).toBe("");
  });

  it("does not follow a job run that is still going", () => {
    const p = panel([
      {
        name: "Restaurant 1",
        fetches: [tonight],
        runs: [jobRun("running", "2026-12-11T00:20:30.000Z", null)],
      },
    ]);
    expect(p.health).toBe("1 restaurant updated");
  });

  it("does not count a download from an older night", () => {
    const older = fetchOf("nightly-20261207-0550", "2026-12-07T00:21:00.000Z");
    expect(panel([{ name: "Restaurant 1", fetches: [older] }]).health).toBe("");
  });

  it("leaves the headline out in the alarm state, so no big dash sits under the alarm", () => {
    const p = composeAdminPanel({
      openFindings: 0,
      today: "2026-12-11",
      now: new Date("2026-12-11T04:00:00.000Z"),
      restaurants: [
        {
          restaurantId: "r1",
          name: "Restaurant 1",
          outlets,
          runs: [],
          fetches: [fetchOf("nightly-20261210-0550", "2026-12-10T00:21:00.000Z")],
          fetchRunCount: 1,
          fetchRunStarts: ["2026-12-10T00:20:00.000Z"],
        },
      ],
    });
    expect(p.didntStart).toEqual({ day: "2026-12-11" });
    // the shown night is Thu 10 Dec, which has a download, so the headline still describes that night
    expect(p.health).toBe("1 restaurant updated");
    expect(p.night?.startedAt).toBe("2026-12-10T00:20:00.000Z");
  });

  it("leaves the headline out in the alarm state when no night is shown at all", () => {
    const p = composeAdminPanel({
      openFindings: 0,
      today: "2026-12-11",
      now: new Date("2026-12-11T04:00:00.000Z"),
      restaurants: [
        {
          restaurantId: "r1",
          name: "Restaurant 1",
          outlets,
          runs: [],
          fetches: [],
          fetchRunCount: 1,
          fetchRunStarts: ["2026-12-08T00:20:00.000Z"],
        },
      ],
    });
    expect(p.didntStart).toEqual({ day: "2026-12-11" });
    expect(p.health).toBe("");
  });
});
