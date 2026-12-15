import { expect, test } from "@playwright/test";

/** Fixture page only — made-up Outlet N names, no live account. */
test.describe("owner compare", () => {
  for (const width of [1280, 768, 390, 320] as const) {
    test(`apps fixture at ${width}px: no sideways scroll, fonts ≥12`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/owner-compare");
      await expect(page.getByRole("heading", { name: "Compare" })).toBeVisible();
      await expect(page.locator("[data-testid='owner-compare']")).toBeVisible();
      await expect(page.locator("[data-testid='cmp-apps']")).toBeVisible();
      await expect(page.getByText("₹1,05,001")).toBeVisible();
      await expect(page.locator("[data-testid='cmp-not-in-warn']")).toBeVisible();

      const overflow = await page.evaluate(() => {
        const root = document.documentElement;
        return {
          scrollWidth: root.scrollWidth,
          clientWidth: root.clientWidth,
        };
      });
      expect(overflow.scrollWidth, "page must not scroll sideways").toBeLessThanOrEqual(
        overflow.clientWidth + 1,
      );

      // Compare cards + switch only (shared sidebar caps stay as on other owner pages).
      const tooSmall = await page.evaluate(() => {
        const roots = [
          ...document.querySelectorAll(
            "[data-testid='cmp-apps'], [data-testid='cmp-menu'], [data-testid='cmp-view']",
          ),
        ];
        const bad: string[] = [];
        for (const root of roots) {
          for (const node of root.querySelectorAll("*")) {
            if (!(node instanceof HTMLElement)) continue;
            if (node.closest(".i")) continue;
            const text = (node.textContent ?? "").trim();
            if (!text || node.children.length > 0) continue;
            const size = Number.parseFloat(getComputedStyle(node).fontSize);
            if (Number.isFinite(size) && size > 0 && size < 12) {
              bad.push(`${size}px: ${text.slice(0, 40)}`);
            }
          }
        }
        return bad.slice(0, 8);
      });
      expect(tooSmall, "Compare card text ≥ 12px").toEqual([]);
    });
  }

  test("outlets view, add metric, tick, reset", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-compare?view=outlets&outlets=3&appsKind=both");
    await expect(page.locator("[data-testid='cmp-outlets']")).toBeVisible();
    await expect(
      page.locator("[data-testid='cmp-outlets'] .cmp-oname-text", { hasText: "Outlet 1" }),
    ).toBeVisible();
    await expect(page.getByText("All 3 outlets")).toBeVisible();

    await page.locator("[data-testid='cmp-add-metric']").click();
    await expect(page.locator("[data-testid='cmp-add-panel']")).toBeVisible();
    await expect(page.getByText("Discount per order", { exact: true }).first()).toBeVisible();
    await page.locator("[data-metric='menu_opens']").click();
    await expect(page.locator("[data-metric='menu_opens']")).toHaveClass(/on/);
    await page.locator(".cmp-reset").click();
    await expect(page.locator("[data-metric='menu_opens']")).not.toHaveClass(/on/);
    await page.locator(".cmp-done").click();
    await expect(page.locator("[data-testid='cmp-add-panel']")).toHaveCount(0);
  });

  test("apps both-apps-days fixture shows Zomato and Swiggy figures", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-compare?appsKind=both&view=apps");
    await expect(page.getByText("₹1,02,373")).toBeVisible();
    await expect(page.getByText("₹75,340")).toBeVisible();
    await expect(page.locator("[data-testid='cmp-not-in-warn']")).toHaveCount(0);
  });
});
