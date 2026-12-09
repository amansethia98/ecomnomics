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
    test(`a note fills hidden per-order slots without moving anything at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      // Same range (Last 7 Days) and outlets; only the settled payout files differ.
      await page.goto("/owner-topline?outlets=3&settled=full");
      await expect(page.locator("[data-card=median]")).toHaveAttribute("data-state", "shown");
      const shown = await layout(page);
      expect(shown.notes).toHaveLength(0);
      expect(shown.wide).toBe(false);

      await page.goto("/owner-topline?outlets=3");
      await expect(page.locator("[data-note]").first()).toBeVisible();
      const hidden = await layout(page);
      expect(hidden.wide).toBe(false);
      expect(Object.keys(hidden.cards).sort()).toEqual(["aov", "gov", "orders"]);
      for (const [key, b] of Object.entries(hidden.cards)) expect(b).toEqual(shown.cards[key]);
      // One note per run of hidden cards inside a visual row: 4 columns, or 2 on a phone.
      expect(hidden.notes.map((note) => note.keys.join(","))).toEqual(
        width === 390
          ? ["max", "min,median", "packaging,packaging_pct"]
          : ["max", "min,median,packaging,packaging_pct"],
      );
      expect(hidden.notes.flatMap((note) => note.keys)).toEqual(PER_ORDER);
      for (const note of hidden.notes) {
        const first = shown.cards[note.keys[0] ?? ""] as Box;
        const last = shown.cards[note.keys.at(-1) ?? ""] as Box;
        close(note.box.x, first.x);
        close(note.box.y, first.y);
        close(note.box.h, first.h);
        close(note.box.x + note.box.w, last.x + last.w);
      }
      expect(hidden.rows).toEqual(shown.rows);
      expect(hidden.split).toEqual(shown.split);
      expect(hidden.trends).toEqual(shown.trends);
    });
  }

  test("View settled period, platform filter, packaging not in yet and compare off", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-topline?outlets=3");
    await expect(page.locator("[data-card=gov] .t")).toContainText("Gross Order Value");
    await expect(page.locator("[data-card=gov] .tl-est")).toHaveText("≈ estimate");
    await expect(page.locator("[data-note=max]")).toContainText("settled up to 21 Nov");
    await page
      .locator("[data-note=max]")
      .getByRole("button", { name: "View settled period" })
      .click();
    await expect(page.locator(".chipsrow")).toContainText("15 – 21 Nov");
    await expect(page.locator("[data-note]")).toHaveCount(0);
    await expect(page.locator("[data-card=median]")).toHaveAttribute("data-state", "shown");
    await expect(page.getByTestId("mealtime")).toContainText("15 – 21 Nov");

    await page.getByTestId("filters-btn").click();
    await page.getByRole("dialog").getByRole("button", { name: "Last 30 days" }).click();
    await expect(page.locator("[data-note]")).toHaveCount(2);
    await page.getByTestId("filters-btn").click();
    await page.getByRole("dialog").getByRole("button", { name: "Zomato", exact: true }).click();
    await expect(page.getByTestId("bill-size")).toHaveCount(0);
    await expect(page.locator("[data-note=max]")).toContainText("settled up to 29 Nov");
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
