// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (msg: string | TemplateStringsArray, ...values: unknown[]) =>
      typeof msg === "string"
        ? msg
        : msg.reduce(
            (text, part, index) => text + (index ? String(values[index - 1]) : "") + part,
            "",
          ),
  }),
}));

import { OVERVIEW_CARD_DEFS } from "@rakazo/contracts";
import { overviewFixture } from "./overview-fixture";
import { LiveOverview, overviewQueryString } from "./overview-live";
import { changeArrow, changePct, formatChangePct } from "./overview-model";

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function mount(response: () => Promise<Response>) {
  const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => response());
  vi.stubGlobal("fetch", fetchMock);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<LiveOverview restaurantId="r-test" fallback={<p>fallback shown</p>} />);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { host, fetchMock };
}

it("builds the API query from the screen's choices", () => {
  expect(
    overviewQueryString({ preset: "last_7", compare: "on", outletIds: null, grain: "day" }),
  ).toBe("preset=last_7&compare=on&grain=day");
  expect(
    overviewQueryString({
      preset: "last_7",
      compare: "on",
      platform: "zomato",
      outletIds: null,
      grain: "day",
    }),
  ).toBe("preset=last_7&compare=on&platform=zomato&grain=day");
  expect(
    overviewQueryString({
      preset: "custom",
      custom: { from: "2026-02-01", toInclusive: "2026-02-10" },
      compare: "off",
      outletIds: ["o1", "o2"],
      grain: "week",
    }),
  ).toBe(
    "preset=custom&from=2026-02-01&toInclusive=2026-02-10&compare=off&grain=week&outletIds=o1%2Co2",
  );
});

it("keeps today's page while the live Overview is switched off", async () => {
  const { host } = await mount(
    async () =>
      new Response(JSON.stringify({ code: "overview_live_off", error: "off" }), { status: 409 }),
  );
  expect(host.textContent).toContain("fallback shown");
});

it("never shows demo figures when the read fails, and retries on request", async () => {
  const { host, fetchMock } = await mount(async () => new Response("{}", { status: 500 }));
  expect(host.textContent).toContain("Couldn't load your figures. Try again.");
  expect(host.textContent).not.toContain("fallback shown");
  expect(host.querySelector("[data-testid='owner-overview']")).toBeNull();
  const button = host.querySelector("button");
  await act(async () => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  // Each try also reads the other ranges once, so the callout can keep room for their lines.
  expect(fetchMock).toHaveBeenCalledTimes(2 * (1 + 7));
});

it("shows the live figures once and asks the API only for the restaurant it opened", async () => {
  const data = overviewFixture({ outlets: 1 });
  const { host, fetchMock } = await mount(
    async () => new Response(JSON.stringify(data), { status: 200 }),
  );
  expect(host.querySelector("[data-testid='owner-overview']")).not.toBeNull();
  // The screen's first query matches the default one, so it is not sent twice.
  // The page's own read, plus one read per range for the callout's room (same apps and compare).
  expect(fetchMock).toHaveBeenCalledTimes(1 + 7);
  const urls = fetchMock.mock.calls.map((call) => String(call[0]));
  expect(urls).toContain("/api/v1/restaurants/r-test/overview?preset=last_7&compare=on&grain=day");
  for (const url of urls) expect(url.startsWith("/api/v1/restaurants/r-test/overview?")).toBe(true);
  expect(new Set(urls.map((url) => new URL(url, "http://x").searchParams.get("preset"))).size).toBe(
    7,
  );
});

it("uses the same labels and tooltips as the approved fixture cards", () => {
  const fixture = overviewFixture();
  for (const card of fixture.cards) {
    const def = OVERVIEW_CARD_DEFS.find((item) => item.key === card.key);
    expect(def, card.key).toBeDefined();
    expect({
      label: def?.label,
      tooltip: def?.tooltip,
      metricKey: def?.metricKey,
      basis: def?.basis,
      unit: def?.unit,
    }).toEqual({
      label: card.label,
      tooltip: card.tooltip,
      metricKey: card.metricKey,
      basis: card.basis,
      unit: card.unit,
    });
  }
});

it("draws the approved sidebar with real links where pages exist, while loading and when ready", async () => {
  const data = overviewFixture();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(data), { status: 200 })),
  );
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const links = { Overview: "/restaurants/r1/overview", Settings: "/restaurants/r1/settings" };
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <LiveOverview restaurantId="r-test" fallback={<p>fallback</p>} sidebarLinks={links} />
      </MemoryRouter>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const side = host.querySelector(".side");
  expect(side?.querySelector("a[href='/restaurants/r1/settings']")?.textContent).toBe("Settings");
  expect(side?.querySelector("a.on[aria-current='page']")?.textContent).toBe("Overview");
  // Pages that are not built yet stay plain text.
  expect([...(side?.querySelectorAll("div.it") ?? [])].map((el) => el.textContent)).toContain(
    "Topline",
  );
  // One page header, one outlet picker.
  expect(host.querySelectorAll("[data-testid='outlet-picker-btn']")).toHaveLength(1);
  expect(host.querySelectorAll("h1")).toHaveLength(1);
});

it("keeps the sidebar when the figures fail to load", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("no", { status: 500 })),
  );
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <LiveOverview restaurantId="r-test" fallback={<p>fallback</p>} sidebarLinks={{}} />
      </MemoryRouter>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(host.querySelector("[data-testid='overview-failed']")).not.toBeNull();
  expect(host.querySelector(".side")).not.toBeNull();
});

it("shows a card's change the same way as the fixture: arrow follows the sign, colour from good or bad", async () => {
  // A fully settled range: estimated cards carry their change in the (i) instead.
  const fixture = overviewFixture({ settled: true });
  const { host } = await mount(async () => new Response(JSON.stringify(fixture), { status: 200 }));
  for (const card of fixture.cards) {
    const line = host.querySelector(`[data-card='${card.key}'] .ch`)?.textContent ?? "";
    const pct = formatChangePct(changePct(card.value, card.previous));
    if (!pct) continue;
    expect(line).toContain(`${changeArrow(changePct(card.value, card.previous))} ${pct}`);
  }
});

it("keeps the sidebar while the first figures are loading", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <MemoryRouter>
        <LiveOverview restaurantId="r-test" fallback={<p>fallback</p>} sidebarLinks={{}} />
      </MemoryRouter>,
    );
  });
  expect(host.querySelector("[data-testid='overview-loading']")).not.toBeNull();
  expect(host.querySelector(".side")).not.toBeNull();
});
