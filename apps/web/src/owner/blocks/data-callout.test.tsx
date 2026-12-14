// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { buildDataCallout, DataCallout } from "./data-callout";

let root: Root | null = null;

function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(node);
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const zomato = {
  name: "Zomato",
  latestDaily: "2026-12-03",
  latestPaidWeek: { from: "2026-11-16", toInclusive: "2026-11-22" },
};
const swiggy = {
  name: "Swiggy",
  latestDaily: "2026-12-01",
  latestPaidWeek: { from: "2026-11-15", toInclusive: "2026-11-21" },
};

it("builds one-app lines from the app's own name and dates", () => {
  expect(buildDataCallout([zomato])).toEqual({
    metricsLine: "All metrics: data till Zomato 3 Dec",
    payoutLine: "Payout metrics: latest paid week Zomato 16 – 22 Nov",
  });
});

it("joins two apps on the same daily date without a year", () => {
  const same = { ...swiggy, latestDaily: "2026-12-03" };
  const lines = buildDataCallout([zomato, same]);
  expect(lines.metricsLine).toBe("All metrics: data till Zomato 3 Dec · Swiggy 3 Dec");
  expect(lines.payoutLine).toBe(
    "Payout metrics: latest paid week Zomato 16 – 22 Nov · Swiggy 15 – 21 Nov",
  );
  expect(lines.metricsLine).not.toMatch(/2026/);
});

it("joins two apps on different dates without a year when both are in the same year", () => {
  expect(buildDataCallout([zomato, swiggy]).metricsLine).toBe(
    "All metrics: data till Zomato 3 Dec · Swiggy 1 Dec",
  );
});

it("names a lagging app's last daily day instead of not in yet when it was left out", () => {
  const lagging = { ...swiggy, latestDaily: null, lastDaily: "2026-12-01" };
  expect(buildDataCallout([zomato, lagging]).metricsLine).toBe(
    "All metrics: data till Zomato 3 Dec · Swiggy 1 Dec",
  );
});

it("marks a missing app as not in yet for daily data or a paid week", () => {
  const noDaily = { name: "Swiggy", latestDaily: null, latestPaidWeek: swiggy.latestPaidWeek };
  const noWeek = { name: "Swiggy", latestDaily: "2026-12-01", latestPaidWeek: null };
  expect(buildDataCallout([zomato, noDaily]).metricsLine).toBe(
    "All metrics: data till Zomato 3 Dec · Swiggy not in yet",
  );
  expect(buildDataCallout([zomato, noWeek]).payoutLine).toBe(
    "Payout metrics: latest paid week Zomato 16 – 22 Nov · Swiggy not in yet",
  );
});

it("joins N apps in data order", () => {
  const magic = {
    name: "Magicpin",
    latestDaily: "2026-11-30",
    latestPaidWeek: { from: "2026-11-09", toInclusive: "2026-11-15" },
  };
  const lines = buildDataCallout([zomato, swiggy, magic]);
  expect(lines.metricsLine).toBe(
    "All metrics: data till Zomato 3 Dec · Swiggy 1 Dec · Magicpin 30 Nov",
  );
  expect(lines.payoutLine).toContain("Magicpin 9 – 15 Nov");
});

it("adds a year when daily or payout dates cross a year", () => {
  const late = {
    name: "Zomato",
    latestDaily: "2025-12-28",
    latestPaidWeek: { from: "2025-12-28", toInclusive: "2026-01-03" },
  };
  const early = {
    name: "Swiggy",
    latestDaily: "2026-01-03",
    latestPaidWeek: { from: "2025-12-27", toInclusive: "2026-01-02" },
  };
  const lines = buildDataCallout([late, early]);
  expect(lines.metricsLine).toBe("All metrics: data till Zomato 28 Dec 2025 · Swiggy 3 Jan 2026");
  expect(lines.payoutLine).toContain("2025");
  expect(lines.payoutLine).toContain("2026");
  expect(lines.payoutLine).toContain("Zomato 28 Dec 2025 – 3 Jan 2026");
});

it("hides the payout line when showPayoutWeek is off, and shows it when on", () => {
  const hidden = render(<DataCallout apps={[zomato, swiggy]} />);
  expect(hidden.querySelector("[data-callout=metrics]")?.textContent).toBe(
    "All metrics: data till Zomato 3 Dec · Swiggy 1 Dec",
  );
  expect(hidden.querySelector("[data-callout=payout]")).toBeNull();
  act(() => root?.unmount());
  document.body.replaceChildren();
  const shown = render(<DataCallout apps={[zomato, swiggy]} showPayoutWeek />);
  expect(shown.querySelector("[data-callout=payout]")?.textContent).toBe(
    "Payout metrics: latest paid week Zomato 16 – 22 Nov · Swiggy 15 – 21 Nov",
  );
});

it("names a pending payout week next to the latest paid one, and never sums it", () => {
  const pending = { ...zomato, pendingWeek: { from: "2026-11-23", toInclusive: "2026-11-29" } };
  expect(buildDataCallout([pending, swiggy]).payoutLine).toBe(
    "Payout metrics: latest paid week Zomato 16 – 22 Nov (23 – 29 Nov not paid yet) · Swiggy 15 – 21 Nov",
  );
});

it("shows a line about an app only when that app is picked", () => {
  const notes = [
    "Swiggy figures after 1 Dec haven't come in yet, so changes compare 25 Nov–1 Dec with 18–24 Nov.",
    "Zomato's ad charge for 28 Nov – 1 Dec isn't in its payout file yet. Swiggy figures after 1 Dec haven't come in yet.",
    "No data for 5 Dec, so that day is left out of both periods.",
  ];
  const text = (host: HTMLElement) =>
    [...host.querySelectorAll("[data-callout=note]")].map((item) => item.textContent);
  const zomatoOnly = render(<DataCallout apps={[zomato]} notes={notes} />);
  expect(text(zomatoOnly)).toEqual([
    "Zomato's ad charge for 28 Nov – 1 Dec isn't in its payout file yet.",
    "No data for 5 Dec, so that day is left out of both periods.",
  ]);
  act(() => root?.unmount());
  document.body.replaceChildren();
  const swiggyOnly = render(<DataCallout apps={[swiggy]} notes={notes} />);
  expect(text(swiggyOnly)).toEqual([
    "Swiggy figures after 1 Dec haven't come in yet, so changes compare 25 Nov–1 Dec with 18–24 Nov.",
    "Swiggy figures after 1 Dec haven't come in yet.",
    "No data for 5 Dec, so that day is left out of both periods.",
  ]);
  act(() => root?.unmount());
  document.body.replaceChildren();
  const both = render(<DataCallout apps={[zomato, swiggy]} notes={notes} />);
  expect(text(both)).toEqual(notes);
});

// ---- Phone (600 px and narrower): one line, a link, and the notes as bullets ----
function width(px: number) {
  vi.stubGlobal("matchMedia", (query: string) => {
    const max = /max-width: (\d+)px/.exec(query)?.[1];
    return {
      matches: max !== undefined && px <= Number(max),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });
}
const click = (element: Element | null | undefined) =>
  act(() => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

it("keeps the paragraphs above 600 px", () => {
  width(601);
  const host = render(<DataCallout apps={[zomato, swiggy]} showPayoutWeek />);
  expect(host.querySelector("[data-callout=metrics]")?.textContent).toBe(
    "All metrics: data till Zomato 3 Dec · Swiggy 1 Dec",
  );
  expect(host.querySelector("[data-testid=callout-more]")).toBeNull();
});

it("shows only the link at 600 px and under (the chip row already names the days), with the days in the bullets", () => {
  width(600);
  const host = render(<DataCallout apps={[zomato, swiggy]} showPayoutWeek />);
  expect(host.querySelector("[data-callout=summary]")).toBeNull();
  expect(host.textContent).not.toContain("Data till");
  expect(host.querySelector("[data-callout=metrics]")).toBeNull();
  expect(host.querySelector("[data-testid=callout-more]")?.textContent).toContain(
    "How these numbers work",
  );
  const bullets = [...host.querySelectorAll("[data-callout=bullets] li")].map((i) => i.textContent);
  expect(bullets).toContain("Zomato: daily reports to 3 Dec");
  expect(bullets).toContain("Swiggy: daily reports to 1 Dec");
});

it("slides from the old height to the new one, with real pixel heights", () => {
  width(1280);
  const calls: Keyframe[][] = [];
  const proto = HTMLElement.prototype as unknown as {
    animate?: unknown;
    getAnimations?: unknown;
  };
  const oldAnimate = proto.animate;
  const oldGet = proto.getAnimations;
  proto.animate = (frames: Keyframe[]) => {
    calls.push(frames);
    return { cancel() {} };
  };
  proto.getAnimations = () => [];
  const heights = [40, 80];
  let call = 0;
  const spy = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(() => ({ height: heights[Math.min(call, 1)] }) as DOMRect);
  try {
    const host = render(<DataCallout apps={[zomato, swiggy]} />);
    call = 1;
    act(() => {
      root?.render(<DataCallout apps={[zomato, swiggy]} notes={["One more line of notes."]} />);
    });
    expect(host.querySelector("[data-callout=note]")).not.toBeNull();
    expect(calls.length).toBe(1);
    expect(calls[0]?.[0]?.height).toBe("40px");
    expect(calls[0]?.[1]?.height).toBe("80px");
  } finally {
    spy.mockRestore();
    proto.animate = oldAnimate;
    proto.getAnimations = oldGet;
  }
});

it("opens and closes the notes in place, as bullets that follow the apps and the notes", () => {
  width(390);
  const host = render(
    <DataCallout
      apps={[zomato, swiggy]}
      showPayoutWeek
      notes={["Swiggy figures after 1 Dec haven't come in yet."]}
    />,
  );
  const link = host.querySelector("[data-testid=callout-more]");
  const list = host.querySelector("[data-callout=bullets]") as HTMLElement;
  expect(link?.getAttribute("aria-expanded")).toBe("false");
  expect(list.hidden).toBe(true);
  click(link);
  expect(link?.getAttribute("aria-expanded")).toBe("true");
  expect(list.hidden).toBe(false);
  expect([...list.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
    "Zomato: daily reports to 3 Dec",
    "Swiggy: daily reports to 1 Dec",
    "Zomato: latest paid week 16 – 22 Nov",
    "Swiggy: latest paid week 15 – 21 Nov",
    "Swiggy: nothing after 1 Dec yet",
  ]);
  click(link);
  expect(list.hidden).toBe(true);
  expect(link?.getAttribute("aria-expanded")).toBe("false");
});

it("drops a note about an app that is not picked, in the bullets too", () => {
  width(390);
  const host = render(
    <DataCallout apps={[zomato]} notes={["Swiggy figures after 1 Dec haven't come in yet."]} />,
  );
  const bullets = [...host.querySelectorAll("[data-callout=bullets] li")].map((i) => i.textContent);
  expect(bullets).toEqual(["Zomato: daily reports to 3 Dec"]);
});

it("uses the estimate wording for payouts when a page asks for it", () => {
  width(390);
  const host = render(
    <DataCallout
      apps={[
        { ...zomato, lastActualPayout: "2026-11-30", payoutEstimated: true },
        { ...swiggy, lastActualPayout: null },
      ]}
      showPayoutWeek
    />,
  );
  const bullets = [...host.querySelectorAll("[data-callout=bullets] li")].map((i) => i.textContent);
  expect(bullets).toContain("Zomato: payouts actual to 30 Nov");
  expect(bullets).toContain("Swiggy: no payout file yet");
  expect(bullets).toContain("Later days are estimated");
});
