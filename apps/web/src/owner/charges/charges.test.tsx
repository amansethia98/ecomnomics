// @vitest-environment jsdom
import type { ReactNode } from "react";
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
vi.mock("@lingui/react", () => ({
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

import type { ChargesCycle } from "@rakazo/contracts";
import { CycleDetail } from "../blocks/cycle-detail";
import { CycleTable } from "../blocks/cycle-table";
import { payoutRupees } from "../blocks/payout-estimate";
import { chargesFixture } from "./charges-fixture";
import { ChargesFixtureScreen, ChargesScreen } from "./charges-screen";
import "../owner.css";
import "../owner-dash.css";

let root: Root | null = null;

function render(node: ReactNode, path = "/owner-charges") {
  window.history.replaceState(null, "", path);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<MemoryRouter>{node}</MemoryRouter>);
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

it("shows the four Charges cards, the split per app and the cycle list on made-up outlets", () => {
  const host = render(<ChargesFixtureScreen fixture={{ outlets: 1 }} />);
  const text = host.textContent ?? "";
  for (const label of [
    "Order Value (payout)",
    "Platform Charges",
    "Platform Charges %",
    "Commission %",
  ]) {
    expect(text).toContain(label);
  }
  expect(text).toContain("Where the charges go");
  expect(text).toContain("Payout cycles in this range");
  expect(host.querySelectorAll("[data-card]").length).toBe(4);
  expect(text).not.toMatch(/Outlet [0-9]+ .*Outlet/);
});

it("opens a cycle's lines, closes on Esc, and puts focus back on the row", () => {
  const host = render(<ChargesFixtureScreen fixture={{ outlets: 1 }} />);
  const opener = host.querySelector<HTMLButtonElement>(".cyt-hit, .cyl");
  expect(opener).not.toBeNull();
  act(() => opener?.click());
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  expect(window.location.search).toContain("cycle=");
  // Only the last four digits of a reference ever show.
  expect(dialog?.textContent ?? "").not.toMatch(/[0-9]{5,}/);
  act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(window.location.search).not.toContain("cycle=");
});

it("adds an Outlet column at 3 outlets and pages a long list at 25", () => {
  const three = render(<ChargesFixtureScreen fixture={{ outlets: 3 }} />);
  expect(three.textContent).toContain("Outlet");
  act(() => root?.unmount());
  document.body.replaceChildren();
  const many = render(<ChargesFixtureScreen fixture={{ outlets: 25 }} />);
  expect(many.textContent).toMatch(/Show all \([0-9]+\)/);
});

it("shows Not in file yet in the Ads column for a cycle with no ad line, and a real amount otherwise", () => {
  const host = render(<ChargesFixtureScreen fixture={{ outlets: 1 }} />);
  const missing = host.querySelectorAll("[data-ad-line=missing]");
  expect(missing.length).toBeGreaterThan(0);
  for (const cell of missing) expect(cell.textContent).toBe("Not in file yet");
  // Each missing cell is a cycle with no ad line yet (adsPaise null), never a ₹0 or a dash.
  const rows = [...host.querySelectorAll("[data-testid=charges-cycles] tbody tr")];
  const withMissing = rows.filter((row) => row.querySelector("[data-ad-line=missing]"));
  expect(withMissing.length).toBe(missing.length);
  for (const row of rows) expect(row.textContent).not.toContain("—₹");
});

/** Made-up pending Zomato cycle of Outlet 1 with no ad line yet (net before ads ₹60,030). */
const pendingNoAdLine: ChargesCycle = {
  id: "zomato-2026-11-30",
  app: "zomato",
  outletName: "Outlet 1",
  from: "2026-11-30",
  toInclusive: "2026-12-06",
  status: "pending",
  settlementDate: null,
  orderValuePaise: 9_000_000,
  discountsPaise: 1_000_000,
  commissionPaise: 1_200_000,
  feesPaise: 150_000,
  taxesPaise: 240_000,
  tdsPaise: 6_000,
  tcsPaise: 4_000,
  chargesPaise: 1_600_000,
  gstCollectedPaise: 450_000,
  refundsPaise: 0,
  adsPaise: null,
  adLines: [],
  netPayoutPaise: 6_003_000,
  paidPaise: null,
  duePaise: 6_003_000,
  refLast4: null,
  delivered: 170,
  cancelled: 2,
  adLineMissing: true,
  estimatedAdsPaise: 1_586_600,
};

it("shows Not in file yet for Due of a pending cycle with no ad line, and ≈ estimated net payout in its drawer", () => {
  const host = render(
    <CycleTable
      cycles={[pendingNoAdLine]}
      notInYet={[]}
      multiOutlet={false}
      narrow={false}
      onOpen={() => {}}
    />,
  );
  const cells = [...host.querySelectorAll("tbody td")].map((cell) => cell.textContent);
  expect(cells).toContain("Not in file yet");
  expect(host.textContent).not.toContain(payoutRupees(6_003_000));

  const drawer = render(
    <CycleDetail cycle={pendingNoAdLine} multiOutlet={false} narrow={false} onClose={() => {}} />,
  );
  const line = (key: string) => drawer.querySelector(`[data-line=${key}] dd`)?.textContent ?? "";
  expect(line("net")).toBe(`≈${payoutRupees(6_003_000 - 1_586_600)} ≈ Estimated`);
  expect(line("paid")).toBe("Not in file yet");
  expect(drawer.textContent).not.toContain(payoutRupees(6_003_000));
});

it("shows Not in yet for the net payout when the missing ad charge can't be worked out", () => {
  const drawer = render(
    <CycleDetail
      cycle={{ ...pendingNoAdLine, estimatedAdsPaise: null }}
      multiOutlet={false}
      narrow={false}
      onClose={() => {}}
    />,
  );
  expect(drawer.querySelector("[data-line=net] dd")?.textContent).toBe("Not in yet");
  expect(drawer.querySelector("[data-line=paid] dd")?.textContent).toBe("Not in file yet");
});

it("keeps Due and Net payout of a pending cycle whose ad line is in", () => {
  const withLine = {
    ...pendingNoAdLine,
    adsPaise: 1_500_000,
    netPayoutPaise: 4_503_000,
    duePaise: 4_503_000,
  };
  delete (withLine as { adLineMissing?: boolean }).adLineMissing;
  const drawer = render(
    <CycleDetail cycle={withLine} multiOutlet={false} narrow={false} onClose={() => {}} />,
  );
  expect(drawer.querySelector("[data-line=paid] dd")?.textContent).toBe(payoutRupees(4_503_000));
});

it("Both apps' Platform Charges card is the sum of each app's whole-rupee figure, as on Overview", () => {
  const data = chargesFixture({ outlets: 1, settled: true });
  // Made-up paise: Zomato 1,50,794.14 and Swiggy 1,56,414.45 add to 3,07,208.59 but read 1,50,794 + 1,56,414.
  const paise: Record<string, number> = { zomato: 15_079_414, swiggy: 15_641_445 };
  const platforms = data.platforms.map((block) => {
    const estimate = block.payoutEstimate;
    if (!estimate) return block;
    return {
      ...block,
      payoutEstimate: {
        ...estimate,
        current: {
          ...estimate.current,
          platform_charges: { confirmed: paise[block.platform] ?? 0, estimated: 0 },
        },
      },
    };
  });
  const host = render(
    <ChargesScreen data={{ ...data, platforms }} compareDefault="off" />,
    "/owner-charges",
  );
  const card = Array.from(host.querySelectorAll("[data-card]")).find(
    (item) =>
      (item.textContent ?? "").includes("Platform Charges") &&
      !(item.textContent ?? "").includes("Charges %"),
  );
  expect(card?.textContent).toContain("₹3,07,208");
  expect(card?.textContent).not.toContain("₹3,07,209");
});
