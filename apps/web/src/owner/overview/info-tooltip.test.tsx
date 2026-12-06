// @vitest-environment jsdom

import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InfoTooltip } from "./info-tooltip";
import { placeInfoTooltip } from "./info-tooltip-place";

let root: Root | null = null;
let host: HTMLDivElement;

function renderTooltip(label = "Total Orders", text = "Delivered orders only.") {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => {
    root?.render(<InfoTooltip label={label}>{text}</InfoTooltip>);
  });
  return host.querySelector("button") as HTMLButtonElement;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

const tip = () => document.querySelector('[role="tooltip"]');

describe("placeInfoTooltip", () => {
  const tipSize = { width: 200, height: 80 };
  const viewport = { width: 390, height: 700 };

  it("places below and end-aligns a top-right trigger, staying on screen", () => {
    const place = placeInfoTooltip(
      { top: 40, left: 350, right: 373, bottom: 63, width: 23, height: 23 },
      tipSize,
      viewport,
    );
    expect(place.side).toBe("below");
    expect(place.align).toBe("end");
    expect(place.left).toBeGreaterThanOrEqual(8);
    expect(place.left + tipSize.width).toBeLessThanOrEqual(viewport.width - 8);
    expect(place.top).toBe(71);
  });

  it("flips above when there is no room below", () => {
    const place = placeInfoTooltip(
      { top: 640, left: 20, right: 43, bottom: 663, width: 23, height: 23 },
      tipSize,
      viewport,
    );
    expect(place.side).toBe("above");
    expect(place.top + tipSize.height).toBeLessThanOrEqual(640);
    expect(place.top).toBeGreaterThanOrEqual(8);
  });

  it("clamps a wide tooltip inside a 390 viewport from either edge", () => {
    const wide = { width: 240, height: 120 };
    const left = placeInfoTooltip(
      { top: 20, left: 4, right: 27, bottom: 43, width: 23, height: 23 },
      wide,
      viewport,
    );
    const right = placeInfoTooltip(
      { top: 20, left: 366, right: 389, bottom: 43, width: 23, height: 23 },
      wide,
      viewport,
    );
    expect(left.left).toBe(8);
    expect(right.left + wide.width).toBeLessThanOrEqual(382);
    expect(right.left).toBeGreaterThanOrEqual(8);
  });
});

describe("InfoTooltip", () => {
  it("opens on click in a body portal with role=tooltip and aria-describedby", async () => {
    const trigger = renderTooltip();
    expect(trigger.getAttribute("aria-label")).toBe("About Total Orders");
    expect(tip()).toBeNull();
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const bubble = tip() as HTMLElement;
    expect(bubble).not.toBeNull();
    expect(bubble.textContent).toBe("Delivered orders only.");
    expect(bubble.getAttribute("role")).toBe("tooltip");
    expect(trigger.getAttribute("aria-describedby")).toBe(bubble.id);
    expect(bubble.parentElement).toBe(document.body);
    expect(host.contains(bubble)).toBe(false);
  });

  it("toggles closed on a second click and on an outside press", async () => {
    const trigger = renderTooltip();
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(tip()).not.toBeNull();
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(tip()).toBeNull();
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(tip()).not.toBeNull();
    await act(async () => {
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    expect(tip()).toBeNull();
  });

  it("opens on keyboard focus and closes with Escape, returning focus", async () => {
    const trigger = renderTooltip();
    await act(async () => {
      trigger.focus();
    });
    expect(tip()?.textContent).toBe("Delivered orders only.");
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(tip()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
