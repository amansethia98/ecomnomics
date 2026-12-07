import { expect, test } from "@playwright/test";

test.describe("owner overview", () => {
  test("shows the Overview figures at 1280 and does not overflow at 390", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-overview");
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    await expect(page.locator("body")).toContainText("₹1,77,713");
    await expect(page.locator("body")).toContainText("₹1,06,373");
    await expect(page.locator("body")).toContainText("All metrics: data till Zomato 1 Dec");
    await expect(page.locator("body")).toContainText("Payout metrics: latest paid week");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > 1280);
    expect(overflow).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(wide).toBe(false);
  });

  test("card values and changes line up across each row, whatever the title", async ({ page }) => {
    // Cards that share a row (same top) must put the value, and the change line, at one height.
    const rowsOf = () =>
      page.evaluate(() => {
        const rows = new Map<number, { v: number[]; ch: number[]; chOneLine: boolean }>();
        for (const card of document.querySelectorAll<HTMLElement>(".owner-dash .card")) {
          const top = Math.round(card.getBoundingClientRect().top);
          const row = rows.get(top) ?? { v: [], ch: [], chOneLine: true };
          const v = card.querySelector(".v")?.getBoundingClientRect().top;
          const ch = card.querySelector<HTMLElement>(".ch");
          if (v != null) row.v.push(Math.round(v));
          if (ch) {
            row.ch.push(Math.round(ch.getBoundingClientRect().top));
            row.chOneLine &&=
              ch.getBoundingClientRect().height < 24 && ch.scrollWidth <= ch.clientWidth + 1;
          }
          rows.set(top, row);
        }
        return [...rows.values()];
      });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/owner-overview");
      await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
      // A very long title in one card must not move any figure.
      await page.evaluate(() => {
        const title = document.querySelector(".owner-dash .card[data-card=refunds] .t");
        if (title) title.textContent = "An extremely long card name that would wrap to many lines";
      });
      const rows = await rowsOf();
      expect(rows.length).toBeGreaterThanOrEqual(2);
      for (const row of rows) {
        expect(new Set(row.v).size, `values at ${width}px`).toBe(1);
        expect(new Set(row.ch).size, `changes at ${width}px`).toBe(1);
        expect(row.chOneLine, `change on one line at ${width}px`).toBe(true);
      }
    }
    await expect(page.locator("[data-card=net_payout] .ch")).toContainText("vs prev");
    await expect(page.locator("[data-card=net_payout] .ch")).toHaveAttribute(
      "title",
      /vs last week$/,
    );
    // The full name stays reachable when a title is clamped.
    await expect(page.locator("[data-card=cancelled_payout] .t")).toHaveAttribute(
      "title",
      "Cancelled Order Payout",
    );
  });

  test("filters, tooltips, card tap, single platform, and empty payout", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-overview");
    await expect(page.getByTestId("page-subtitle")).toHaveText("Business performance overview");
    await expect(page.getByTestId("outlet-picker-btn")).toContainText("All outlets (1)");
    await page.getByRole("button", { name: "Filters" }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
    await expect(page.getByRole("dialog")).toContainText("Last 7 Days");
    await expect(page.getByRole("dialog")).toContainText("Platform");
    await expect(page.getByRole("dialog")).not.toContainText("Outlets");
    await page.getByRole("dialog").getByRole("button", { name: "Zomato", exact: true }).click();
    await expect(page.locator("body")).toContainText("Zomato only");
    await expect(page.locator("[data-card=sales] .v")).toContainText("₹1,02,373");
    await page.getByRole("button", { name: "About Sales" }).click();
    const salesTip = page.getByRole("tooltip");
    await expect(salesTip).toContainText("Zomato and Swiggy added together");
    await expect(salesTip).toHaveAttribute("role", "tooltip");
    await expect(page.locator("[data-card=sales] [role=tooltip]")).toHaveCount(0);
    await page.locator("[data-card=orders]").click();
    await expect(page.locator("[data-card=orders]")).toHaveClass(/sel/);
    await expect(page.locator(".ps")).toContainText("Orders");

    await page.goto("/owner-overview?platforms=zomato");
    await expect(page.locator(".pz")).toContainText("Zomato");
    await expect(page.locator(".ps2")).toHaveCount(0);

    await page.goto("/owner-overview?empty=payout");
    await expect(page.locator("body")).toContainText("First payout not in yet");

    await page.goto("/owner-overview?outlets=3");
    await expect(page.getByTestId("page-subtitle")).toHaveText("Business performance overview");
    await expect(page.getByTestId("outlet-picker-btn")).toContainText("All outlets (3)");
    await expect(page.getByRole("button", { name: "Outlet", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Filters" }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).not.toContainText("Outlets");
    await expect(page.getByRole("dialog", { name: "Filters" })).not.toContainText("Park Street");
    await page.getByTestId("outlet-picker-btn").click();
    await expect(page.getByTestId("outlet-picker-menu")).toContainText("Park Street");
    await expect(page.getByTestId("outlet-picker-menu")).toContainText("Select all");

    await page.goto("/owner-overview?outlets=25");
    await expect(page.getByTestId("outlet-picker-btn")).toContainText("All outlets (25)");
    await page.getByTestId("outlet-picker-btn").click();
    await expect(page.getByTestId("outlet-picker-menu")).toContainText("Salt Lake City");
    await expect(page.getByLabel("Search outlets")).toBeVisible();
    await page.getByLabel("Search outlets").fill("Cedar");
    await expect(page.getByTestId("outlet-picker-menu")).toContainText("Cedar Lane");
    await expect(page.locator("[data-outlet-row]")).toHaveCount(1);
  });

  test("the Overview page root stays at full opacity", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-overview");
    const root = page.getByTestId("owner-overview");
    await expect(root).toBeVisible();
    await expect(root).toHaveCSS("opacity", "1");
  });
});
