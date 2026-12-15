import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

type Box = { x: number; y: number; w: number; h: number };

/** Boxes of every card, every note, both card grids, Platform Split and Trends. */
async function layout(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const cards: Record<string, Box> = {};
    for (const el of document.querySelectorAll(".tl-grid [data-card]")) {
      const key = el.getAttribute("data-card");
      const b = box(el);
      if (key && b) cards[key] = b;
    }
    const notes = [...document.querySelectorAll(".tl-grid [data-note]")].map((el) => ({
      keys: (el.getAttribute("data-note") ?? "").split(","),
      box: box(el) as Box,
    }));
    return {
      cards,
      notes,
      rows: [...document.querySelectorAll(".tl-grid")].map((el) => box(el) as Box),
      split: box(document.querySelector("[data-testid=platform-split]")),
      trends: box(document.querySelector("[data-testid=trends]")),
      wide: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  });
}

function close(actual: number, expected: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.5);
}

const PER_ORDER = ["max", "min", "median", "packaging", "packaging_pct"];

test.describe("owner topline", () => {
  for (const width of [1280, 390]) {
    test(`one note in the first hidden slot, row 2 dropped, at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto("/owner-topline?outlets=3&settled=full");
      await expect(page.locator("[data-card=median]")).toHaveAttribute("data-state", "shown");
      const shown = await layout(page);
      expect(shown.notes).toHaveLength(0);
      expect(shown.rows).toHaveLength(2);

      await page.goto("/owner-topline?outlets=3");
      await expect(page.locator("[data-note]")).toHaveCount(1);
      const hidden = await layout(page);
      expect(hidden.wide).toBe(false);
      await expect(page.getByTestId("topline-row-2")).toHaveCount(0);
      expect(hidden.rows).toHaveLength(1);
      expect(Object.keys(hidden.cards).sort()).toEqual(["aov", "gov", "orders"]);
      const note = hidden.notes[0];
      expect(note?.keys).toEqual(PER_ORDER);
      await expect(page.locator("[data-note]")).toContainText(
        "Max, Min, Median, Total Packaging and Packaging %",
      );
      await expect(page.locator("[data-note] .tl-note-link")).toHaveText("View settled period ›");
      // Same size as a card slot in row 1 (the slot Max fills when shown).
      const slot = shown.cards.max as Box;
      close(note?.box.w ?? 0, slot.w);
      close(note?.box.h ?? 0, slot.h);
      close(note?.box.x ?? 0, slot.x);
      close(note?.box.y ?? 0, slot.y);
      // The note's text fits inside it.
      const fits = await page
        .locator("[data-note] .tl-note-body")
        .evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
      expect(fits).toBe(true);
    });
  }

  test("callout names payout file cutoffs and the legend names its day", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-topline?outlets=3");
    const callout = page.getByTestId("data-callout");
    await page.getByTestId("callout-more").click();
    await expect(callout).toContainText("Payout files: Zomato to 29 Nov · Swiggy to 21 Nov");
    await expect(callout).not.toContainText("latest paid week");
    // Legend figures are one bucket's values: the newest day unless the chart is scrubbed.
    await expect(page.getByTestId("legend-day")).toHaveText(/1 Dec/);
    const seven = await page.getByTestId("scrub-value").first().textContent();
    await page.getByTestId("filters-btn").click();
    await page.getByRole("dialog").getByRole("button", { name: "Last 30 days" }).click();
    await expect(page.getByTestId("legend-day")).toHaveText(/1 Dec/);
    expect(await page.getByTestId("scrub-value").first().textContent()).toBe(seven);
    await page.getByTestId("chart-box").focus();
    await page.keyboard.press("Home");
    await expect(page.getByTestId("legend-day")).not.toHaveText(/1 Dec/);
    await page.keyboard.press("End");
    await expect(page.getByTestId("legend-day")).toHaveText(/1 Dec/);
    await page.getByTestId("filters-btn").click();
    await page.getByRole("dialog").getByRole("button", { name: "Zomato", exact: true }).click();
    await expect(callout).toContainText("Payout files: Zomato to 29 Nov");
    await expect(callout).not.toContainText("Swiggy to");
  });

  test("View settled period, platform filter, packaging not in yet and compare off", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-topline?outlets=3");
    await expect(page.locator("[data-card=gov] .t")).toContainText("Gross Order Value");
    await expect(page.locator("[data-card=gov] .tl-est")).toHaveText("≈ estimate");
    await page.locator("[data-note]").getByRole("button", { name: "View settled period" }).click();
    await expect(page.locator(".chipsrow")).toContainText("15 – 21 Nov");
    await expect(page.locator("[data-note]")).toHaveCount(0);
    await expect(page.locator("[data-card=median]")).toHaveAttribute("data-state", "shown");
    await expect(page.getByTestId("mealtime")).toContainText("15 – 21 Nov");

    await page.getByTestId("filters-btn").click();
    await page.getByRole("dialog").getByRole("button", { name: "Last 30 days" }).click();
    await expect(page.locator("[data-note]")).toHaveCount(1);
    await page.getByTestId("filters-btn").click();
    await page.getByRole("dialog").getByRole("button", { name: "Zomato", exact: true }).click();
    await expect(page.getByTestId("bill-size")).toHaveCount(0);
    await page.getByRole("dialog").getByRole("checkbox").uncheck();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-card=gov] .ch")).not.toContainText("vs prev");

    await page.goto("/owner-topline?settled=full&packaging=off");
    await expect(page.locator("[data-card=packaging]")).toHaveAttribute("data-state", "not-in");
    await expect(page.locator("[data-card=packaging_pct] .v")).toHaveText("Not in yet");
    await expect(page.locator("[data-card=median]")).toHaveAttribute("data-state", "shown");
    await page.getByRole("button", { name: "Monthly" }).click();
    await expect(page.getByTestId("trend-subtitle")).toContainText("Monthly");
  });
});
