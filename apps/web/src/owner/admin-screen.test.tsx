// @vitest-environment jsdom
import type { AdminFetchRun, AdminPanel } from "@rakazo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce(
        (text, part, index) => text + (index ? String(values[index - 1]) : "") + part,
        "",
      ),
  }),
}));

import { AdminRunsSection } from "./admin-runs";
import { AdminAccessDenied, AdminPanelScreen } from "./admin-screen";

afterEach(() => {
  document.body.replaceChildren();
});

const panel: AdminPanel = {
  health: "All 1 restaurants updated",
  needsYou: false,
  runs: [{ restaurant: "Sample", state: "done" }],
  restaurants: [
    {
      restaurantId: "r1",
      name: "Sample",
      paused: false,
      outlets: 1,
      zomato: "connected",
      swiggy: "not_connected",
      run: "done",
      lastDownload: "2026-11-16",
      costPaise: null,
    },
    {
      restaurantId: "r2",
      name: "Paused Kitchen",
      paused: true,
      outlets: 0,
      zomato: "not_connected",
      swiggy: "not_connected",
      run: "paused",
      lastDownload: null,
      costPaise: null,
    },
  ],
  connections: [
    { restaurant: "Sample", outlet: "HSR", zomato: "connected", swiggy: "not_connected" },
  ],
  messages: "No messages are in this view.",
  costsPaise: null,
  rules: "No rule placeholders left.",
  quality: [],
  night: null,
  freshness: [],
  failedDownloads: [],
  nights: [],
  dailyCosts: [],
};

function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => {
    createRoot(host).render(node);
  });
  return host;
}

it("keeps each admin section on its own view and filters the restaurant table", () => {
  const onView = vi.fn();
  const host = render(<AdminPanelScreen panel={panel} onView={onView} />);
  expect(host.textContent).toContain("All 1 restaurants updated");
  expect(host.textContent).toContain("Nothing needs you");
  expect(host.textContent).toContain("Platform health");
  expect(host.querySelector("input")).toBeNull();
  const restaurants = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === "Restaurants",
  );
  act(() => {
    restaurants?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.textContent).not.toContain("Nothing needs you");
  expect(host.querySelector("input[aria-label='Search restaurants']")).not.toBeNull();
  expect(host.textContent).toContain("Sample");
  expect(host.textContent).toContain("Paused Kitchen");
  const search = host.querySelector("input");
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(search, "Paused");
    search?.dispatchEvent(new Event("input", { bubbles: true }));
    search?.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(host.textContent).toContain("Paused Kitchen");
  expect(host.textContent).not.toContain("Sample");
  const paused = [...host.querySelectorAll("button")].find((item) =>
    item.textContent?.startsWith("Paused"),
  );
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(search, "");
    search?.dispatchEvent(new Event("change", { bubbles: true }));
    paused?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const all = [...host.querySelectorAll("button")].find((item) =>
    item.textContent?.startsWith("All"),
  );
  act(() => {
    all?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const view = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === "View as owner",
  );
  act(() => {
    view?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(onView).toHaveBeenCalledWith("r1");
  expect(host.textContent).not.toContain("Read only");
  expect(host.textContent).toContain("Admin access · never shows passwords");
  const connections = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === "Logins & connections",
  );
  act(() => {
    connections?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.textContent).toContain("Status only");
  expect(host.textContent).toContain("Zomato connected");
  expect(host.textContent).toContain("Swiggy not connected");
  expect(host.textContent).not.toMatch(/\btoken\b|\bsecret\b/i);
  const runs = [...host.querySelectorAll("button")].find((item) => item.textContent === "Runs");
  act(() => {
    runs?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(host.querySelector('[data-testid="admin-runs"]')?.textContent).toContain(
    "No runs are recorded yet.",
  );
  // merge-order safety: until the first fetch run is recorded the older nightly summary stays visible, clearly labelled
  const fallback = host.querySelector('[data-testid="admin-runs-fallback"]');
  expect(fallback?.textContent).toContain("Older nightly summary");
  expect(fallback?.textContent).toContain("1 of 1 downloads OK last night");
  expect(fallback?.textContent).toContain("Sample");
});

it("shows each fetch run with its start, end, how each step downloaded, seconds and result", () => {
  const host = render(
    <AdminPanelScreen
      panel={{
        ...panel,
        fetchRuns: [
          {
            restaurant: "Sample",
            runId: "nightly-1",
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
                outletName: "HSR",
                platform: "zomato",
                dataType: "payout",
                periodStart: "2026-11-02",
                periodEnd: "2026-11-08",
                method: "fallback",
                status: "ok",
                seconds: 41.4,
                attempts: 2,
                error: "The fast download was not used: Zomato took too long to make the file.",
              },
              {
                outletName: "HSR",
                platform: "swiggy",
                dataType: "daily",
                periodStart: "2026-12-08",
                periodEnd: "2026-12-08",
                method: "none",
                status: "not_in_yet",
                seconds: null,
                attempts: 1,
                error: "Not out on the platform yet.",
              },
            ],
          },
        ],
      }}
      onView={vi.fn()}
    />,
  );
  const runs = [...host.querySelectorAll("button")].find((item) => item.textContent === "Runs");
  act(() => {
    runs?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const run = host.querySelector('[data-testid="admin-run"]');
  expect(run?.textContent).toContain("Wed 9 Dec · 05:50");
  expect(run?.textContent).toContain("ended 05:51");
  expect(run?.textContent).toContain("(1m 36s)");
  expect(run?.textContent).toContain("1 of 2 OK");
  const steps = [...host.querySelectorAll('[data-testid="admin-run-step"]')];
  expect(steps).toHaveLength(2);
  expect(steps[0]?.textContent).toContain("Quick download, then clicked");
  expect(steps[0]?.textContent).toContain("41 s");
  expect(steps[0]?.textContent).toContain("2 tries");
  expect(steps[0]?.textContent).toContain("Zomato took too long");
  expect(steps[1]?.textContent).toContain("No download");
  expect(steps[1]?.textContent).toContain("Not out yet");
  expect(host.textContent).not.toContain("Nightly runs");
  // once a fetch run exists the older summary is gone
  expect(host.querySelector('[data-testid="admin-runs-fallback"]')).toBeNull();
});

describe("run list details", () => {
  const step = (over: Record<string, unknown>) => ({
    outletName: "HSR",
    platform: "zomato",
    dataType: "daily",
    periodStart: "2026-12-08",
    periodEnd: "2026-12-08",
    method: "fast",
    status: "ok",
    seconds: 12,
    attempts: 1,
    error: null,
    ...over,
  });
  const run = (over: Record<string, unknown>) => ({
    restaurant: "Sample",
    runId: "nightly-1",
    kind: "nightly",
    manual: false,
    machine: "server",
    scheduledFor: null,
    startedAt: "2026-12-09T00:20:01Z",
    endedAt: "2026-12-09T00:21:37Z",
    status: "done",
    error: null,
    steps: [],
    ...over,
  });
  const open = (runs: unknown[], now = new Date("2026-12-09T01:00:00Z")) => {
    const host = render(<AdminRunsSection runs={runs as AdminFetchRun[]} now={now} />);
    return host;
  };

  it("does not count skipped steps as not OK", () => {
    const host = open([
      run({ steps: [step({}), step({ dataType: "weekly", method: "none", status: "skipped" })] }),
    ]);
    const text = host.querySelector('[data-testid="admin-run"]')?.textContent ?? "";
    expect(text).toContain("1 of 1 OK");
    expect(text).toContain("1 skipped");
    expect(text).not.toContain("1 of 2 OK");
  });

  it("marks a run that has said running for over 2 hours as stale, and a fresh one as running", () => {
    const host = open(
      [
        run({ runId: "old", status: "running", endedAt: null, startedAt: "2026-12-08T23:00:00Z" }),
        run({ runId: "new", status: "running", endedAt: null, startedAt: "2026-12-09T00:30:00Z" }),
      ],
      new Date("2026-12-09T01:30:00Z"),
    );
    const [old, fresh] = [...host.querySelectorAll('[data-testid="admin-run"]')];
    expect(old?.getAttribute("data-stale")).toBe("true");
    expect(old?.textContent).toContain("Stale");
    expect(old?.textContent).toContain("never finished");
    expect(fresh?.getAttribute("data-stale")).toBeNull();
    expect(fresh?.textContent).toContain("Running");
    expect(fresh?.textContent).toContain("still running");
  });

  it("renders two steps with the same outlet, app, data type and days without a duplicate-key warning", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const host = open([run({ steps: [step({}), step({ method: "click" })] })]);
    expect(host.querySelectorAll('[data-testid="admin-run-step"]')).toHaveLength(2);
    expect(errors.mock.calls.flat().join(" ")).not.toContain("same key");
    errors.mockRestore();
  });
});

it("names the missing day on both apps and draws one cost bar per day", () => {
  const host = render(
    <AdminPanelScreen
      panel={{
        ...panel,
        pendingNote: "Sat 21 is pending on both apps",
        dailyCosts: [
          { day: "2026-11-15", costPaise: 0 },
          { day: "2026-11-16", costPaise: 100 },
          { day: "2026-11-17", costPaise: 0 },
          { day: "2026-11-18", costPaise: 250 },
          { day: "2026-11-19", costPaise: 0 },
          { day: "2026-11-20", costPaise: 0 },
          { day: "2026-11-21", costPaise: 80 },
        ],
      }}
      onView={vi.fn()}
    />,
  );
  expect(host.textContent).toContain("Sat 21 is pending on both apps");
  const costs = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === "Costs & usage",
  );
  act(() => {
    costs?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const bars = [...host.querySelectorAll("ul.flex li")];
  expect(bars).toHaveLength(7);
  const heights = bars.map((bar) => (bar.firstElementChild as HTMLElement).style.height);
  expect(new Set(heights).size).toBeGreaterThan(1);
});

it("labels the download strip and shows pending days instead of zero", () => {
  const host = render(
    <AdminPanelScreen
      panel={{
        ...panel,
        pendingNote: "Fri 27 is pending on both apps",
        freshness: [
          { day: "2026-11-21", downloads: 3, pending: false },
          { day: "2026-11-22", downloads: null, pending: false },
          { day: "2026-11-23", downloads: 1, pending: false },
          { day: "2026-11-24", downloads: null, pending: false },
          { day: "2026-11-25", downloads: 2, pending: false },
          { day: "2026-11-26", downloads: 1, pending: false },
          { day: "2026-11-27", downloads: null, pending: true },
        ],
      }}
      onView={vi.fn()}
    />,
  );
  expect(host.textContent).toContain("Downloads");
  expect(host.textContent).toContain("pending");
  expect(host.textContent).toContain("—");
  const cells = [...host.querySelectorAll("ol li")].map((item) => item.textContent);
  expect(cells.at(-1)).toContain("pending");
  expect(cells.at(-1)).not.toContain("0");
  expect(cells.some((text) => text?.includes("—"))).toBe(true);
  // The Pending date stays on one line at 1280.
  expect(host.querySelector('[data-testid="admin-stat-nowrap"]')?.className).toContain(
    "sm:whitespace-nowrap",
  );
  // Below sm (phones, 390 and 320) the line wraps instead of running to the screen edge.
  expect(
    " " + (host.querySelector('[data-testid="admin-stat-nowrap"]')?.className ?? ""),
  ).not.toContain(" whitespace-nowrap");
  // At 1280 the Pending panel spans two columns so the nowrap line cannot run into Cost this month.
  expect(host.querySelector('[data-testid="admin-stat-wide"]')?.className).toContain(
    "sm:col-span-2",
  );
});

it("gives the long Pending line two columns: both apps, long dates, one app only", () => {
  for (const note of [
    "Daily reports till Zomato 10 Dec · Swiggy 1 Dec",
    "Daily reports till Zomato 28 Nov · Swiggy 28 Nov",
    "Daily reports till Zomato 28 Nov · Swiggy none yet",
  ]) {
    const host = render(
      <AdminPanelScreen panel={{ ...panel, pendingNote: note }} onView={vi.fn()} />,
    );
    const wide = host.querySelector('[data-testid="admin-stat-wide"]');
    expect(wide?.textContent).toContain(note);
    expect(wide?.className).toContain("sm:col-span-2");
    // The other stats keep one column each.
    expect(host.querySelectorAll('[data-testid="admin-stat-wide"]').length).toBe(1);
  }
});

it("names a failed download and does not say nothing needs you", () => {
  const host = render(
    <AdminPanelScreen
      panel={{
        ...panel,
        needsYou: true,
        downloads: { ok: 2, total: 3 },
        failedDownloads: [
          {
            platform: "swiggy",
            outletName: "HSR",
            reportKind: "weekly",
            date: "2026-11-19",
            queuedForRetry: false,
          },
        ],
      }}
      onView={vi.fn()}
    />,
  );
  expect(host.textContent).toContain("Downloads OK");
  expect(host.textContent).toContain("2/3");
  expect(host.textContent).toContain("Swiggy · HSR · weekly · Thu 19 Nov, not queued for retry");
  expect(host.textContent).not.toContain("Nothing needs you");
});

it("styles a denied admin as a closed panel", () => {
  const host = render(<AdminAccessDenied />);
  expect(host.textContent).toContain("You don't have admin access");
  expect(host.textContent).toContain("Back to the owner app");
  expect(host.querySelector(".owner-panel")).not.toBeNull();
  expect(host.querySelector("input")).toBeNull();
});

describe("dashes and phone labels", () => {
  const COST_WHY = "AI cost isn't sent to the app yet";
  const NO_RUN_WHY = "No run is recorded for last night";
  const NO_DOWNLOAD_WHY = "No download is stored for last night";
  const go = (host: HTMLElement, name: string) => {
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent === name);
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };
  const dashPanel: AdminPanel = {
    ...panel,
    health: "—",
    runs: [
      {
        restaurant: "Outlet 1 Kitchen",
        state: "no_data",
        tries: null,
        rows: null,
        minutes: null,
        costPaise: null,
      },
    ],
    restaurants: [{ ...panel.restaurants[0]!, run: "no_data", costPaise: null }],
  };

  it("gives every value in the Restaurants and the older-summary tables its column name for phones", () => {
    const host = render(<AdminPanelScreen panel={dashPanel} onView={vi.fn()} />);
    for (const section of ["Restaurants", "Runs"]) {
      go(host, section);
      const table = host.querySelector("table");
      expect(table).not.toBeNull();
      const heads = [...(table?.querySelectorAll("thead th") ?? [])].map(
        (th) => th.textContent ?? "",
      );
      const first = table?.querySelector("tbody tr");
      const cells = [...(first?.querySelectorAll("td") ?? [])];
      expect(cells).toHaveLength(heads.length);
      cells.forEach((cell, index) => {
        // the last column of the Restaurants table is the button and has no name
        if (heads[index] === "") expect(cell.getAttribute("data-label")).toBeNull();
        else expect(cell.getAttribute("data-label")).toBe(heads[index]);
      });
      expect(heads.filter(Boolean).length).toBeGreaterThanOrEqual(5);
    }
  });

  it("explains a cost dash on hover, to screen readers and as visible text", () => {
    const host = render(<AdminPanelScreen panel={dashPanel} onView={vi.fn()} />);
    go(host, "Restaurants");
    const costCell = host.querySelector('td[data-label="Cost"]');
    const dash = costCell?.querySelector('[data-testid="admin-dash"]');
    expect(dash?.textContent).toBe("—");
    expect(dash?.getAttribute("title")).toBe(COST_WHY);
    expect(dash?.getAttribute("aria-label")).toBe(COST_WHY);
    expect(host.querySelector('[data-testid="admin-dash-note"]')?.textContent).toContain(COST_WHY);
    expect(costCell?.textContent).not.toContain("₹");
  });

  it("shows a dash with its reason for Result, Tries, Rows, Time and AI cost when nothing is stored for last night", () => {
    const host = render(<AdminPanelScreen panel={dashPanel} onView={vi.fn()} />);
    go(host, "Runs");
    const row = host.querySelector('[data-testid="admin-runs-fallback"] tbody tr');
    for (const [label, why] of [
      ["Result", NO_DOWNLOAD_WHY],
      ["Tries", NO_DOWNLOAD_WHY],
      ["Rows", NO_DOWNLOAD_WHY],
      ["Time", NO_DOWNLOAD_WHY],
      ["AI cost", COST_WHY],
    ] as const) {
      const dash = row?.querySelector(`td[data-label="${label}"] [data-testid="admin-dash"]`);
      expect(dash?.getAttribute("title"), label).toBe(why);
    }
    expect(row?.textContent).not.toContain("Done");
    const note = host.querySelector(
      '[data-testid="admin-runs-fallback"] [data-testid="admin-dash-note"]',
    );
    expect(note?.textContent).toContain(COST_WHY);
    expect(note?.textContent).toContain(NO_DOWNLOAD_WHY);
  });

  it("builds the whole fallback row from the same stored downloads as the headline", () => {
    const consistent: AdminPanel = {
      ...dashPanel,
      downloads: { ok: 1, total: 2 },
      night: { startedAt: "2026-12-11T00:20:00.000Z", endedAt: "2026-12-11T00:21:00.000Z" },
      runs: [
        {
          restaurant: "Outlet 1 Kitchen",
          state: "partial",
          tries: 4,
          rows: 1,
          minutes: 1,
          costPaise: null,
        },
      ],
    };
    const host = render(<AdminPanelScreen panel={consistent} onView={vi.fn()} />);
    go(host, "Runs");
    const fallback = host.querySelector('[data-testid="admin-runs-fallback"]');
    expect(fallback?.querySelector("h2")?.textContent).toBe("1 of 2 downloads OK last night");
    const row = fallback?.querySelector("tbody tr");
    expect(row?.querySelector('td[data-label="Result"]')?.textContent).toBe("Some failed");
    expect(row?.querySelector('td[data-label="Tries"]')?.textContent).toBe("4");
    expect(row?.querySelector('td[data-label="Rows"]')?.textContent).toBe("1");
    expect(row?.querySelector('td[data-label="Time"]')?.textContent).toBe("1 min");
    // nothing in the row is a dash that says "no download" while the headline counts downloads
    expect(row?.querySelector(`[title="${NO_DOWNLOAD_WHY}"]`)).toBeNull();
    expect(fallback?.textContent).toContain("05:50");
    expect(fallback?.textContent).toContain("05:51");
  });

  it("shows the Didn't start alarm on Platform health and on Runs only when the panel says so", () => {
    const alarmed: AdminPanel = { ...dashPanel, needsYou: true, didntStart: { day: "2026-12-11" } };
    const host = render(<AdminPanelScreen panel={alarmed} onView={vi.fn()} />);
    const alarm = host.querySelector('[data-testid="admin-didnt-start"]');
    expect(alarm?.getAttribute("role")).toBe("alert");
    expect(alarm?.textContent).toContain("Didn't start");
    expect(alarm?.textContent).toContain("Fri 11 Dec");
    expect(alarm?.textContent).toContain("07:00");
    go(host, "Runs");
    expect(host.querySelectorAll('[data-testid="admin-didnt-start"]')).toHaveLength(1);
    const quiet = render(<AdminPanelScreen panel={dashPanel} onView={vi.fn()} />);
    expect(quiet.querySelector('[data-testid="admin-didnt-start"]')).toBeNull();
    go(quiet, "Runs");
    expect(quiet.querySelector('[data-testid="admin-didnt-start"]')).toBeNull();
  });

  it("leaves the big headline out when there is nothing to say, and keeps the cost dash with its reason", () => {
    const host = render(<AdminPanelScreen panel={{ ...dashPanel, health: "" }} onView={vi.fn()} />);
    expect(host.querySelector('[data-testid="admin-health-headline"]')).toBeNull();
    expect(host.querySelector("main h2")).toBeNull();
    expect(host.textContent).not.toContain("Needs a person");
    const stat = [...host.querySelectorAll("p")].find(
      (p) => p.textContent === "Cost this month",
    )?.parentElement;
    expect(stat?.querySelector('[data-testid="admin-dash"]')?.getAttribute("title")).toBe(COST_WHY);
  });

  it("hides the Platform health headline while the alarm shows, so the alarm is the headline", () => {
    const host = render(
      <AdminPanelScreen
        panel={{ ...dashPanel, health: "1 restaurant updated", didntStart: { day: "2026-12-11" } }}
        onView={vi.fn()}
      />,
    );
    expect(host.querySelector('[data-testid="admin-health-headline"]')).toBeNull();
    expect(host.querySelector("main h2")).toBeNull();
    expect(host.textContent).not.toContain("1 restaurant updated");
    expect(host.querySelector('[data-testid="admin-didnt-start"]')).not.toBeNull();
    expect(
      host.querySelector('[data-testid="admin-dash"][title="No run is recorded for last night"]'),
    ).toBeNull();
  });

  it("names the day of the run line when the night it shows is not the night the alarm is about", () => {
    const alarmOldNight: AdminPanel = {
      ...dashPanel,
      didntStart: { day: "2026-12-11" },
      night: { startedAt: "2026-12-10T00:20:00.000Z", endedAt: "2026-12-10T00:21:00.000Z" },
    };
    const host = render(<AdminPanelScreen panel={alarmOldNight} onView={vi.fn()} />);
    expect(host.textContent).toContain("Thu 10 Dec run");
    expect(host.textContent).not.toContain("Last night's run");
    expect(host.textContent).toContain("05:50");
  });

  it("shows 'none' on the alarm's night in the downloads strip, and keeps the dated run line", () => {
    const days = [
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ];
    const alarmStrip: AdminPanel = {
      ...dashPanel,
      didntStart: { day: "2026-12-11" },
      night: { startedAt: "2026-12-10T00:20:00.000Z", endedAt: "2026-12-10T00:21:00.000Z" },
      freshness: [
        ...days.map((day) => ({ day, downloads: day === "2026-12-10" ? 2 : null, pending: false })),
        { day: "2026-12-11", downloads: null, pending: false, none: true },
      ],
    };
    const host = render(<AdminPanelScreen panel={alarmStrip} onView={vi.fn()} />);
    const items = [...host.querySelectorAll("main ol li")].map((li) => li.textContent ?? "");
    expect(items).toHaveLength(7);
    expect(items[0]).toContain("Sat 5 Dec");
    expect(items[6]).toContain("Fri 11 Dec");
    expect(items[6]).toContain("none");
    expect(items[5]).toContain("2");
    expect(host.textContent).toContain("Thu 10 Dec run");
  });

  it("keeps 'Last night's run' when there is no alarm, and dates the line in the alarm state", () => {
    const noAlarm: AdminPanel = {
      ...dashPanel,
      night: { startedAt: "2026-12-10T00:20:00.000Z", endedAt: "2026-12-10T00:21:00.000Z" },
    };
    const host = render(<AdminPanelScreen panel={noAlarm} onView={vi.fn()} />);
    expect(host.textContent).toContain("Last night's run");
    expect(host.textContent).not.toContain("Thu 10 Dec run");
    const sameNight: AdminPanel = {
      ...noAlarm,
      didntStart: { day: "2026-12-10" },
    };
    const host2 = render(<AdminPanelScreen panel={sameNight} onView={vi.fn()} />);
    // In the alarm state the line is always dated with the run it describes, never "Last night's run".
    expect(host2.textContent).toContain("Thu 10 Dec run");
    expect(host2.textContent).not.toContain("Last night's run");
  });

  it("shows real figures, not dashes, when last night has a run with a cost", () => {
    const real: AdminPanel = {
      ...dashPanel,
      health: "1 restaurant updated",
      costsPaise: 29,
      runs: [
        {
          restaurant: "Outlet 1 Kitchen",
          state: "done",
          tries: 1,
          rows: 1,
          minutes: 3,
          costPaise: 29,
        },
      ],
      restaurants: [{ ...dashPanel.restaurants[0]!, run: "done", costPaise: 29 }],
    };
    const host = render(<AdminPanelScreen panel={real} onView={vi.fn()} />);
    expect(host.textContent).toContain("1 restaurant updated");
    expect(host.querySelector('[data-testid="admin-dash"]')).toBeNull();
    go(host, "Runs");
    const row = host.querySelector('[data-testid="admin-runs-fallback"] tbody tr');
    expect(row?.querySelector('td[data-label="Time"]')?.textContent).toBe("3 min");
    expect(row?.querySelector('td[data-label="AI cost"]')?.textContent).toMatch(/₹\s?0\.29/);
    expect(row?.querySelector('td[data-label="Result"]')?.textContent).toBe("Done");
    expect(host.querySelector('[data-testid="admin-dash-note"]')).toBeNull();
  });
});

describe("Runs step rows and run status (12 Dec live fixes)", () => {
  const step = (over: Record<string, unknown>) => ({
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
  const blocked = step({
    platform: "swiggy",
    dataType: "all",
    periodStart: null,
    periodEnd: null,
    method: "none",
    status: "blocked",
    seconds: null,
    error: "Swiggy still signs us in, but this login can no longer open its Reports page.",
  });
  const run = (over: Record<string, unknown>) => ({
    restaurant: "Restaurant 1",
    runId: "nightly-1",
    kind: "nightly",
    manual: false,
    machine: "server",
    scheduledFor: null,
    startedAt: "2026-12-12T00:20:01Z",
    endedAt: "2026-12-12T00:21:59Z",
    status: "done",
    error: null,
    steps: [],
    ...over,
  });
  const open = (runs: unknown[]) =>
    render(
      <AdminRunsSection runs={runs as AdminFetchRun[]} now={new Date("2026-12-12T01:00:00Z")} />,
    );
  const stateOf = (host: HTMLElement, index: number) =>
    host.querySelectorAll('[data-testid="admin-run-state"]')[index];

  it("gives every value in a step row its label: Days, Method, Time, Result (no Started or Rows)", () => {
    const host = open([run({ steps: [step({ attempts: 4 }), blocked] })]);
    const rows = [...host.querySelectorAll('[data-testid="admin-run-step"]')];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const labels = [...row.querySelectorAll("[data-label]")].map((item) =>
        item.getAttribute("data-label"),
      );
      expect(labels).toEqual(["Days", "Method", "Time", "Result"]);
    }
    // the dashes carry a label too, so a lone "—" is never unnamed
    const blockedLabels = Object.fromEntries(
      [...rows[1]!.querySelectorAll("[data-label]")].map((item) => [
        item.getAttribute("data-label"),
        item.textContent,
      ]),
    );
    expect(blockedLabels).toMatchObject({
      Days: "—",
      Method: "No download",
      Time: "—",
      Result: "Blocked",
    });
  });

  it("names the method in plain words and drops the Fast / Clicked / Fast then clicked summary line", () => {
    const host = open([
      run({
        steps: [
          step({}),
          step({ dataType: "weekly", method: "click" }),
          step({ dataType: "payout", method: "fallback" }),
        ],
      }),
    ]);
    const text = host.textContent ?? "";
    expect(text).toContain("Quick download");
    expect(text).toContain("Clicked through the site");
    expect(text).toContain("Quick download, then clicked");
    expect(text).not.toMatch(/Fast \d|Clicked \d|Fast then clicked/);
    expect(text).not.toContain("Fast ·");
    expect(host.querySelector(".runs-sum-ways")).toBeNull();
  });

  it("shows green Done only when every step is OK", () => {
    const host = open([
      run({ steps: [step({}), step({ dataType: "weekly", status: "skipped", method: "none" })] }),
    ]);
    expect(stateOf(host, 0)?.textContent).toBe("Done");
    expect(stateOf(host, 0)?.className).toContain("owner-pill-good");
  });

  it("shows amber 'Finished · 1 problem' (singular) when one step is blocked and another is OK", () => {
    const host = open([run({ steps: [step({}), blocked] })]);
    expect(stateOf(host, 0)?.textContent).toBe("Finished · 1 problem");
    expect(stateOf(host, 0)?.className).toContain("owner-pill-watch");
    expect(host.textContent).toContain("1 of 2 OK");
    expect(host.textContent).not.toContain("Done");
  });

  it("shows 'Finished · 2 problems' (plural) and red when every step is blocked or failed", () => {
    const host = open([
      run({ steps: [blocked, step({ status: "failed", method: "click" })] }),
      run({ runId: "retry-1", steps: [blocked] }),
    ]);
    expect(stateOf(host, 0)?.textContent).toBe("Finished · 2 problems");
    expect(stateOf(host, 0)?.className).toContain("owner-pill-act");
    expect(stateOf(host, 1)?.textContent).toBe("Finished · 1 problem");
    expect(stateOf(host, 1)?.className).toContain("owner-pill-act");
    expect(host.textContent).toContain("0 of 1 OK");
    expect(host.textContent).not.toContain("Done");
  });

  it("keeps the other run states as they were", () => {
    const host = open([
      run({
        status: "running",
        endedAt: null,
        startedAt: "2026-12-12T00:50:00Z",
        steps: [step({})],
      }),
      run({ status: "failed", steps: [step({})] }),
    ]);
    expect(stateOf(host, 0)?.textContent).toBe("Running");
    expect(stateOf(host, 1)?.textContent).toBe("Failed");
  });
});

describe("Platform health names a blocked app", () => {
  const blockedPanel: AdminPanel = {
    ...panel,
    needsYou: true,
    runs: [{ restaurant: "Sample", state: "partial", blockedApps: 1 }],
    blockedApps: [
      {
        restaurant: "Sample",
        outlet: "outlet 1",
        platform: "swiggy",
        status: "blocked",
        lastStored: "2026-12-01",
      },
      {
        restaurant: "Sample",
        outlet: "outlet 2",
        platform: "zomato",
        status: "failed",
        lastStored: null,
      },
    ],
    downloads: { ok: 1, total: 1 },
  };

  it("says what needs you and since which stored day, and not 'Nothing needs you'", () => {
    const host = render(<AdminPanelScreen panel={blockedPanel} onView={vi.fn()} />);
    const lines = [...host.querySelectorAll('[data-testid="admin-blocked-app"]')].map(
      (item) => item.textContent,
    );
    expect(lines).toEqual([
      "outlet 1 · Swiggy blocked · no new data since 1 Dec",
      "outlet 2 · Zomato failed",
    ]);
    expect(host.textContent).toContain("Needs a person");
    // the headline says so too, instead of "All 1 restaurants updated"
    expect(host.querySelector('[data-testid="admin-health-headline"]')?.textContent).toBe(
      "2 apps need you",
    );
    expect(host.textContent).not.toContain("All 1 restaurants updated");
    expect(host.textContent).toContain("Downloads OK");
    expect(host.textContent).not.toContain("Nothing needs you");
    // the restaurant row is not "Done", and it is not listed twice in the needs list
    expect(host.textContent).toContain("Some failed");
    expect(host.textContent).not.toContain("Sample · Some failed");
  });
});

describe("the line under the Didn't start alarm", () => {
  const alarmPanel = (alarmRun: AdminPanel["alarmRun"]): AdminPanel => ({
    ...panel,
    didntStart: { day: "2026-12-12" },
    night: null,
    alarmRun,
  });
  const line = (host: HTMLElement) => host.querySelector('[data-testid="admin-run-line"]');

  it("is dated with the date and start-end times of the run it describes, even when that run is older than yesterday", () => {
    const host = render(
      <AdminPanelScreen
        panel={alarmPanel({
          startedAt: "2026-12-10T00:20:00.000Z",
          endedAt: "2026-12-10T00:21:00.000Z",
        })}
        onView={vi.fn()}
      />,
    );
    expect(line(host)?.textContent?.replace(/\s+/g, " ")).toBe(
      "Thu 10 Dec run · 05:50 – 05:51 · 2 restaurants",
    );
    expect(host.textContent).not.toContain("Last night's run");
  });

  it("is hidden when there is no run to describe", () => {
    const host = render(<AdminPanelScreen panel={alarmPanel(null)} onView={vi.fn()} />);
    expect(line(host)).toBeNull();
    expect(host.textContent).toContain("Didn't start");
    expect(host.textContent).not.toContain("Last night's run");
    expect(host.textContent).not.toContain("1 restaurant");
  });
});
