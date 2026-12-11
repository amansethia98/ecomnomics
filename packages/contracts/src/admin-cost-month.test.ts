import { describe, expect, it } from "vitest";
import { composeAdminPanel } from "./owner-admin.js";

// The real case on 11 Dec 2026, with made-up names: the only job runs with a cost are two payout-parser runs from 11 Nov
// (12647 + 9939 = 22586 paise). Nothing ran with a cost in December. The nightly fetch job itself posts no cost to the app.
const outlets = [
  {
    name: "Outlet 1",
    city: "City",
    active: true,
    zomato: "connected" as const,
    swiggy: "connected" as const,
  },
];
const novRuns = [
  {
    status: "succeeded",
    startedAt: "2026-11-11T14:44:00.000Z",
    endedAt: "2026-11-11T14:50:06.000Z",
    costPaise: 12647,
  },
  {
    status: "succeeded",
    startedAt: "2026-11-11T14:51:00.000Z",
    endedAt: "2026-11-11T14:56:18.000Z",
    costPaise: 9939,
  },
  {
    status: "succeeded",
    startedAt: "2026-11-11T16:32:00.000Z",
    endedAt: "2026-11-11T16:34:06.000Z",
    costPaise: null,
  },
];
// nightly-20261211-0550 = 11 Dec, 05:50 IST
const lastNightFetch = {
  createdAt: "2026-12-11T00:21:00.000Z",
  platform: "zomato",
  status: "stored",
  runId: "nightly-20261211-0550",
  attemptCount: 1,
  periodStart: "2026-12-10",
  outletName: "Outlet 1",
  reportKind: "daily",
};
const oldNightFetch = {
  ...lastNightFetch,
  createdAt: "2026-12-07T00:21:00.000Z",
  runId: "nightly-20261207-0550",
  periodStart: "2026-12-06",
};

function panel(
  runs: ReadonlyArray<{
    status: string;
    startedAt: string;
    endedAt: string | null;
    costPaise: number | null;
  }>,
  today: string,
  fetches: ReadonlyArray<typeof lastNightFetch> = [lastNightFetch],
) {
  return composeAdminPanel({
    openFindings: 0,
    today,
    restaurants: [{ restaurantId: "r1", name: "Restaurant 1", outlets, runs, fetches }],
  });
}

describe("admin figures describe the night or month they claim", () => {
  it("does not call November job-run cost 'this month' in December (Platform health and Restaurants table)", () => {
    const p = panel(novRuns, "2026-12-11");
    expect(p.costsPaise).toBeNull();
    expect(p.restaurants[0]?.costPaise).toBeNull();
  });

  it("does not show an older day's job-run cost as last night's AI cost", () => {
    expect(panel(novRuns, "2026-12-11").runs[0]?.costPaise).toBeNull();
  });

  it("builds Result and Time from last night's stored downloads, not from an older job run", () => {
    const row = panel(novRuns, "2026-12-11").runs[0];
    expect(row).toMatchObject({ state: "done", tries: 1, rows: 1, minutes: 1 });
    expect(row?.costPaise).toBeNull();
  });

  it("says '1 restaurant updated' from last night's stored downloads even when no job run belongs to last night", () => {
    const p = panel(novRuns, "2026-12-11");
    expect(p.health).toBe("1 restaurant updated");
    expect(p.needsYou).toBe(false);
    expect(p.restaurants[0]?.run).toBe("no_data");
  });

  it("keeps the real download counts of last night (they come from stored files, not job runs)", () => {
    const p = panel(novRuns, "2026-12-11");
    expect(p.downloads).toEqual({ ok: 1, total: 1 });
    expect(p.runs[0]).toMatchObject({ tries: 1, rows: 1 });
    expect(p.night?.startedAt).toBe("2026-12-11T00:20:00.000Z");
  });

  it("shows no night, no download count and no tries or rows when the newest night is older than yesterday", () => {
    const p = panel(novRuns, "2026-12-11", [oldNightFetch]);
    expect(p.night).toBeNull();
    expect(p.downloads).toBeUndefined();
    expect(p.runs[0]).toMatchObject({
      tries: null,
      rows: null,
      state: "no_data",
      minutes: null,
      costPaise: null,
    });
    expect(p.health).toBe("");
  });

  it("does not take the November job-run night as last night when there are no nightly files", () => {
    const p = panel(novRuns, "2026-12-11", []);
    expect(p.night).toBeNull();
    expect(p.runs[0]?.state).toBe("no_data");
  });

  it("uses a job run that started on last night for cost and health, and the downloads for Result and Time", () => {
    const tonight = [
      ...novRuns,
      {
        status: "succeeded",
        startedAt: "2026-12-11T00:20:30.000Z",
        endedAt: "2026-12-11T00:23:10.000Z",
        costPaise: 29,
      },
    ];
    const p = panel(tonight, "2026-12-11");
    expect(p.runs[0]).toMatchObject({ state: "done", minutes: 1, costPaise: 29 });
    expect(p.health).toBe("1 restaurant updated");
    // this month: only the December run counts, never the two November ones
    expect(p.costsPaise).toBe(29);
    expect(p.restaurants[0]?.costPaise).toBe(29);
  });

  it("still sums every job-run cost that falls in the current month", () => {
    const p = panel(novRuns, "2026-11-12", []);
    expect(p.costsPaise).toBe(22586);
    expect(p.restaurants[0]?.costPaise).toBe(22586);
  });

  it("counts a job run that is still going on last night as in progress for the restaurant, while the headline follows the downloads", () => {
    const open = [
      { status: "running", startedAt: "2026-12-11T00:20:30.000Z", endedAt: null, costPaise: null },
    ];
    const p = panel([...novRuns, ...open], "2026-12-11");
    expect(p.restaurants[0]?.run).toBe("in_progress");
    expect(p.health).toBe("1 restaurant updated");
    expect(p.needsYou).toBe(true);
  });
});
