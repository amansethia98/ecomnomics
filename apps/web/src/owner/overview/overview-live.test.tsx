// @vitest-environment jsdom
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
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
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("shows the live figures once and asks the API only for the restaurant it opened", async () => {
  const data = overviewFixture({ outlets: 1 });
  const { host, fetchMock } = await mount(
    async () => new Response(JSON.stringify(data), { status: 200 }),
  );
  expect(host.querySelector("[data-testid='owner-overview']")).not.toBeNull();
  // The screen's first query matches the default one, so it is not sent twice.
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
    "/api/v1/restaurants/r-test/overview?preset=last_7&compare=on&grain=day",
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
