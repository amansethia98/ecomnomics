// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useSearchParams } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const tag = (msg: string | TemplateStringsArray, ...values: unknown[]) =>
  typeof msg === "string"
    ? msg
    : msg.reduce((text, part, index) => text + (index ? String(values[index - 1]) : "") + part, "");
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: tag }) }));
vi.mock("@lingui/react", () => ({ useLingui: () => ({ t: tag }) }));

import { payoutRupees } from "../blocks/payout-estimate";
import { gstinError } from "../settings";
import type { AccountingFixtureOptions } from "./accounting-fixture";
import { accountingFixture } from "./accounting-fixture";
import { AccountingFailedView, AccountingLoadingView, LiveAccounting } from "./accounting-live";
import {
  ACCOUNTING_SECTIONS,
  accountingCsv,
  accountingFace,
  plainWords,
  shortDay,
} from "./accounting-model";
import type { AccountingInitial } from "./accounting-screen";
import { AccountingFixtureScreen } from "./accounting-screen";
import { BankPayments } from "./bank-payments";

// Made-up figures only: "Outlet N", sample GSTIN shapes.

/** The preview page's wiring: the address bar sets the start query, and keys the page. */
function RoutedLive() {
  const [params] = useSearchParams();
  const from = params.get("from");
  const to = params.get("to");
  const preset = params.get("preset");
  return (
    <>
      <output data-testid="search">{params.toString()}</output>
      <LiveAccounting
        key={params.toString()}
        restaurantId="r1"
        fallback={<p>off</p>}
        initial={
          preset === "custom" && from && to
            ? { preset: "custom", custom: { from, toInclusive: to } }
            : preset === "last_month"
              ? { preset: "last_month" }
              : undefined
        }
      />
    </>
  );
}

let root: Root | null = null;
function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<MemoryRouter>{node}</MemoryRouter>);
  });
  return host;
}
function screen(fixture: AccountingFixtureOptions, initial?: AccountingInitial) {
  return render(<AccountingFixtureScreen fixture={fixture} initial={initial} />);
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});
const text = (el: Element | null | undefined) =>
  (el?.textContent ?? "").replace(/\s+/g, " ").trim();
function cell(host: HTMLElement, row: string, col: string): string {
  return text(host.querySelector(`[data-row="${row}"] [data-col="${col}"] .m`));
}
const button = (host: HTMLElement, label: string) =>
  Array.from(host.querySelectorAll("button")).find((item) => text(item) === label);
const click = (el: Element | undefined) => {
  if (!el) throw new Error("no button");
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

describe("Accounting Summary screen", () => {
  it("shows last month by default: Zomato exact, Swiggy ≈ or Not in yet, Both blocked by Swiggy", () => {
    const host = screen({});
    expect(text(host.querySelector("h1"))).toBe("Accounting Summary");
    expect(cell(host, "gst_left", "zomato")).toMatch(/^₹[\d,]+$/);
    expect(cell(host, "gst_collected", "swiggy")).toMatch(/^≈ ₹[\d,]+$/);
    expect(cell(host, "gst_paid_95", "swiggy")).toBe("Not in yet");
    expect(text(host.querySelector('[data-row="gst_paid_95"] [data-col="swiggy"] .s'))).toMatch(
      /^₹[\d,]+ to \d+ Nov$/,
    );
    expect(cell(host, "gst_paid_95", "both")).toBe("Not in yet");
    expect(text(host.querySelector('[data-row="gst_paid_95"] [data-col="both"] .s'))).toMatch(
      /^₹[\d,]+ so far · Swiggy not in yet$/,
    );
    expect(text(host.querySelector('[data-testid="acct-meta"]'))).toContain("GSTIN not added");
    expect(text(host.querySelector('[data-testid="acct-check"]'))).toMatch(
      /Zomato: GST customers paid ₹[\d,]+ = paid by Zomato ₹[\d,]+ \+ left with you ₹[\d,]+\./,
    );
  });

  it("every figure on screen is a whole rupee shown by the model, never re-rounded", () => {
    const host = screen({ settled: true });
    const data = accountingFixture({ settled: true });
    for (const column of data.accounting.columns) {
      for (const section of ACCOUNTING_SECTIONS) {
        for (const row of section.rows) {
          const face = accountingFace({
            cell: column.rows[row.key],
            row,
            column,
            columns: data.accounting.columns,
          });
          const shown = cell(host, row.key, column.key);
          expect(shown).toBe(`${face.approx ? "≈ " : ""}${face.main}`);
        }
      }
    }
  });

  it("Both = the sum of the shown app figures", () => {
    const data = accountingFixture({ settled: true });
    const [zomato, swiggy, both] = data.accounting.columns;
    for (const key of ["gst_collected", "gst_left", "gst_charged", "tax_held", "money_to_bank"]) {
      expect(both?.rows[key]?.paise).toBe(
        (zomato?.rows[key]?.paise ?? 0) + (swiggy?.rows[key]?.paise ?? 0),
      );
    }
  });

  it("names a payment that doesn't match its orders in amber, and one without an amount", () => {
    const host = screen({ gap: true, noAmount: true });
    const gap = host.querySelector('[data-testid="acct-bank"] tr[data-check="gap"] .amber');
    expect(text(gap)).toBe("+₹10,355 not explained");
    const none = host.querySelector('[data-testid="acct-bank"] tr[data-check="no-amount"]');
    expect(text(none)).toContain("worked out from the orders");
    expect(text(none)).toContain("Paid amount not in file");
  });

  it("blank Zomato GST cells read Not available, with a callout line", () => {
    const blank = screen({ gstUnknown: true });
    expect(cell(blank, "gst_left", "zomato")).toBe("Not available");
    expect(text(blank)).toContain("blank GST cell in the payout file");
  });

  it("a payout file that starts inside the month reads Not complete with the covered days", () => {
    const host = screen({ lateStart: true });
    expect(cell(host, "gst_collected", "zomato")).toBe("Not complete");
    expect(text(host.querySelector('[data-row="gst_collected"] [data-col="zomato"] .s'))).toMatch(
      /^₹[\d,]+ for 12–30 Nov$/,
    );
  });

  it("By outlet: one column per outlet with its GSTIN, and All outlets", () => {
    const host = screen({ outlets: 2, gstin: "outlet" }, { view: "outlet" });
    const heads = Array.from(host.querySelectorAll(".st-hd [data-col]")).map((item) => text(item));
    expect(heads[0]).toContain("Outlet 1");
    expect(heads[0]).toContain("GSTIN 22AAAAA0000A1Z5");
    expect(heads.at(-1)).toBe("All outlets");
    click(button(host, "By app"));
    expect(host.querySelector('[data-col="both"]')).not.toBeNull();
  });

  it("one app only: one value column, no Both", () => {
    const host = screen({ platforms: ["zomato"] });
    expect(host.querySelector('[data-col="both"]')).toBeNull();
    expect(host.querySelector('[data-col="zomato"]')).not.toBeNull();
  });

  it("the Swiggy filter shows Swiggy only", () => {
    const host = screen({}, { platform: "swiggy" });
    expect(host.querySelector('[data-col="zomato"]')).toBeNull();
  });

  it("the paid-days link sets those days", () => {
    const host = screen({});
    click(button(host, "See those days exactly ›"));
    expect(cell(host, "gst_paid_95", "swiggy")).toMatch(/^₹[\d,]+$/);
  });

  it("loading and error never show sample figures", () => {
    const loading = render(<AccountingLoadingView />);
    expect(loading.textContent).not.toMatch(/₹/);
    act(() => root?.unmount());
    const failed = render(<AccountingFailedView onRetry={() => undefined} busy={false} />);
    expect(text(failed)).toContain("Couldn't load. Try again.");
  });
});

describe("CSV = the screen", () => {
  it("has every statement row and every column's figure as on screen, then the payments", () => {
    const data = accountingFixture({ gap: true });
    const columns = data.accounting.columns;
    const csv = accountingCsv({
      data,
      columns,
      restaurant: "Sample Kitchen",
      rangeLabel: "1 – 30 Nov 2026",
    });
    const lines = csv.trim().split("\r\n");
    for (const section of ACCOUNTING_SECTIONS) {
      for (const row of section.rows) {
        const line = lines.find((item) => item.startsWith(`${row.label},`));
        expect(line, row.label).toBeDefined();
        const zomato = columns[0];
        const face = accountingFace({ cell: zomato?.rows[row.key], row, column: zomato!, columns });
        const value = face.main.startsWith("₹") ? face.main.replace(/[₹,]/g, "") : face.main;
        expect(line?.split(",")[1]).toBe(value);
      }
    }
    expect(csv).toContain("not explained");
    expect(lines.filter((line) => /^2026-\d\d-\d\d,/.test(line))).toHaveLength(
      data.accounting.payments.length,
    );
  });
});

describe("Settings › Profile GSTIN box", () => {
  it("accepts blank or the 15-character shape, ignoring spaces and case", () => {
    expect(gstinError("")).toBeNull();
    expect(gstinError("22aaaaa0000a1z5")).toBeNull();
    expect(gstinError("22 AAAAA 0000 A1Z5")).toBeNull();
    expect(gstinError("22AAAAA0000A1Z")).toMatch(/15 letters and numbers/);
  });
});

describe("Both apps with an app not in yet", () => {
  const bankRow = ACCOUNTING_SECTIONS.flatMap((section) => section.rows).find(
    (row) => row.key === "money_to_bank",
  ) as NonNullable<(typeof ACCOUNTING_SECTIONS)[number]["rows"][number]>;

  it("reads Not in yet, the other app's figure so far, then which app is not in yet", () => {
    const host = screen({});
    expect(cell(host, "money_to_bank", "both")).toBe("Not in yet");
    const sub = text(host.querySelector('[data-row="money_to_bank"] [data-col="both"] .s'));
    expect(sub).toMatch(/^₹[\d,]+ so far · Swiggy not in yet$/);
    const data = accountingFixture({});
    const zomato = data.accounting.columns.find((column) => column.app === "zomato");
    const shown = zomato?.rows.money_to_bank?.paise ?? 0;
    expect(sub.startsWith(payoutRupees(shown))).toBe(true);
  });

  it("shows only which app is not in yet when no app is in yet", () => {
    const data = accountingFixture({});
    const both = data.accounting.columns.find((column) => column.app == null);
    const cellFor = {
      ...(both?.rows.money_to_bank as NonNullable<typeof both>["rows"][string]),
      blockedBy: ["zomato", "swiggy"] as ("zomato" | "swiggy")[],
    };
    const face = accountingFace({
      cell: cellFor,
      row: bankRow,
      column: both as NonNullable<typeof both>,
      columns: data.accounting.columns,
    });
    expect(face.main).toBe("Not in yet");
    expect(face.sub).toBe("Zomato and Swiggy not in yet");
  });
});

describe("fix round", () => {
  const feesRow = ACCOUNTING_SECTIONS.flatMap((section) => section.rows).find(
    (row) => row.key === "gst_fees",
  );

  it("words the Both column's exact-to note from the earliest app's last paid day, on screen and in the CSV", () => {
    const data = accountingFixture({ outlets: 1 });
    const apps = data.accounting.columns.filter((column) => column.app != null);
    const stops = apps.map((column) => column.confirmedTo as string).sort();
    expect(stops[0]).not.toBe(stops[1]);
    const both = data.accounting.columns.find((column) => column.app == null);
    const face = accountingFace({
      cell: both?.rows.gst_fees,
      row: feesRow as NonNullable<typeof feesRow>,
      column: both as NonNullable<typeof both>,
      columns: data.accounting.columns,
    });
    expect(face.sub).toContain(`exact to ${shortDay(stops[0] as string)}`);
    expect(face.sub).not.toContain(`exact to ${shortDay(stops[1] as string)}`);
    const csv = accountingCsv({
      data,
      columns: data.accounting.columns,
      restaurant: "Sample Kitchen",
      rangeLabel: "Last month",
    });
    expect(csv).toContain(`exact to ${shortDay(stops[0] as string)}`);
    expect(csv).not.toContain(`exact to ${shortDay(stops[1] as string)}`);
  });

  it("keeps the second plain-words sentence when Both is not final: each app's fees GST and tax held back", () => {
    const data = accountingFixture({ outlets: 1 });
    const total = data.accounting.columns.find((column) => column.app == null);
    expect(total?.rows.gst_charged?.state).toBe("not-in-yet");
    const words = plainWords(data.accounting, "Nov") ?? "";
    expect(words).toMatch(
      /Zomato also charged you ≈? ?₹[\d,]+ of GST on its fees and ads, and held back ₹?≈? ?[\d,]+ of tax that you can claim\./,
    );
    expect(words).not.toContain("Swiggy also charged");
  });

  it("says which app's payouts stop when it has no payment in the list", () => {
    const data = accountingFixture({ outlets: 1 });
    const swiggyStop = data.accounting.payoutStops.find((stop) => stop.app === "swiggy");
    const block = {
      ...data.accounting,
      payments: data.accounting.payments.filter((payment) => payment.app !== "swiggy"),
    };
    const host = render(<BankPayments block={block} rangeName="Nov" multiOutlet={false} />);
    expect(host.querySelector('[data-testid="acct-bank-stops"]')?.textContent).toBe(
      `Swiggy payouts stop at ${shortDay(swiggyStop?.ordersTo as string)}, so its newer payments aren't in this list yet.`,
    );
  });

  it("puts the same payout-stop note in the CSV, and leaves it out when every app has a payment", () => {
    const data = accountingFixture({ outlets: 1 });
    const swiggyStop = data.accounting.payoutStops.find((stop) => stop.app === "swiggy");
    const note = `Swiggy payouts stop at ${shortDay(swiggyStop?.ordersTo as string)}, so its newer payments aren't in this list yet.`;
    const csvOf = (block: typeof data.accounting) =>
      accountingCsv({
        data: { ...data, accounting: block },
        columns: block.columns,
        restaurant: "Sample Kitchen",
        rangeLabel: "Dec",
      });
    const without = {
      ...data.accounting,
      payments: data.accounting.payments.filter((payment) => payment.app !== "swiggy"),
    };
    expect(csvOf(without)).toContain(note);
    expect(csvOf(data.accounting)).not.toContain("payouts stop at");
  });

  it("shows no stop note when every app has a payment in the list", () => {
    const data = accountingFixture({ outlets: 1 });
    const host = render(
      <BankPayments block={data.accounting} rangeName="Nov" multiOutlet={false} />,
    );
    expect(host.querySelector('[data-testid="acct-bank-stops"]')).toBeNull();
  });

  it("answers a backwards range with a plain message, without calling the API", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const host = render(
      <LiveAccounting
        restaurantId="r1"
        fallback={<p>off</p>}
        initial={{ preset: "custom", custom: { from: "2026-12-12", toInclusive: "2026-12-01" } }}
      />,
    );
    expect(host.querySelector('[data-testid="acct-bad-range"]')?.textContent).toContain(
      "The end date is before the start date",
    );
    expect(host.querySelector('[data-testid="acct-failed"]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("Show last month clears the backwards dates from the address and shows last month", async () => {
    const answer = accountingFixture({ outlets: 1 });
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return new Response(JSON.stringify(answer), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => {
      root?.render(
        <MemoryRouter
          initialEntries={["/owner-accounting?preset=custom&from=2026-11-10&to=2026-11-05"]}
        >
          <RoutedLive />
        </MemoryRouter>,
      );
    });
    expect(host.querySelector('[data-testid="acct-bad-range"]')).not.toBeNull();
    const button = [...host.querySelectorAll("button")].find(
      (item) => item.textContent === "Show last month",
    );
    await act(async () => {
      button?.click();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    const search = host.querySelector('[data-testid="search"]')?.textContent ?? "";
    expect(search).toContain("preset=last_month");
    expect(search).not.toContain("from=");
    expect(search).not.toContain("to=");
    expect(host.querySelector('[data-testid="acct-bad-range"]')).toBeNull();
    expect(host.querySelector('[data-testid="acct-statement"]')).not.toBeNull();
    expect(urls.some((url) => url.includes("preset=last_month"))).toBe(true);
    vi.unstubAllGlobals();
  });
});
