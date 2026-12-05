import { expect, test } from "@playwright/test";

// Stage 5 shared blocks on the dev test page, with made-up fixtures, at desktop and phone widths.
for (const width of [1280, 390]) {
  test(`shared blocks fit and label missing days at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 });
    // The page needs no account; a signed-out session keeps it independent of the API.
    await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
    await page.goto("/owner-blocks");
    await expect(page.getByRole("heading", { name: "Sample Kitchen" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Filters" })).toBeVisible();
    await expect(page.locator("[data-metric]")).toHaveCount(4);
    await expect(
      page.locator("[data-cell='gross_sales_paise:2026-01-15'] [data-label='missing']"),
    ).toBeVisible();
    await expect(page.getByRole("status")).toContainText("Swiggy");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.locator("aside")).toBeVisible({ visible: width > 600 });

    // Ratios show a Zomato and a Swiggy line straight away; no "By platform" cells.
    await expect(page.getByText("By platform")).toHaveCount(0);
    const swiggyLine = page.locator("[data-line='payout_pct:swiggy']:visible").first();
    await expect(page.locator("[data-line='payout_pct:zomato']:visible").first()).toBeVisible();
    await expect(swiggyLine).toBeVisible();

    // Missing is a quiet grey note that says what is missing.
    const missing = page.locator("[data-label='missing']:visible").first();
    await expect(missing).toContainText("Swiggy");
    await expect(missing).toContainText("missing");
    const colours = await missing.evaluate((el) => {
      const style = getComputedStyle(el);
      return { bg: style.backgroundColor, fg: style.color };
    });
    const channels = (value: string) => value.match(/\d+/g)?.slice(0, 3).map(Number) ?? [];
    const [r = 0, g = 0, b = 0] = channels(colours.bg);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(20);
    expect(r).toBeGreaterThan(200);

    if (width > 600) {
      // The metric and trend columns stay put while the periods scroll, and the cue shows.
      const scroller = page.locator(".owner-scroll");
      await expect(scroller).toHaveAttribute("data-more-left", "true");
      const metricCell = page.locator("tbody tr").first().locator("th");
      await scroller.evaluate((el) => {
        el.scrollLeft = 0;
      });
      await expect(scroller).toHaveAttribute("data-more-right", "true");
      await expect(page.locator(".owner-fade-right")).toHaveCSS("opacity", "1");
      const before = await metricCell.boundingBox();
      await scroller.evaluate((el) => {
        el.scrollLeft = 300;
      });
      const after = await metricCell.boundingBox();
      expect(Math.round(after?.x ?? -1)).toBe(Math.round(before?.x ?? -2));
      // No period column is cut off by the table's right edge once scrolled to the end.
      await scroller.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });
      await expect(page.locator(".owner-fade-right")).toHaveCSS("opacity", "0");
    } else {
      // Phones get a card per metric instead of a one-column table.
      await expect(page.getByTestId("metric-cards")).toBeVisible();
      await expect(page.locator("table")).toHaveCount(0);
      await expect(page.locator("article[data-row='payout_pct']")).toContainText("Swiggy");
    }

    await page.getByRole("button", { name: "Swiggy", exact: true }).click();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.locator("[data-chip='platform']")).toContainText("Swiggy");
    await page.getByRole("button", { name: "Charts" }).click();
    await expect(page.locator("figure")).toHaveCount(2);
    await expect(page.getByTestId("chart-missing").first()).toContainText("15 Jan");

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download Excel" }).click();
    expect((await download).suggestedFilename()).toBe("ecomnomics-metrics.xlsx");
  });
}
