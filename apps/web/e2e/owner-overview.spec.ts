import { expect, test } from "@playwright/test";

test.describe("owner overview", () => {
  test("shows the Overview figures at 1280 and does not overflow at 390", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-overview");
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    await expect(page.locator("body")).toContainText("₹1,77,713");
    await expect(page.locator("[data-card=net_payout] .v")).toHaveText("Not in yet");
    await expect(page.locator("[data-card=net_payout] .ch")).toHaveText("Estimated ≈ ₹1,06,372");
    // The notes are one link at every width; opened, they are short bullets.
    await expect(page.getByTestId("callout-more")).toBeVisible();
    await expect(page.locator("[data-callout=bullets]")).toBeHidden();
    await page.getByTestId("callout-more").click();
    await expect(page.locator("[data-callout=bullets] li").nth(0)).toHaveText(
      "Zomato daily reports to 1 Dec · Swiggy daily reports to 1 Dec",
    );
    await expect(page.locator("[data-callout=bullets] li").nth(1)).toHaveText(
      "Zomato payouts actual to 29 Nov · Swiggy payouts actual to 21 Nov; later days are estimated",
    );
    await page.getByTestId("callout-more").click();
    await expect(page.locator("[data-callout=bullets]")).toBeHidden();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > 1280);
    expect(overflow).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(wide).toBe(false);
  });

  for (const width of [601, 768, 1024, 1280]) {
    test(
      "the notes are a 40px link that opens one column of 12px bullets at " + width,
      async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/owner-overview");
        await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
        const link = page.getByTestId("callout-more");
        await expect(link).toBeVisible();
        await expect(page.locator("[data-callout=metrics]")).toHaveCount(0);
        expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(40);
        await link.focus();
        await page.keyboard.press("Enter");
        await expect(link).toHaveAttribute("aria-expanded", "true");
        const items = page.locator("[data-callout=bullets] li");
        expect(await items.count()).toBeLessThanOrEqual(8);
        const facts = await items.evaluateAll((nodes) =>
          nodes.map((node) => {
            const box = node.getBoundingClientRect();
            return {
              left: Math.round(box.left),
              size: Number.parseFloat(getComputedStyle(node).fontSize),
            };
          }),
        );
        expect(new Set(facts.map((fact) => fact.left)).size).toBe(1);
        expect(Math.min(...facts.map((fact) => fact.size))).toBeGreaterThanOrEqual(12);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
          ),
        ).toBe(false);
        await page.keyboard.press("Space");
        await expect(link).toHaveAttribute("aria-expanded", "false");
        await expect(page.locator("[data-callout=bullets]")).toBeHidden();
      },
    );
  }

  test("card values and changes line up across each row, whatever the title", async ({ page }) => {
    // Cards that share a row (same top) must put the value, and the change line, at one height.
    const rowsOf = () =>
      page.evaluate(() => {
        const rows = new Map<
          number,
          { v: number[]; ch: number[]; h: number[]; chOneLine: boolean }
        >();
        for (const card of document.querySelectorAll<HTMLElement>(".owner-dash .card")) {
          const top = Math.round(card.getBoundingClientRect().top);
          const row = rows.get(top) ?? { v: [], ch: [], h: [], chOneLine: true };
          row.h.push(Math.round(card.getBoundingClientRect().height));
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
    const heights: Record<string, number[]> = {};
    for (const [width, path] of [
      [1280, "/owner-overview"],
      [390, "/owner-overview"],
      [1280, "/owner-overview?settled=all"],
      [390, "/owner-overview?settled=all"],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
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
        expect(new Set(row.h).size, `card heights at ${width}px`).toBe(1);
      }
      // The small "Estimated ≈" line sits in the change slot, so cards keep one height with or
      // without it.
      const key = String(width);
      heights[key] = [...(heights[key] ?? []), ...rows.map((row) => row.h[0] ?? 0)];
    }
    for (const list of Object.values(heights)) {
      const half = list.length / 2;
      expect(list.slice(0, half)).toEqual(list.slice(half));
    }
    await expect(page.locator("[data-card=net_payout] .ch")).toContainText("vs prev");
    await expect(page.locator("[data-card=net_payout] .ch [title]")).toHaveAttribute(
      "title",
      /% vs /,
    );
    await page.goto("/owner-overview");
    await expect(page.locator("[data-card=net_payout]")).toHaveAttribute(
      "data-estimate-state",
      "not-in-yet",
    );
    await expect(page.locator("[data-card=platform_charges] .ch")).toHaveText("≈ Estimated");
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

    // Zomato passes every backtest, so its estimate shows with the tag; Swiggy's net payout
    // does not, so it reads "Not in yet" with the estimate underneath.
    await expect(page.locator("[data-card=net_payout] .ch")).toHaveText("≈ Estimated");
    await page.goto("/owner-overview?platforms=swiggy");
    await expect(page.locator("[data-card=net_payout] .v")).toHaveText("Not in yet");
    await expect(page.locator("[data-card=net_payout] .ch")).toContainText("Estimated ≈ ₹");
    await page.getByRole("button", { name: "About Net Payout" }).click();
    await expect(page.getByRole("tooltip")).toContainText("Last actual payout: Swiggy 21 Nov");
    await expect(page.getByRole("tooltip")).toContainText("up to ~10%");

    await page.goto("/owner-overview?empty=payout");
    await page.getByTestId("callout-more").click();
    await expect(page.locator("[data-callout=bullets]")).toContainText(/no payout files?/i);
    await expect(page.locator("[data-callout=bullets]")).toContainText("Zomato");
    await expect(page.locator("[data-callout=bullets]")).toContainText("Swiggy");
    await expect(page.locator("[data-card=net_payout] .v")).toHaveText("Not in yet");
    await expect(page.locator("[data-card=net_payout] .ch")).toHaveText("");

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

  test("the chips, callout, cards and Trends legend stay put when the range, app or compare change", async ({
    page,
  }) => {
    const sample = () =>
      page.evaluate(() => {
        const rect = (selector: string) => {
          const r = document.querySelector(selector)?.getBoundingClientRect();
          return r ? { y: r.y + window.scrollY, h: r.height } : null;
        };
        const panel = document.querySelector("[data-testid=chart-legend]")?.closest(".panel");
        const legend = document
          .querySelector("[data-testid=chart-legend]")
          ?.getBoundingClientRect();
        return {
          chips: rect(".chipsrow"),
          callout: rect("[data-testid=data-callout]"),
          card: rect("[data-card=sales]"),
          legendH: legend?.height ?? null,
          legendY: legend && panel ? legend.y - panel.getBoundingClientRect().y : null,
        };
      });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/owner-overview");
      await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
      await expect(page.locator("[data-chip=daily]")).toContainText("Daily reports till");
      const before = await sample();
      expect(before.callout).not.toBeNull();
      const same = async (label: string) => {
        const now = await sample();
        expect(now.chips, label).toEqual(before.chips);
        expect(now.callout, label).toEqual(before.callout);
        expect(now.card, label).toEqual(before.card);
        expect(now.legendH, label).toBe(before.legendH);
        expect(now.legendY, label).toBe(before.legendY);
      };
      const dialog = page.getByRole("dialog", { name: "Filters" });
      // A preset closes the dialog; the other choices leave it open.
      const openFilters = async () => {
        if (!(await dialog.isVisible()))
          await page.getByRole("button", { name: "Filters" }).click();
        await expect(dialog).toBeVisible();
      };
      await openFilters();
      await dialog.getByLabel("Compare with last period").uncheck();
      await expect(page.locator("[data-compare-chip]")).toHaveCount(0);
      await same("compare off");
      await dialog.getByLabel("Compare with last period").check();
      await same("compare on");
      await dialog.getByRole("button", { name: /Last 30 days/i }).click();
      await same("last 30 days");
      await openFilters();
      await dialog.getByRole("button", { name: "Swiggy", exact: true }).click();
      await expect(page.locator("[data-platform-chip]")).toHaveText("Swiggy only");
      await same("Swiggy only");
      await openFilters();
      await dialog.getByRole("button", { name: /^All/ }).first().click();
      await expect(page.locator("[data-platform-chip]")).toHaveCount(0);
      await same("both apps");
    }
  });

  test("Platform Comparison numbers line up across each row, whichever label wraps", async ({
    page,
  }) => {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/owner-overview");
      await expect(page.locator(".plat .mg").first()).toBeVisible();
      const spreads = await page.evaluate(() => {
        const out: number[] = [];
        for (const grid of document.querySelectorAll(".plat .mg")) {
          const rows = new Map<number, number[]>();
          for (const cell of grid.children) {
            const cellTop = Math.round(cell.getBoundingClientRect().top);
            const n = cell.querySelector(":scope > .n");
            if (!n) continue;
            const list = rows.get(cellTop) ?? [];
            list.push(n.getBoundingClientRect().top);
            rows.set(cellTop, list);
          }
          for (const tops of rows.values()) out.push(Math.max(...tops) - Math.min(...tops));
        }
        return out;
      });
      expect(spreads.length, "rows measured at " + width).toBeGreaterThan(0);
      for (const spread of spreads)
        expect(spread, "number tops at " + width).toBeLessThanOrEqual(0.5);
    }
  });

  test("the Overview page root stays at full opacity", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-overview");
    const root = page.getByTestId("owner-overview");
    await expect(root).toBeVisible();
    await expect(root).toHaveCSS("opacity", "1");
  });
});
