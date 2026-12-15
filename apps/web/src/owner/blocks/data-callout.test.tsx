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

it("leaves the payout bullets out when showPayoutWeek is off, and shows them when on", () => {
  const bulletsOf = (host: HTMLElement) =>
    [...host.querySelectorAll("[data-callout=bullets] li")].map((item) => item.textContent);
  const hidden = render(<DataCallout apps={[zomato, swiggy]} />);
  expect(bulletsOf(hidden)).toEqual([
    "Zomato daily reports to 3 Dec · Swiggy daily reports to 1 Dec",
  ]);
  act(() => root?.unmount());
  document.body.replaceChildren();
  const shown = render(<DataCallout apps={[zomato, swiggy]} showPayoutWeek />);
  expect(bulletsOf(shown)).toContain("Zomato: latest paid week 16 – 22 Nov");
  expect(bulletsOf(shown)).toContain("Swiggy: latest paid week 15 – 21 Nov");
});

it("names a pending payout week next to the latest paid one, and never sums it", () => {
  const pending = { ...zomato, pendingWeek: { from: "2026-11-23", toInclusive: "2026-11-29" } };
  expect(buildDataCallout([pending, swiggy]).payoutLine).toBe(
    "Payout metrics: latest paid week Zomato 16 – 22 Nov (23 – 29 Nov not paid yet) · Swiggy 15 – 21 Nov",
  );
});

it("shows a bullet about an app only when that app is picked", () => {
  const notes = [
    "Swiggy figures after 1 Dec haven't come in yet, so changes compare 25 Nov–1 Dec with 18–24 Nov.",
    "Zomato's ad charge for 28 Nov – 1 Dec isn't in its payout file yet. Swiggy figures after 1 Dec haven't come in yet.",
    "No data for 5 Dec, so that day is left out of both periods.",
  ];
  const text = (host: HTMLElement) =>
    [...host.querySelectorAll("[data-callout=bullets] li")]
      .map((item) => item.textContent ?? "")
      .join(" | ");
  const zomatoOnly = text(render(<DataCallout apps={[zomato]} notes={notes} />));
  expect(zomatoOnly).toContain("Zomato");
  expect(zomatoOnly).toContain("28 Nov – 1 Dec");
  expect(zomatoOnly).toContain("5 Dec");
  expect(zomatoOnly).not.toContain("Swiggy");
  act(() => root?.unmount());
  document.body.replaceChildren();
  const swiggyOnly = text(render(<DataCallout apps={[swiggy]} notes={notes} />));
  expect(swiggyOnly).toContain("Swiggy");
  expect(swiggyOnly).toContain("1 Dec");
  expect(swiggyOnly).toContain("5 Dec");
  expect(swiggyOnly).not.toContain("ad charge");
  act(() => root?.unmount());
  document.body.replaceChildren();
  const both = text(render(<DataCallout apps={[zomato, swiggy]} notes={notes} />));
  expect(both).toContain("ad charge");
  expect(both).toContain("Swiggy");
  expect(both).toContain("5 Dec");
});

// ---- Every width: a link, and the notes as bullets ----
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

it("folds on every width: the same link and the same bullets at 390, 600, 601, 768, 1024 and 1280 px, never the paragraphs", () => {
  const seen: string[] = [];
  for (const px of [390, 600, 601, 768, 1024, 1280]) {
    width(px);
    const host = render(<DataCallout apps={[zomato, swiggy]} showPayoutWeek />);
    expect(host.querySelector("[data-callout=metrics]")).toBeNull();
    expect(host.querySelector("[data-callout=payout]")).toBeNull();
    expect(host.textContent).not.toContain("Data till");
    expect(host.textContent).not.toContain("All metrics");
    expect(host.querySelector("[data-testid=callout-more]")?.textContent).toContain(
      "How these numbers work",
    );
    expect((host.querySelector("[data-callout=bullets]") as HTMLElement).hidden).toBe(true);
    seen.push(
      [...host.querySelectorAll("[data-callout=bullets] li")].map((i) => i.textContent).join("|"),
    );
    act(() => root?.unmount());
    document.body.replaceChildren();
  }
  expect(new Set(seen).size).toBe(1);
});

it("opens and closes with the keyboard keys a button answers to, and keeps its labels", () => {
  width(1280);
  const host = render(<DataCallout apps={[zomato, swiggy]} showPayoutWeek />);
  const link = host.querySelector("[data-testid=callout-more]") as HTMLButtonElement;
  const list = host.querySelector("[data-callout=bullets]") as HTMLElement;
  expect(link.tagName).toBe("BUTTON");
  expect(link.getAttribute("type")).toBe("button");
  expect(link.getAttribute("aria-controls")).toBe(list.id);
  expect(link.getAttribute("aria-expanded")).toBe("false");
  expect(list.hidden).toBe(true);
  click(link);
  expect(link.getAttribute("aria-expanded")).toBe("true");
  expect(list.hidden).toBe(false);
  expect(list.tagName).toBe("UL");
});

it("shows only the link at 600 px (the chip row already names the days), with the days in the bullets", () => {
  width(600);
  const host = render(<DataCallout apps={[zomato, swiggy]} showPayoutWeek />);
  expect(host.querySelector("[data-callout=summary]")).toBeNull();
  expect(host.textContent).not.toContain("Data till");
  expect(host.querySelector("[data-callout=metrics]")).toBeNull();
  expect(host.querySelector("[data-testid=callout-more]")?.textContent).toContain(
    "How these numbers work",
  );
  const bullets = [...host.querySelectorAll("[data-callout=bullets] li")].map((i) => i.textContent);
  expect(bullets).toContain("Zomato daily reports to 3 Dec · Swiggy daily reports to 1 Dec");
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
      root?.render(
        <DataCallout
          apps={[zomato, swiggy]}
          notes={["No data for 5 Dec, so that day is left out of both periods."]}
        />,
      );
    });
    expect(host.textContent).toContain("5 Dec");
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
    "Zomato daily reports to 3 Dec · Swiggy daily reports to 1 Dec",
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
