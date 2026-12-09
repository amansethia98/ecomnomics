import { expect, test } from "@playwright/test";

// Made-up figures only (the dev fixture at /owner-payouts).
test.describe("owner payouts", () => {
  test("cards, the Order Value list and the callout stay put when the range, app or compare change", async ({
    page,
  }) => {
    const sample = () =>
      page.evaluate(() => {
        const rect = (selector: string) => {
          const r = document.querySelector(selector)?.getBoundingClientRect();
          return r ? { y: Math.round(r.y + window.scrollY), h: Math.round(r.height) } : null;
        };
        const steps = [...document.querySelectorAll("[data-step]")].map((el) =>
          Math.round(el.getBoundingClientRect().height),
        );
        return {
          chips: rect(".chipsrow"),
          callout: rect("[data-testid=data-callout]"),
          card: rect("[data-card=net_payout]"),
          list: rect("[data-testid=payouts-steps]"),
          steps,
        };
      });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/owner-payouts");
      await expect(page.getByRole("heading", { name: "Payouts" })).toBeVisible();
      await expect(page.locator("[data-card=order_value] .t")).toHaveText("Order Value (payout)");
      const before = await sample();
      // Every list row is one height, whether it shows a figure or Not in yet with ≈.
      expect(new Set(before.steps.slice(0, 7)).size).toBe(1);
      const same = async (label: string) => {
        const now = await sample();
        expect(now.chips, label).toEqual(before.chips);
        expect(now.callout, label).toEqual(before.callout);
        expect(now.card, label).toEqual(before.card);
        expect(now.list?.y, label).toBe(before.list?.y);
        expect(now.steps, label).toEqual(before.steps);
      };
      const dialog = page.getByRole("dialog", { name: "Filters" });
      const openFilters = async () => {
        if (!(await dialog.isVisible()))
          await page.getByRole("button", { name: "Filters" }).click();
        await expect(dialog).toBeVisible();
      };
      await openFilters();
      await dialog.getByLabel("Compare with last period").uncheck();
      await same("compare off");
      await dialog.getByLabel("Compare with last period").check();
      await same("compare on");
      await dialog.getByRole("button", { name: /Last 30 days/i }).click();
      await same("last 30 days");
      await openFilters();
      await dialog.getByRole("button", { name: "Swiggy", exact: true }).click();
      await expect(page.locator("[data-step=net_payout] .v")).toHaveText("Not in yet");
      await same("Swiggy only");
      await dialog.getByRole("button", { name: "Zomato", exact: true }).click();
      await expect(page.locator("[data-step=net_payout] [data-estimate=tag]")).toBeVisible();
      await same("Zomato only");
      await dialog.getByRole("button", { name: /^All/ }).first().click();
      await same("both apps");
    }
  });
});
