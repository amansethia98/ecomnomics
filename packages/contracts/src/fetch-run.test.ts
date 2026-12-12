import { describe, expect, it } from "vitest";
import { fetchStepKeys, isStaleRun, panelFromAdminRows, summarizeFetchRun } from "./owner-admin.js";
import { FetchRunRequestSchema } from "./restaurant-agent.js";

const body = {
  schemaVersion: 1,
  runId: "nightly-20261209-0550-abc123",
  kind: "nightly",
  manual: false,
  machine: "server",
  scheduledFor: "2026-12-09T00:20:00Z",
  startedAt: "2026-12-09T00:20:01Z",
  endedAt: "2026-12-09T00:21:37Z",
  status: "done",
  error: null,
  steps: [
    {
      outletId: "outlet-a",
      platform: "zomato",
      dataType: "daily",
      periodStart: "2026-12-02",
      periodEnd: "2026-12-09",
      method: "fast",
      status: "ok",
      seconds: 14.5,
      attempts: 1,
      error: null,
    },
  ],
};

describe("fetch run request", () => {
  it("accepts exactly what the fetch job's run log posts", () => {
    expect(FetchRunRequestSchema.safeParse(body).success).toBe(true);
    const start = FetchRunRequestSchema.parse({
      ...body,
      endedAt: null,
      status: "running",
      steps: undefined,
    });
    expect(start.steps).toEqual([]);
  });

  it("rejects unknown fields, unknown methods, long errors and an end before the start", () => {
    expect(FetchRunRequestSchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
    const step = body.steps[0];
    expect(
      FetchRunRequestSchema.safeParse({ ...body, steps: [{ ...step, method: "teleport" }] })
        .success,
    ).toBe(false);
    expect(
      FetchRunRequestSchema.safeParse({ ...body, steps: [{ ...step, error: "x".repeat(301) }] })
        .success,
    ).toBe(false);
    expect(
      FetchRunRequestSchema.safeParse({ ...body, endedAt: "2026-12-09T00:10:00Z" }).success,
    ).toBe(false);
    expect(FetchRunRequestSchema.safeParse({ ...body, schemaVersion: 2 }).success).toBe(false);
    expect(
      FetchRunRequestSchema.safeParse({ ...body, steps: [{ ...step, periodStart: "9 Dec" }] })
        .success,
    ).toBe(false);
  });
});

describe("fetch runs on the admin panel", () => {
  const step = (method: string, status: string) => ({
    outletName: "HSR",
    platform: "zomato",
    dataType: "payout",
    periodStart: "2026-11-02",
    periodEnd: "2026-11-08",
    method,
    status,
    seconds: 10,
    attempts: 1,
    error: null,
  });

  it("counts steps by way and result, and times the run", () => {
    const sum = summarizeFetchRun({
      startedAt: "2026-12-09T00:20:01Z",
      endedAt: "2026-12-09T00:21:37Z",
      steps: [
        step("fast", "ok"),
        step("click", "ok"),
        step("fallback", "ok"),
        step("none", "skipped"),
        step("none", "not_in_yet"),
        step("click", "failed"),
      ],
    });
    expect(sum).toEqual({
      durationSeconds: 96,
      ok: 3,
      total: 6,
      skipped: 1,
      fast: 1,
      click: 2,
      fallback: 1,
      problems: 2,
      broken: 1,
      notYet: 1,
    });
    expect(
      summarizeFetchRun({ startedAt: "2026-12-09T00:20:01Z", endedAt: null, steps: [] })
        .durationSeconds,
    ).toBeNull();
  });

  it("does not count skipped steps as not OK", () => {
    const sum = summarizeFetchRun({
      startedAt: "2026-12-09T00:20:01Z",
      endedAt: "2026-12-09T00:21:37Z",
      steps: [step("fast", "ok"), step("none", "skipped"), step("none", "skipped")],
    });
    expect(sum).toMatchObject({ ok: 1, total: 3, skipped: 2, problems: 0 });
  });

  it("marks a run stuck at running for over 2 hours as stale", () => {
    const now = new Date("2026-12-09T03:00:00Z");
    const run = (status: string, startedAt: string) => ({ status, startedAt });
    expect(isStaleRun(run("running", "2026-12-09T00:59:00Z"), now)).toBe(true);
    expect(isStaleRun(run("running", "2026-12-09T01:00:01Z"), now)).toBe(false);
    expect(isStaleRun(run("done", "2026-12-08T00:00:00Z"), now)).toBe(false);
    expect(isStaleRun(run("running", "garbage"), now)).toBe(false);
  });

  it("gives every step of a run its own key", () => {
    const same = [
      step("fast", "ok"),
      step("click", "ok"),
      { ...step("fast", "ok"), dataType: "daily" },
    ];
    const keys = fetchStepKeys(same);
    expect(new Set(keys).size).toBe(3);
    expect(keys[0]).not.toContain("#");
    expect(keys[1]).toMatch(/#2$/);
  });

  it("lists runs of every restaurant, newest first, with the restaurant name", () => {
    const run = (runId: string, startedAt: string) => ({
      runId,
      kind: "nightly",
      manual: false,
      machine: "server",
      scheduledFor: null,
      startedAt,
      endedAt: null,
      status: "running",
      error: null,
      steps: [],
    });
    const panel = panelFromAdminRows(
      [
        {
          restaurantId: "r1",
          name: "A",
          outlets: [],
          jobRuns: [],
          fetchRuns: [run("old", "2026-12-08T00:20:00Z")],
        },
        {
          restaurantId: "r2",
          name: "B",
          outlets: [],
          jobRuns: [],
          fetchRuns: [run("new", "2026-12-09T00:20:00Z")],
        },
        { restaurantId: "r3", name: "C", outlets: [], jobRuns: [] },
      ],
      0,
    );
    expect(panel.fetchRuns?.map((item) => [item.runId, item.restaurant])).toEqual([
      ["new", "B"],
      ["old", "A"],
    ]);
  });
});
