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

    await page.locator("[data-row='payout_pct'] button").click();
    await expect(page.locator("[data-split]")).toHaveCount(2);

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
