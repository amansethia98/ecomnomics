// @vitest-environment jsdom
import type { OwnerCostChange, OwnerCostsData } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

const tag = (msg: string | TemplateStringsArray, ...values: unknown[]) =>
  typeof msg === "string"
    ? msg
    : msg.reduce((text, part, index) => text + (index ? String(values[index - 1]) : "") + part, "");
vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: tag }) }));
vi.mock("@lingui/react", () => ({ useLingui: () => ({ t: tag }) }));

import { applyFixtureSave, costsFixture } from "./costs-fixture";
import { buildRowView } from "./costs-model";
import type { CostsSaveResult } from "./costs-screen";
import { CostsScreen } from "./costs-screen";

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<MemoryRouter>{node}</MemoryRouter>);
  });
  return host;
}

type Save = (changes: OwnerCostChange[]) => Promise<CostsSaveResult>;
const neverSaves: Save = async () => ({ ok: false, kind: "error" });

/** Keeps what a save returns, as the live page does. */
function Stateful({ initial, onSave }: { initial: OwnerCostsData; onSave: Save }) {
  const [data, setData] = useState(initial);
  return (
    <CostsScreen
      data={data}
      links={{ pnl: "/owner-pnl" }}
      onSave={async (changes) => {
        const result = await onSave(changes);
        if (result.ok) setData(result.data);
        return result;
      }}
    />
  );
}

function screen(data: OwnerCostsData, onSave: Save = neverSaves) {
  return render(<Stateful initial={data} onSave={onSave} />);
}

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ");
const row = (host: Element, key: string) => host.querySelector(`[data-row="${key}"]`);

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function click(el: Element | null | undefined) {
  act(() => {
    (el as HTMLElement).click();
  });
}

const buttonNamed = (host: Element, name: string) =>
  Array.from(host.querySelectorAll("button")).find((el) => text(el).trim() === name);

it("starts with all seven costs Not added and nothing to save", () => {
  const host = screen(costsFixture());
  const keys = [
    "food_packing",
    "salaries",
    "rent",
    "utilities",
    "other_bills",
    "dine_in_sales",
    "interest_tax",
  ];
  for (const key of keys) expect(text(row(host, key))).toContain("Not added");
  expect(host.querySelector('[data-testid="costs-save"]')?.getAttribute("aria-disabled")).toBe(
    "true",
  );
  expect(host.querySelector('[data-testid="costs-savebar"]')).toBeNull();
});

it("saves a typed number in paise for the chosen month, then links to the P&L", async () => {
  const onSave = vi.fn(
    async (changes: OwnerCostChange[]): Promise<CostsSaveResult> => ({
      ok: true,
      data: applyFixtureSave(costsFixture(), changes),
    }),
  );
  const host = screen(costsFixture(), onSave);
  type(row(host, "rent")?.querySelector("input") as HTMLInputElement, "60,000");
  expect(text(row(host, "rent"))).toContain("Will add");
  expect(host.querySelector('[data-testid="costs-savebar"]')).not.toBeNull();
  await act(async () => {
    (host.querySelector('[data-testid="costs-save"]') as HTMLElement).click();
  });
  expect(onSave).toHaveBeenCalledTimes(1);
  const [change] = onSave.mock.calls[0]?.[0] ?? [];
  expect(change).toMatchObject({
    outletId: null,
    key: "rent_month",
    unit: "paise",
    value: 6_000_000,
  });
  expect(change?.effectiveFrom).toMatch(/^\d{4}-\d{2}-01$/);
  expect(text(row(host, "rent"))).toContain("₹60,000");
  const link = Array.from(host.querySelectorAll("a")).find(
    (el) => el.getAttribute("href") === "/owner-pnl",
  );
  expect(link).toBeDefined();
});

it("keeps blank apart from ₹0, and says what is wrong with text that isn't a number", () => {
  const host = screen(costsFixture());
  const dine = row(host, "dine_in_sales")?.querySelector("input") as HTMLInputElement;
  type(dine, "0");
  expect(text(row(host, "dine_in_sales"))).toContain("Will add");
  type(dine, "");
  expect(text(row(host, "dine_in_sales"))).toContain("Not added");
  type(dine, "2000000000");
  expect(row(host, "dine_in_sales")?.querySelector('[role="alert"]')).not.toBeNull();
  const filled = costsFixture({ state: "filled" });
  act(() => root?.unmount());
  const saved = screen(filled);
  expect(text(row(saved, "dine_in_sales"))).toContain("₹0");
  expect(row(saved, "dine_in_sales")?.getAttribute("data-state")).not.toBe("not-added");
});

it("keeps a minus or words as typed, says why, and won't save them", async () => {
  const onSave = vi.fn(async (): Promise<CostsSaveResult> => ({ ok: false, kind: "error" }));
  const host = screen(costsFixture(), onSave);
  const input = row(host, "rent")?.querySelector("input") as HTMLInputElement;
  type(input, "-5");
  expect(input.value).toBe("-5");
  expect(text(row(host, "rent")?.querySelector('[role="alert"]'))).toBe("Use 0 or more.");
  await act(async () => {
    (host.querySelector('[data-testid="costs-save"]') as HTMLElement).click();
  });
  expect(onSave).not.toHaveBeenCalled();
  type(input, "1.5 lakh");
  expect(input.value).toBe("1.5 lakh");
  expect(text(row(host, "rent")?.querySelector('[role="alert"]'))).toBe(
    "Type the number in full, like 150000.",
  );
  await act(async () => {
    (host.querySelector('[data-testid="costs-save"]') as HTMLElement).click();
  });
  expect(onSave).not.toHaveBeenCalled();
  type(input, "150000");
  expect(row(host, "rent")?.querySelector('[role="alert"]')).toBeNull();
  expect(text(row(host, "rent"))).toContain("Will add");
});

it("asks before saving food above 60% of sales", async () => {
  const onSave = vi.fn(async (): Promise<CostsSaveResult> => ({ ok: false, kind: "error" }));
  const host = screen(costsFixture(), onSave);
  const food = row(host, "food_packing");
  const pct = Array.from(food?.querySelectorAll(".seg button") ?? []).find((el) =>
    text(el).includes("%"),
  );
  click(pct);
  type(food?.querySelector("input") as HTMLInputElement, "70");
  expect(food?.querySelector(".cost-q")).not.toBeNull();
  await act(async () => {
    (host.querySelector('[data-testid="costs-save"]') as HTMLElement).click();
  });
  expect(onSave).not.toHaveBeenCalled();
  click(buttonNamed(food as Element, "Yes, it's right"));
  expect(food?.querySelector(".cost-q")).toBeNull();
});

it("shows Starts <month> for a cost that begins later, and doesn't count it yet", () => {
  const host = screen(costsFixture({ state: "future" }));
  const interest = row(host, "interest_tax");
  expect(text(interest)).toContain("Starts Jan 2027");
  expect(interest?.getAttribute("data-state")).toBe("starts");
  expect(text(host.querySelector('[data-testid="costs-progress"]'))).toContain("6");
});

it("previews a monthly amount per day in whole rupees", () => {
  const host = screen(costsFixture({ state: "filled" }));
  click(buttonNamed(row(host, "rent") as Element, "Change"));
  const editor = host.querySelector('[data-testid="cost-editor"]');
  type(editor?.querySelector("input") as HTMLInputElement, "60000");
  expect(text(editor)).toContain("₹1,935");
  expect(text(editor)).not.toContain("1,935.48");
});

it("lets staff view the costs but not change them", () => {
  const host = screen(costsFixture({ state: "filled", canEdit: false }));
  expect(host.querySelector('[data-testid="costs-save"]')).toBeNull();
  expect(buttonNamed(host, "Change")).toBeUndefined();
  for (const input of Array.from(host.querySelectorAll<HTMLInputElement>("input.fv"))) {
    expect(input.disabled).toBe(true);
  }
  expect(text(host)).toMatch(/only the owner/i);
  // The empty boxes are grey, not white boxes to type in.
  const boxes = Array.from(host.querySelectorAll(".fld"));
  expect(boxes.length).toBeGreaterThan(0);
  for (const box of boxes) expect(box.classList.contains("off")).toBe(true);
  // An owner's boxes are not.
  act(() => root?.unmount());
  const owner = screen(costsFixture());
  for (const box of Array.from(owner.querySelectorAll(".fld"))) {
    expect(box.classList.contains("off")).toBe(false);
  }
});

it("says Earlier months keep their own numbers when there are several older numbers", () => {
  const host = screen(costsFixture({ state: "filled" }));
  click(buttonNamed(row(host, "rent") as Element, "Change"));
  const rent = host.querySelector('[data-testid="cost-editor"]');
  type(rent?.querySelector("input") as HTMLInputElement, "60000");
  expect(text(rent?.querySelector(".ed-pre"))).toContain("Earlier months keep their own numbers.");
  expect(text(rent?.querySelector(".ed-pre"))).not.toMatch(/and earlier stay/);
  act(() => root?.unmount());
  // One older number: it is named.
  const one = screen(costsFixture({ state: "filled" }));
  click(buttonNamed(row(one, "salaries") as Element, "Change"));
  const salaries = one.querySelector('[data-testid="cost-editor"]');
  type(salaries?.querySelector("input") as HTMLInputElement, "120000");
  expect(text(salaries?.querySelector(".ed-pre"))).toContain(
    "Nov 2026 and earlier stay ₹1,10,000.",
  );
});

it("uses an outlet's own number over All outlets for that outlet", () => {
  const data = costsFixture({ state: "outlets" });
  const own = buildRowView(data, "outlet-2", "rent");
  expect(own.current?.value).toBe(3_000_000);
  const other = buildRowView(data, "outlet-1", "rent");
  expect(other.current).toBeNull();
  expect(other.inherited?.value).toBe(5_500_000);
  const all = buildRowView(data, null, "rent");
  expect(all.overrides).toBe(1);
});
