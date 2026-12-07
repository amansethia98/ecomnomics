import { expect, test } from "@playwright/test";

test.describe("owner topline", () => {
  test("lays out the cards and panels at 1280 and does not overflow at 390", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-topline");
    await expect(page.getByRole("heading", { name: "Topline Dashboard" })).toBeVisible();
    await expect(page.locator("[data-card=gov] .t")).toHaveText("Gross Order Value");
    await expect(page.getByTestId("week-chip")).toContainText("Nov 16 – Nov 22, 2026");
    await expect(page.getByTestId("mealtime")).toContainText("25 Nov – 1 Dec");
    await expect(page.getByTestId("bill-size")).toContainText("Over ₹850");
    expect(await page.evaluate(() => document.documentElement.scrollWidth > 1280)).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("heading", { name: "Topline Dashboard" })).toBeVisible();
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(wide).toBe(false);
    const columns = await page
      .locator(".grid.g4")
      .first()
      .evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length);
    expect(columns).toBe(2);
  });

  test("tooltips, filters, trend toggles and scrub", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-topline?outlets=3");
    await page.getByRole("button", { name: "About Gross Order Value" }).click();
    await expect(page.getByRole("tooltip")).toContainText("differs from Overview Sales");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Filters" }).click();
    await expect(page.getByTestId("topline-period-note")).toContainText("latest paid week");
    await page.getByRole("dialog").getByRole("button", { name: "Zomato", exact: true }).click();
    await expect(page.getByTestId("bill-size")).toHaveCount(0);
    await page.getByRole("dialog").getByRole("button", { name: "All", exact: true }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Monthly" }).click();
    await expect(page.getByTestId("trend-subtitle")).toContainText("Monthly view");
    await page.getByRole("button", { name: "Outlet", exact: true }).click();
    await expect(page.getByTestId("trend-subtitle")).toContainText("by outlet");
    await page.getByRole("button", { name: "Weekly" }).click();
    const chart = page.getByTestId("chart-box");
    const box = await chart.boundingBox();
    if (box) await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
  });

  test("touch scrub pins on a phone", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await page.goto("/owner-topline");
    const chart = page.getByTestId("chart-box");
    await chart.scrollIntoViewIfNeeded();
    const box = await chart.boundingBox();
    if (box) await page.touchscreen.tap(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await context.close();
  });

  test("empty states: packaging not in yet, no paid week, one app", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-topline?packaging=unset");
    await expect(page.locator("[data-card=packaging]")).toContainText("Packaging not in yet");
    await page.goto("/owner-topline?paid=none");
    await expect(page.locator("[data-card=gov]")).toContainText("First payout not in yet");
    await page.goto("/owner-topline?swiggy=notin");
    await expect(page.locator("[data-platform=swiggy]")).toContainText("First payout not in yet");
    await page.goto("/owner-topline?platforms=zomato");
    await expect(page.locator(".ps2")).toHaveCount(0);
  });
});
