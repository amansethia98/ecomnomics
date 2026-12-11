import { describe, expect, it } from "vitest";
import { composeAdminPanel } from "./owner-admin.js";

// 11 Dec 2026, made-up names. The alarm is about Fri 11 Dec; the newest stored downloads are from Thu 10 Dec.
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
  periodStart: "2026-12-09",
  outletName: "Outlet 1",
  reportKind: "daily",
});
const thu = [
  fetchOf("nightly-20261210-0550", "2026-12-10T00:21:00.000Z"),
  fetchOf("nightly-20261210-0550", "2026-12-10T00:21:30.000Z"),
];
const fri = [fetchOf("nightly-20261211-0550", "2026-12-11T00:21:00.000Z")];

function panel(over: {
  fetches: ReturnType<typeof fetchOf>[];
  fetchRunCount: number;
  fetchRunStarts: string[];
  now?: Date;
}) {
  return composeAdminPanel({
    openFindings: 0,
    today: "2026-12-11",
    now: over.now ?? new Date("2026-12-11T04:00:00.000Z"),
    restaurants: [
      {
        restaurantId: "r1",
        name: "Restaurant 1",
        outlets,
        runs: [],
        fetches: over.fetches,
        fetchRunCount: over.fetchRunCount,
        fetchRunStarts: over.fetchRunStarts,
      },
    ],
  });
}
const alarm = () =>
  panel({ fetches: thu, fetchRunCount: 1, fetchRunStarts: ["2026-12-10T00:20:00.000Z"] });

describe("the alarm state on Platform health", () => {
  it("is the alarm state in this fixture", () => {
    expect(alarm().didntStart).toEqual({ day: "2026-12-11" });
  });

  it("ends the downloads strip on the alarm's night, Fri 11 Dec, with that night marked none", () => {
    const strip = alarm().freshness;
    expect(strip.map((d) => d.day)).toEqual([
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
    ]);
    expect(strip.at(-1)).toEqual({
      day: "2026-12-11",
      downloads: null,
      pending: false,
      none: true,
    });
    expect(strip.find((d) => d.day === "2026-12-10")?.downloads).toBe(2);
    expect(strip.filter((d) => d.none).length).toBe(1);
  });

  it("still shows the earlier night as the shown night, so the run line can name Thu 10 Dec", () => {
    expect(alarm().night?.startedAt).toBe("2026-12-10T00:20:00.000Z");
  });

  it("ends the strip on Fri 11 even when nothing was ever downloaded", () => {
    const p = panel({
      fetches: [],
      fetchRunCount: 1,
      fetchRunStarts: ["2026-12-08T00:20:00.000Z"],
    });
    expect(p.didntStart).toEqual({ day: "2026-12-11" });
    expect(p.freshness).toHaveLength(7);
    expect(p.freshness.at(-1)).toMatchObject({ day: "2026-12-11", none: true });
  });

  it("leaves the strip as it was when there is no alarm (normal state ends on Fri 11 with its downloads)", () => {
    const p = panel({ fetches: [...thu, ...fri], fetchRunCount: 0, fetchRunStarts: [] });
    expect(p.didntStart).toBeNull();
    expect(p.freshness.at(-1)).toEqual({ day: "2026-12-11", downloads: 1, pending: false });
    expect(p.freshness.some((d) => d.none)).toBe(false);
  });

  it("leaves the strip as it was before 07:00, when the alarm does not fire", () => {
    const p = panel({
      fetches: thu,
      fetchRunCount: 1,
      fetchRunStarts: ["2026-12-10T00:20:00.000Z"],
      now: new Date("2026-12-11T01:00:00.000Z"),
    });
    expect(p.didntStart).toBeNull();
    expect(p.freshness.at(-1)?.day).toBe("2026-12-10");
    expect(p.freshness.some((d) => d.none)).toBe(false);
  });
});
