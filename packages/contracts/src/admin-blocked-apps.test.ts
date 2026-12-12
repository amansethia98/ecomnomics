import { describe, expect, it } from "vitest";
import type { AdminFetchStep, AdminRestaurantInput } from "./owner-admin.js";
import {
  adminBlockedApps,
  adminStepTally,
  composeAdminPanel,
  fetchRunOutcome,
  pendingApps,
  pendingSentence,
  summarizeFetchRun,
} from "./owner-admin.js";

// 12 Dec 2026, made-up names only. Platform health follows the newest run per outlet x app.
const outletOf = (name: string, active = true) => ({
  name,
  city: "City",
  active,
  zomato: "connected" as const,
  swiggy: "connected" as const,
});
const step = (over: Partial<AdminFetchStep>): AdminFetchStep => ({
  outletName: "outlet 1",
  platform: "zomato",
  dataType: "daily",
  periodStart: "2026-12-05",
  periodEnd: "2026-12-11",
  method: "fast",
  status: "ok",
  seconds: 15,
  attempts: 1,
  error: null,
  ...over,
});
const run = (startedAt: string, steps: AdminFetchStep[], status = "done") => ({
  startedAt,
  endedAt: null as string | null,
  status,
  steps,
});
// IST: 05:50 on the day is 00:20Z.
const night = (day: number, steps: AdminFetchStep[]) =>
  run(`2026-12-${String(day).padStart(2, "0")}T00:20:00.000Z`, steps);
const swiggyBlocked = step({
  platform: "swiggy",
  dataType: "all",
  method: "none",
  status: "blocked",
});

function restaurant(
  name: string,
  fetchRuns: ReturnType<typeof run>[],
  over: { outlets?: ReturnType<typeof outletOf>[] } = {},
): AdminRestaurantInput {
  return {
    restaurantId: name,
    name,
    outlets: over.outlets ?? [outletOf("outlet 1")],
    runs: [],
    fetchRuns,
  };
}

describe("adminBlockedApps: which outlet x app needs a person", () => {
  it("lists a blocked Swiggy step even when the Zomato download of the same run is OK", () => {
    const found = adminBlockedApps([
      restaurant("Restaurant 1", [night(12, [step({}), swiggyBlocked])]),
    ]);
    expect(found).toEqual([
      {
        restaurant: "Restaurant 1",
        outlet: "outlet 1",
        platform: "swiggy",
        status: "blocked",
        lastStored: null,
      },
    ]);
  });

  it("does not list an app whose newest run is OK again", () => {
    expect(
      adminBlockedApps([
        restaurant("Restaurant 1", [
          night(9, [swiggyBlocked]),
          night(12, [step({ platform: "swiggy", dataType: "all" })]),
        ]),
      ]),
    ).toEqual([]);
  });

  it("skips runs with nothing to say about the app (skipped steps, dry runs)", () => {
    const found = adminBlockedApps([
      restaurant("Restaurant 1", [
        night(8, [
          step({ platform: "swiggy", dataType: "all", status: "skipped", method: "none" }),
        ]),
        run("2026-12-10T00:20:00.000Z", [step({ platform: "swiggy", status: "ok" })], "dry_run"),
        night(12, [swiggyBlocked]),
      ]),
    ]);
    expect(found).toHaveLength(1);
    expect(found[0]?.status).toBe("blocked");
  });

  it("is not listed when a later run that says nothing is followed by an OK run newer than the block", () => {
    expect(
      adminBlockedApps([
        restaurant("Restaurant 1", [
          night(6, [swiggyBlocked]),
          night(9, [step({ platform: "swiggy", dataType: "all" })]),
          night(12, [
            step({ platform: "swiggy", dataType: "all", status: "skipped", method: "none" }),
          ]),
        ]),
      ]),
    ).toEqual([]);
  });

  it("reports failed steps as failed, and a failed step wins over a blocked one for the same app", () => {
    const found = adminBlockedApps([
      restaurant("Restaurant 1", [
        night(12, [
          step({ status: "failed", method: "click" }),
          step({ dataType: "payout", status: "blocked" }),
        ]),
      ]),
    ]);
    expect(found).toEqual([
      expect.objectContaining({ platform: "zomato", status: "failed", lastStored: null }),
    ]);
  });

  it("works for many outlets: each outlet x app is judged on its own newest run", () => {
    const outlets = ["outlet 1", "outlet 2", "outlet 3"];
    const found = adminBlockedApps([
      restaurant(
        "Restaurant 1",
        [
          night(10, [
            ...outlets.map((outletName) => step({ outletName })),
            ...outlets.map((outletName) =>
              step({ outletName, platform: "swiggy", dataType: "all" }),
            ),
          ]),
          night(12, [
            step({ outletName: "outlet 1" }),
            step({ outletName: "outlet 2", status: "failed" }),
            step({ outletName: "outlet 3" }),
            step({
              outletName: "outlet 1",
              platform: "swiggy",
              dataType: "all",
              status: "blocked",
              method: "none",
            }),
            step({ outletName: "outlet 2", platform: "swiggy", dataType: "all" }),
            step({
              outletName: "outlet 3",
              platform: "swiggy",
              dataType: "all",
              status: "blocked",
              method: "none",
            }),
          ]),
        ],
        { outlets: outlets.map((name) => outletOf(name)) },
      ),
      restaurant("Restaurant 2", [night(12, [step({ outletName: "outlet 1" })])]),
    ]);
    expect(
      found.map((row) => [row.restaurant, row.outlet, row.platform, row.status, row.lastStored]),
    ).toEqual([
      ["Restaurant 1", "outlet 1", "swiggy", "blocked", null],
      ["Restaurant 1", "outlet 2", "zomato", "failed", null],
      ["Restaurant 1", "outlet 3", "swiggy", "blocked", null],
    ]);
  });

  it("leaves paused restaurants out, as the Didn't start alarm does", () => {
    expect(
      adminBlockedApps([
        restaurant("Restaurant 1", [night(12, [swiggyBlocked])], {
          outlets: [outletOf("outlet 1", false)],
        }),
      ]),
    ).toEqual([]);
  });
});

describe("Platform health needs you when an app is blocked", () => {
  const compose = (restaurants: ReturnType<typeof restaurant>[]) =>
    composeAdminPanel({
      openFindings: 0,
      today: "2026-12-12",
      now: new Date("2026-12-12T04:00:00.000Z"),
      restaurants,
    });
  const storedZomato = {
    createdAt: "2026-12-12T00:21:16.000Z",
    platform: "zomato",
    status: "stored",
    runId: "nightly-20261212-0550",
    attemptCount: 1,
    periodStart: "2026-12-05",
    outletName: "outlet 1",
    reportKind: "daily",
  };

  it("says needsYou, names the app, and does not call the restaurant Done, even with a good download count", () => {
    const panel = compose([
      {
        ...restaurant("Restaurant 1", [night(12, [step({}), swiggyBlocked])]),
        fetches: [storedZomato],
      },
    ]);
    // 1 of 2: the blocked Swiggy step counts as not OK (outlet x app x data type).
    expect(panel.downloads).toEqual({ ok: 1, total: 2 });
    expect(panel.needsYou).toBe(true);
    expect(panel.blockedApps).toEqual([
      expect.objectContaining({ outlet: "outlet 1", platform: "swiggy", lastStored: null }),
    ]);
    expect(panel.runs[0]).toMatchObject({ state: "partial", blockedApps: 1 });
  });

  it("stays quiet when nothing is blocked", () => {
    const panel = compose([
      { ...restaurant("Restaurant 1", [night(12, [step({})])]), fetches: [storedZomato] },
    ]);
    expect(panel.needsYou).toBe(false);
    expect(panel.blockedApps).toEqual([]);
    expect(panel.runs[0]?.state).toBe("done");
  });
});

describe("a finished run is Done only when every step that ran is OK", () => {
  const outcome = (steps: AdminFetchStep[]) =>
    fetchRunOutcome(
      summarizeFetchRun({
        startedAt: "2026-12-12T00:20:00Z",
        endedAt: "2026-12-12T00:21:00Z",
        steps,
      }),
    );

  it("is ok when every step is OK, skipped steps aside", () => {
    expect(outcome([step({}), step({ status: "skipped", method: "none" })])).toEqual({
      kind: "ok",
    });
  });

  it("counts the problems, amber when some steps are OK", () => {
    expect(outcome([step({}), swiggyBlocked])).toEqual({
      kind: "problems",
      count: 1,
      allFailed: false,
    });
  });

  it("is red (allFailed) when every step failed or is blocked", () => {
    expect(outcome([swiggyBlocked])).toEqual({ kind: "problems", count: 1, allFailed: true });
    expect(outcome([swiggyBlocked, step({ status: "failed" })])).toEqual({
      kind: "problems",
      count: 2,
      allFailed: true,
    });
  });

  it("is waiting, not Done, when the only gaps are reports that are not out yet", () => {
    expect(outcome([step({}), step({ status: "not_in_yet", method: "none" })])).toEqual({
      kind: "waiting",
      count: 1,
    });
  });
});

describe("Platform health and Overview agree on which day each app has", () => {
  // Real finding, 12 Dec: Zomato's newest daily report was downloaded for 5 to 11 Dec but holds rows only up to 10 Dec,
  // and Swiggy has had nothing since 1 Dec. Overview reads the stored daily rows; Health used to read the download log.
  const windowFetch = {
    createdAt: "2026-12-12T00:21:16.000Z",
    platform: "zomato",
    status: "stored",
    runId: "nightly-20261212-0550",
    attemptCount: 1,
    periodStart: "2026-12-05",
    outletName: "outlet 1",
    reportKind: "daily",
  };
  const through = { zomato: "2026-12-10", swiggy: "2026-12-01" };

  it("reads the stored daily days, so Zomato with only a 5-11 Dec window but no 11 Dec row is still behind", () => {
    expect(pendingApps([windowFetch], "2026-12-12", through)).toEqual({ zomato: 1, swiggy: 1 });
    expect(pendingSentence([windowFetch], "2026-12-12", through)).toBe(
      "Daily reports till Zomato 10 Dec · Swiggy 1 Dec",
    );
  });

  it("is not pending for an app whose stored days reach yesterday", () => {
    expect(
      pendingApps([windowFetch], "2026-12-12", { zomato: "2026-12-11", swiggy: "2026-12-01" }),
    ).toEqual({ zomato: 0, swiggy: 1 });
    expect(
      pendingSentence([windowFetch], "2026-12-12", { zomato: "2026-12-11", swiggy: "2026-12-01" }),
    ).toBeNull();
  });

  it("names an app with no stored days at all", () => {
    expect(pendingSentence([], "2026-12-12", { zomato: "2026-12-10", swiggy: null })).toBe(
      "Daily reports till Zomato 10 Dec · Swiggy none yet",
    );
  });

  it("falls back to the download log when the API sends no stored days", () => {
    expect(pendingSentence([], "2026-12-12")).toBe("Fri 11 is pending on both apps");
  });

  it("the panel takes the oldest app day across active restaurants", () => {
    const panel = composeAdminPanel({
      openFindings: 0,
      today: "2026-12-12",
      now: new Date("2026-12-12T04:00:00.000Z"),
      restaurants: [
        {
          ...restaurant("Restaurant 1", []),
          fetches: [windowFetch],
          dailyThrough: { zomato: "2026-12-11", swiggy: "2026-12-11" },
        },
        {
          ...restaurant("Restaurant 2", []),
          dailyThrough: { zomato: "2026-12-10", swiggy: "2026-12-11" },
        },
        {
          ...restaurant("Restaurant 3", [], { outlets: [outletOf("outlet 1", false)] }),
          dailyThrough: { zomato: "2026-11-01", swiggy: "2026-11-01" },
        },
      ],
    });
    expect(panel.pendingZomato).toBe(1);
    expect(panel.pendingSwiggy).toBe(0);
    expect(panel.pendingNote).toBeNull();
  });
});

describe("no new data since: the newest stored day of that outlet and app, not the run log", () => {
  const swiggyOk = (outletName: string) =>
    step({ outletName, platform: "swiggy", dataType: "all" });

  it("uses the stored day even when the first recorded run is already blocked", () => {
    const found = adminBlockedApps([
      {
        ...restaurant("Restaurant 1", [night(12, [step({}), swiggyBlocked])]),
        storedDays: [
          { outlet: "outlet 1", platform: "zomato", day: "2026-12-10" },
          { outlet: "outlet 1", platform: "swiggy", day: "2026-12-01" },
        ],
      },
    ]);
    expect(found).toEqual([
      {
        restaurant: "Restaurant 1",
        outlet: "outlet 1",
        platform: "swiggy",
        status: "blocked",
        lastStored: "2026-12-01",
      },
    ]);
  });

  it("has no stored day when the outlet and app have none stored, or the API sends none", () => {
    const none = adminBlockedApps([
      {
        ...restaurant("Restaurant 1", [night(12, [swiggyBlocked])]),
        storedDays: [{ outlet: "outlet 1", platform: "zomato", day: "2026-12-10" }],
      },
    ]);
    expect(none[0]?.lastStored).toBeNull();
    const absent = adminBlockedApps([restaurant("Restaurant 1", [night(12, [swiggyBlocked])])]);
    expect(absent[0]?.lastStored).toBeNull();
  });

  it("keeps each outlet's own stored day when there are several outlets", () => {
    const found = adminBlockedApps([
      {
        ...restaurant(
          "Restaurant 1",
          [
            night(12, [
              step({ outletName: "outlet 1" }),
              { ...swiggyBlocked, outletName: "outlet 1" },
              { ...swiggyBlocked, outletName: "outlet 2" },
              step({ outletName: "outlet 3", status: "failed" }),
              swiggyOk("outlet 3"),
            ]),
          ],
          { outlets: ["outlet 1", "outlet 2", "outlet 3"].map((name) => outletOf(name)) },
        ),
        storedDays: [
          { outlet: "outlet 1", platform: "swiggy", day: "2026-12-01" },
          { outlet: "outlet 2", platform: "swiggy", day: "2026-11-28" },
          { outlet: "outlet 3", platform: "zomato", day: "2026-12-09" },
        ],
      },
    ]);
    expect(found.map((row) => [row.outlet, row.platform, row.status, row.lastStored])).toEqual([
      ["outlet 1", "swiggy", "blocked", "2026-12-01"],
      ["outlet 2", "swiggy", "blocked", "2026-11-28"],
      ["outlet 3", "zomato", "failed", "2026-12-09"],
    ]);
  });
});

describe("Downloads OK counts outlet x app x data type, blocked and failed included", () => {
  it("reads 1 of 2 in the live case: Zomato OK at 05:50, Swiggy blocked at 05:50 and again in the 08:20 retry", () => {
    const tally = adminStepTally([
      restaurant("Restaurant 1", [
        run("2026-12-12T02:50:01.000Z", [swiggyBlocked]),
        night(12, [step({}), swiggyBlocked]),
      ]),
    ]);
    expect(tally).toEqual({ ok: 1, total: 2 });
  });

  it("counts each outlet x app x data type once, leaves skipped steps out, and counts not-out-yet as not OK", () => {
    const tally = adminStepTally([
      restaurant("Restaurant 1", [
        night(12, [
          step({ outletName: "outlet 1" }),
          step({ outletName: "outlet 2", status: "failed" }),
          step({ outletName: "outlet 1", dataType: "payout", status: "skipped", method: "none" }),
          step({
            outletName: "outlet 2",
            platform: "swiggy",
            status: "not_in_yet",
            method: "none",
          }),
        ]),
      ]),
    ]);
    expect(tally).toEqual({ ok: 1, total: 3 });
  });

  it("is null when no fetch run is recorded, and leaves paused restaurants out", () => {
    expect(adminStepTally([restaurant("Restaurant 1", [])])).toBeNull();
    expect(
      adminStepTally([
        restaurant("Restaurant 1", [night(12, [swiggyBlocked])], {
          outlets: [outletOf("outlet 1", false)],
        }),
      ]),
    ).toBeNull();
  });

  it("the panel uses the step tally when runs are recorded", () => {
    const panel = composeAdminPanel({
      openFindings: 0,
      today: "2026-12-12",
      now: new Date("2026-12-12T04:00:00.000Z"),
      restaurants: [
        {
          ...restaurant("Restaurant 1", [
            run("2026-12-12T02:50:01.000Z", [swiggyBlocked]),
            night(12, [step({}), swiggyBlocked]),
          ]),
          fetches: [
            {
              createdAt: "2026-12-12T00:21:16.000Z",
              platform: "zomato",
              status: "stored",
              runId: "nightly-20261212-0550",
              attemptCount: 1,
              periodStart: "2026-12-05",
              outletName: "outlet 1",
              reportKind: "daily",
            },
          ],
        },
      ],
    });
    expect(panel.downloads).toEqual({ ok: 1, total: 2 });
  });
});

describe("the run the alarm line describes", () => {
  const compose = (restaurants: ReturnType<typeof restaurant>[], fetches: unknown[] = []) =>
    composeAdminPanel({
      openFindings: 0,
      today: "2026-12-12",
      now: new Date("2026-12-12T04:00:00.000Z"),
      restaurants: restaurants.map((r) => ({ ...r, fetches: fetches as never, fetchRunCount: 1 })),
    });

  it("is the newest recorded run before the alarm's day, with its own start and end", () => {
    const panel = compose([
      {
        ...restaurant("Restaurant 1", [
          { ...night(10, [step({})]), endedAt: "2026-12-10T00:21:00.000Z" },
          { ...night(8, [step({})]), endedAt: "2026-12-08T00:22:00.000Z" },
        ]),
      },
    ]);
    expect(panel.didntStart).toEqual({ day: "2026-12-12" });
    expect(panel.alarmRun).toEqual({
      startedAt: "2026-12-10T00:20:00.000Z",
      endedAt: "2026-12-10T00:21:00.000Z",
    });
  });

  it("is null when no run is recorded before the alarm's day", () => {
    const panel = compose([{ ...restaurant("Restaurant 1", []), fetchRunCount: 1 } as never]);
    expect(panel.didntStart).toEqual({ day: "2026-12-12" });
    expect(panel.alarmRun).toBeNull();
  });

  it("is not set when there is no alarm", () => {
    const panel = compose([nightless()]);
    expect(panel.alarmRun ?? null).toBeNull();
  });
});

function nightless() {
  return { ...restaurant("Restaurant 1", [night(12, [step({})])]) };
}
