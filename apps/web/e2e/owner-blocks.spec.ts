import { expect, test } from "@playwright/test";

// Stage 5 shared blocks on the dev test page, with made-up fixtures, at desktop and phone widths.
for (const width of [1280, 768, 390]) {
  test(`shared blocks fit and explain missing days at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 });
    // No API is stubbed: the page needs no account and no service.
    await page.goto("/owner-blocks");
    await expect(page.getByRole("heading", { name: "Sample Kitchen" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Filters" })).toBeVisible();
    await expect(page.getByTestId("kpi-grid")).toBeVisible();
    await expect(page.getByTestId("platform-compare")).toBeVisible();
    await expect(page.getByTestId("overview-header")).toContainText("Compared with");
    // One quiet note says what is behind; cells carry no tags.
    await expect(page.getByTestId("data-note")).toContainText("Swiggy 16–18 Jan not in yet");
    await expect(page.getByTestId("data-note")).toContainText(
      "Zomato 18 Jan arrives tomorrow morning",
    );
    await expect(page.locator("[data-label]")).toHaveCount(0);
    await expect(page.getByText(/not available/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Apply" })).toHaveCount(0);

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

    // A missing figure is a light grey dash; a hover, a keyboard focus or a tap gives the reason.
    await page.getByRole("button", { name: "Daily" }).click();
    const gap = page.locator("button.owner-dash-reason:visible").first();
    await gap.scrollIntoViewIfNeeded();
    if (width > 600) await gap.hover();
    else await gap.click();
    await expect(page.getByRole("tooltip")).toContainText(
      /not in yet|arrives|Settled payouts|No .* data yet/,
    );
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);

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
    // The header says what is applied; there are no filter chips repeating it.
    await expect(page.locator("[data-chip]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Swiggy", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("button", { name: "Charts" }).click();
    await expect(page.locator("figure")).toHaveCount(2);
    await expect(page.getByTestId("chart-missing").first()).toContainText("Swiggy");

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download Excel" }).click();
    expect((await download).suggestedFilename()).toBe("ecomnomics-metrics.xlsx");
  });
}
