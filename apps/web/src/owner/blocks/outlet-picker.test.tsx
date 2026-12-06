// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, useState } from "react";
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

import type { FilterOutlet } from "./filter-bar";
import {
  groupOutletsByArea,
  OutletPicker,
  outletPickerLabel,
  toggleOutletSelection,
} from "./outlet-picker";

const one: FilterOutlet[] = [
  { id: "outlet-salt-lake", name: "Salt Lake", platforms: ["zomato", "swiggy"] },
];

const three: FilterOutlet[] = [
  { id: "outlet-salt-lake", name: "Salt Lake", platforms: ["zomato", "swiggy"] },
  { id: "outlet-park-street", name: "Park Street", platforms: ["zomato"] },
  { id: "outlet-howrah", name: "Howrah", platforms: ["swiggy"] },
];

const twentyFive: FilterOutlet[] = Array.from({ length: 25 }, (_, index) => ({
  id: `outlet-${index + 1}`,
  name: index === 0 ? "Salt Lake" : `Outlet ${index + 1}`,
  area: ["Salt Lake City", "Central", "Howrah", "South", "North"][index % 5],
  platforms:
    index % 5 === 0
      ? (["zomato"] as const)
      : index % 5 === 1
        ? (["swiggy"] as const)
        : (["zomato", "swiggy"] as const),
}));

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
});

it("labels the closed button with All outlets, one name, or one name plus more", () => {
  expect(outletPickerLabel(one, null)).toBe("All outlets (1)");
  expect(outletPickerLabel(one, ["outlet-salt-lake"])).toBe("All outlets (1)");
  expect(outletPickerLabel(three, null)).toBe("All outlets (3)");
  expect(outletPickerLabel(three, ["outlet-salt-lake"])).toBe("Salt Lake");
  expect(outletPickerLabel(three, ["outlet-salt-lake", "outlet-howrah"])).toBe(
    "Salt Lake + 1 more",
  );
  expect(outletPickerLabel(twentyFive, null)).toBe("All outlets (25)");
  expect(
    outletPickerLabel(
      twentyFive,
      twentyFive.slice(0, 5).map((item) => item.id),
    ),
  ).toBe("Salt Lake + 4 more");
  expect(outletPickerLabel(twentyFive, [])).toBe("Select outlets");
  expect(outletPickerLabel(three, ["outlet-salt-lake", "outlet-howrah"])).not.toContain("Howrah");
});

it("groups by area when that field exists and stays flat otherwise", () => {
  const flat = groupOutletsByArea(three);
  expect(flat).toHaveLength(1);
  expect(flat[0]?.area).toBeNull();
  expect(flat[0]?.outlets).toHaveLength(3);
  const grouped = groupOutletsByArea(twentyFive);
  expect(grouped.every((group) => group.area)).toBe(true);
  expect(grouped).toHaveLength(5);
  expect(grouped.reduce((sum, group) => sum + group.outlets.length, 0)).toBe(25);
});

it("toggles between all, a subset, and none", () => {
  expect(toggleOutletSelection(three, null, "outlet-park-street")).toEqual([
    "outlet-salt-lake",
    "outlet-howrah",
  ]);
  expect(toggleOutletSelection(three, ["outlet-salt-lake"], "outlet-salt-lake")).toEqual([]);
  expect(toggleOutletSelection(three, [], "outlet-howrah")).toEqual(["outlet-howrah"]);
  expect(
    toggleOutletSelection(three, ["outlet-salt-lake", "outlet-park-street"], "outlet-howrah"),
  ).toBeNull();
});

it("shows the picker for 1, 3 and 25 outlets, with search, select all, clear, and marks", () => {
  const onChange = vi.fn();
  const host = render(
    <OutletPicker
      outlets={one}
      selectedIds={null}
      onChange={onChange}
      open
      onOpenChange={vi.fn()}
    />,
  );
  expect(host.querySelector("[data-testid=outlet-picker-btn]")?.textContent).toContain(
    "All outlets (1)",
  );
  expect(host.querySelector("[data-outlet-row=outlet-salt-lake] input")).toHaveProperty(
    "checked",
    true,
  );
  expect(host.querySelector("[data-outlet-row=outlet-salt-lake]")?.textContent).toContain(
    "Salt Lake",
  );
  expect(host.querySelector("[data-app=zomato]")?.textContent).toBe("Z");
  expect(host.querySelector("[data-app=swiggy]")?.textContent).toBe("S");
  expect(host.querySelector(".outlet-picker-area")).toBeNull();
  act(() => root?.unmount());
  document.body.replaceChildren();

  const threeHost = render(
    <OutletPicker outlets={three} selectedIds={null} onChange={onChange} open />,
  );
  expect(threeHost.querySelector("[data-testid=outlet-picker-btn]")?.textContent).toContain(
    "All outlets (3)",
  );
  expect(threeHost.querySelectorAll("[data-outlet-row]")).toHaveLength(3);
  const park = threeHost.querySelector("[data-outlet-row=outlet-park-street]");
  expect(park?.querySelector("[data-app=zomato]")).toBeTruthy();
  expect(park?.querySelector("[data-app=swiggy]")).toBeNull();
  act(() => root?.unmount());
  document.body.replaceChildren();

  function Many() {
    const [ids, setIds] = useState<string[] | null>(null);
    return (
      <OutletPicker
        outlets={twentyFive}
        selectedIds={ids}
        onChange={(next) => {
          onChange(next);
          setIds(next);
        }}
        open
      />
    );
  }
  const many = render(<Many />);
  expect(many.querySelector("[data-testid=outlet-picker-btn]")?.textContent).toContain(
    "All outlets (25)",
  );
  expect(many.querySelectorAll("[data-outlet-area]").length).toBeGreaterThan(1);
  expect(many.querySelector("[data-outlet-area='Salt Lake City']")).toBeTruthy();
  expect(many.querySelectorAll("[data-outlet-row]")).toHaveLength(25);
  const search = many.querySelector<HTMLInputElement>(".outlet-picker-search");
  act(() => {
    if (!search) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(search, "Central");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(many.querySelectorAll("[data-outlet-row]").length).toBeLessThan(25);
  expect(many.textContent).toContain("Central");
  const clear = [...many.querySelectorAll("button")].find((el) => el.textContent === "Clear");
  act(() => {
    clear?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(onChange).toHaveBeenCalledWith([]);
  const selectAll = [...many.querySelectorAll("button")].find(
    (el) => el.textContent === "Select all",
  );
  act(() => {
    selectAll?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(onChange).toHaveBeenCalledWith(null);
  expect(many.querySelector("[data-testid=outlet-picker-btn]")?.textContent).toContain(
    "All outlets (25)",
  );
});

it("closes on Escape and returns focus to the button", () => {
  const onOpenChange = vi.fn();
  const host = render(
    <OutletPicker
      outlets={three}
      selectedIds={null}
      onChange={vi.fn()}
      open
      onOpenChange={onOpenChange}
    />,
  );
  const button = host.querySelector<HTMLButtonElement>("[data-testid=outlet-picker-btn]");
  const search = host.querySelector<HTMLInputElement>(".outlet-picker-search");
  search?.focus();
  act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(onOpenChange).toHaveBeenCalledWith(false);
  // After close() the controlled `open` prop is still true in this render, but focus is restored.
  expect(document.activeElement).toBe(button);
});
