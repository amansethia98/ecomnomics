import { expect, test } from "@playwright/test";

// The Sales screen on its dev page, with made-up fixtures (no account, no API), at desktop and phone widths.
for (const width of [1280, 390]) {
  test.describe(`Sales screen at ${width}px`, () => {
    test.use({ hasTouch: width < 600, viewport: { width, height: width > 600 ? 900 : 844 } });

    test("renders the headline figures and the platform comparison", async ({ page }) => {
      await page.goto("/owner-sales");
      await expect(page.getByTestId("sales-screen")).toBeVisible();
      await expect(page.getByTestId("kpi-grid")).toBeVisible();
      const grid = page.getByTestId("kpi-grid");
      const sales = grid.locator("[data-metric='sales_paise']");
      // Sales is one total with a share bar and a note on how the two platforms measure it.
      await expect(sales.getByTestId("card-value")).toContainText("₹");
      await expect(sales.getByTestId("share-bar")).toBeVisible();
      await expect(sales.getByTestId("card-note")).toContainText("Swiggy net sales");
      // Two ratios sit side by side, never added up.
      await expect(grid.locator("[data-metric='commission_pct'] [data-platform-line]")).toHaveCount(
        2,
      );
      // Every card is the same width, and the cards in a row the same height (round 7: a
      // row grows together when a footer wraps).
      const rows = await grid.locator(".owner-kpi").evaluateAll((cards) => {
        const byRow = new Map<number, string[]>();
        for (const c of cards) {
          const box = c.getBoundingClientRect();
          const list = byRow.get(Math.round(box.top)) ?? [];
          list.push(`${Math.round(box.width)}x${Math.round(box.height)}`);
          byRow.set(Math.round(box.top), list);
        }
        return [...byRow.values()].map((list) => new Set(list).size);
      });
      for (const sizes of rows) expect(sizes).toBe(1);
      await expect(page.getByTestId("platform-compare")).toBeVisible();
      await expect(
        grid.locator("[data-metric='net_payout_paise'] [data-testid='card-note']"),
      ).toContainText("through");
      // The derived figures are shown when the service has them.
      await expect(grid.locator("[data-metric='commission_pct']")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    });

    test("switches between the table and the charts", async ({ page }) => {
      await page.goto("/owner-sales");
      await expect(page.getByTestId("kpi-grid")).toBeVisible();
      if (width > 600) await expect(page.locator("table.owner-table")).toBeVisible();
      else await expect(page.getByTestId("metric-cards")).toBeVisible();
      await page.getByRole("button", { name: "Charts", exact: true }).click();
      await expect(page.locator("figure svg.owner-chart")).toHaveCount(2);
      await expect(page.locator("table.owner-table")).toHaveCount(0);
      await page.getByRole("button", { name: "Table", exact: true }).click();
      await expect(page.locator("figure svg.owner-chart")).toHaveCount(0);
    });

    test("a chart scrubs on hover or touch, inside the screen, and lets go", async ({ page }) => {
      await page.goto("/owner-sales");
      await page.getByRole("button", { name: "Charts", exact: true }).click();
      const svg = page.locator("figure svg.owner-chart").first();
      await svg.scrollIntoViewIfNeeded();
      const box = await svg.boundingBox();
      if (!box) throw new Error("chart has no box");
      const at = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.5 };
      if (width > 600) await page.mouse.move(at.x, at.y);
      else await page.touchscreen.tap(at.x, at.y);
      const figure = page.locator("figure").first();
      // Round 7: no floating tooltip; the period is named at the crosshair's top, the legend
      // above the chart carries the figures.
      await expect(page.getByTestId("chart-tip")).toHaveCount(0);
      await expect(figure.getByTestId("scrub-value").first()).toHaveAttribute("data-value", /₹/);
      if (width > 600) {
        const label = figure.getByTestId("chart-scrub-label");
        await expect(label).toBeVisible();
        const labelBox = await label.boundingBox();
        expect(labelBox?.x ?? -1).toBeGreaterThanOrEqual(0);
        expect((labelBox?.x ?? 0) + (labelBox?.width ?? 0)).toBeLessThanOrEqual(width + 1);
        await page.mouse.move(5, 5);
      }
      // A lifted finger or a pointer that leaves lets go.
      await expect(figure.getByTestId("chart-scrub-label")).toHaveCount(0);
    });

    test("a settled-payout row ends in dashes that say 'Settled up to'", async ({ page }) => {
      await page.goto("/owner-sales");
      await page.getByRole("button", { name: "Daily", exact: true }).click();
      if (width < 600) {
        // The phone's period cards keep one quiet line at the end.
        const line = page.locator("[data-trailing-gap='payout_pct']:visible").first();
        await line.scrollIntoViewIfNeeded();
        await expect(line).toContainText(/Settled up to \d+ Jan/);
        return;
      }
      // Round 7: the table uses one empty-cell style, a dash whose reason names the date.
      const dash = page.getByRole("button", { name: /Settled up to \d+ Jan/ }).first();
      await dash.scrollIntoViewIfNeeded();
      await expect(dash).toHaveText("—");
    });

    test("leaves the #56 cards out when the service does not have them", async ({ page }) => {
      await page.goto("/owner-sales?derived=0");
      await expect(page.getByTestId("kpi-grid")).toBeVisible();
      for (const key of ["charges_pct", "commission_pct", "avg_discount_per_order_paise"]) {
        await expect(page.getByTestId("kpi-grid").locator(`[data-metric='${key}']`)).toHaveCount(0);
      }
      await expect(
        page.getByTestId("kpi-grid").locator("[data-metric='sales_paise']"),
      ).toBeVisible();
      await expect(
        page.getByTestId("kpi-grid").locator("[data-metric='net_payout_paise']"),
      ).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
    });
  });
}

// Motion: with reduced motion asked for, nothing moves, and the numbers are there at once.
test.describe("Sales screen with reduced motion", () => {
  test.use({ reducedMotion: "reduce", viewport: { width: 1280, height: 900 } });

  test("the bot is still, figures do not roll, and the data is shown at once", async ({ page }) => {
    let answer: (() => void) | undefined;
    await page.route("http://snapshot.local/slow.json", async (route) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      await route.abort();
    });
    await page.goto("/owner-sales?snapshot=http://snapshot.local/slow.json");
    const bot = page.getByTestId("owner-loading").getByTestId("ecom-bot");
    await expect(bot).toBeVisible();
    await expect(bot).toHaveAttribute("data-state", "working");
    const running = await bot.evaluate((node) =>
      [node, ...node.querySelectorAll("*")].some(
        (element) => getComputedStyle(element).animationName !== "none",
      ),
    );
    expect(running).toBe(false);
    answer?.();
  });

  test("shows the final figure straight away", async ({ page }) => {
    await page.goto("/owner-sales");
    const value = page.getByTestId("kpi-grid").locator("[data-metric='sales_paise']");
    await expect(value.getByTestId("card-value")).toContainText("₹");
    await expect(page.getByTestId("card-value-final")).toHaveCount(0);
  });
});
