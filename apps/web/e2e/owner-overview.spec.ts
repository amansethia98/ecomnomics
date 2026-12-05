import { expect, test } from "@playwright/test";

test.describe("owner overview", () => {
  test("shows the Overview figures at 1280 and does not overflow at 390", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-overview");
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    await expect(page.locator("body")).toContainText("₹1,77,713");
    await expect(page.locator("body")).toContainText("₹1,06,373");
    await expect(page.locator("body")).toContainText("Payout figures are for 16–22 Nov");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > 1280);
    expect(overflow).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(wide).toBe(false);
  });

  test("filters, tooltips, card tap, single platform, and empty payout", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-overview");
    await page.getByRole("button", { name: "Filters" }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
    await expect(page.getByRole("dialog")).toContainText("Last 7 Days");
    await page.getByRole("button", { name: "About Sales" }).click();
    await expect(page.locator(".tip")).toContainText("Zomato and Swiggy added together");
    await page.locator("[data-card=orders]").click();
    await expect(page.locator("[data-card=orders]")).toHaveClass(/sel/);
    await expect(page.locator(".ps")).toContainText("Orders");

    await page.goto("/owner-overview?platforms=zomato");
    await expect(page.locator(".pz")).toContainText("Zomato");
    await expect(page.locator(".ps2")).toHaveCount(0);

    await page.goto("/owner-overview?empty=payout");
    await expect(page.locator("body")).toContainText("First payout not in yet");

    await page.goto("/owner-overview?outlets=3");
    await expect(page.locator("body")).toContainText("3 outlets");
    await expect(page.getByRole("button", { name: "Outlet" })).toBeEnabled();
  });
});
