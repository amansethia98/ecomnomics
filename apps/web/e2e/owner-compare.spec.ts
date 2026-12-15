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
      await expect(page.getByText("₹98,765")).toBeVisible();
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
    const outletOne = page.locator("[data-testid='cmp-outlets'] .cmp-oname").filter({
      has: page.locator(".cmp-oname-text", { hasText: "Outlet 1" }),
    });
    await expect(outletOne).toBeVisible();
    await expect(outletOne.locator("small")).toHaveText("City 1");
    await expect(page.locator("[data-testid='cmp-outlets'] .cmp-sub")).toContainText(
      "tap an outlet to see every tab for it",
    );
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

  test("outlets phone is one metric per row; tablet keeps outlet sticky while scrolling", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/owner-compare?view=outlets&appsKind=live");
    const grid = page.locator(".cmp-oblock-grid").first();
    await expect(grid).toBeVisible();
    const columns = await grid.evaluate((node) => getComputedStyle(node).gridTemplateColumns);
    expect(columns === "none" || columns.split(" ").length <= 1).toBe(true);

    await page.addInitScript(() => {
      window.localStorage.setItem(
        "ecomnomics.compare.metrics.fixture.outlets",
        JSON.stringify(["repeat_customer_orders", "menu_opens", "poor_rated_orders"]),
      );
    });
    await page.setViewportSize({ width: 768, height: 1000 });
    await page.goto("/owner-compare?view=outlets&appsKind=both&outlets=1");
    const wrap = page.locator(".cmp-outlets-scroll");
    await expect(wrap).toBeVisible();
    const table = page.locator("[data-testid='cmp-outlets-table']");
    await expect(table).toBeVisible();
    // Fixed colgroup so the table can scroll fully under sticky (~918px with 3 extras).
    await expect
      .poll(async () => table.evaluate((node) => (node as HTMLElement).offsetWidth))
      .toBeGreaterThanOrEqual(900);

    await wrap.evaluate((node) => {
      node.scrollLeft = node.scrollWidth;
    });
    await expect(page.locator("[data-testid='cmp-outlets'] .cmp-oname-text").first()).toContainText(
      "Outlet",
    );
    await expect(page.locator("[data-testid='cmp-outlets'] .cmp-oname small").first()).toHaveText(
      "City 1",
    );
    // Sales / Orders / Avg order must sit fully under the sticky outlet column.
    const covered = await page.evaluate(() => {
      const sticky = document.querySelector(
        "[data-testid='cmp-outlets-table'] thead th:first-child",
      );
      if (!(sticky instanceof HTMLElement)) return { ok: false, reason: "no sticky" };
      const stickyRight = sticky.getBoundingClientRect().right;
      const headers = [
        ...document.querySelectorAll("[data-testid='cmp-outlets-table'] thead th"),
      ] as HTMLElement[];
      // cols: Outlet, Sales, Orders, Avg order
      const early = headers.slice(1, 4).map((th) => {
        const r = th.getBoundingClientRect();
        return { text: (th.textContent ?? "").trim().slice(0, 24), right: r.right, left: r.left };
      });
      const peeking = early.filter((c) => c.right > stickyRight + 1);
      return { ok: peeking.length === 0, stickyRight, early, peeking };
    });
    expect(covered.ok, `early columns must hide under sticky: ${JSON.stringify(covered)}`).toBe(
      true,
    );
    // Sublabel stays one line (not "Zomato" / "Swiggy") — nowrap + single client rect.
    const th2Wrap = await page.evaluate(() => {
      const bad: string[] = [];
      for (const el of document.querySelectorAll("[data-testid='cmp-outlets-table'] .cmp-th2")) {
        if (!(el instanceof HTMLElement)) continue;
        const style = getComputedStyle(el);
        if (style.whiteSpace !== "nowrap") bad.push(`${el.textContent}: white-space`);
        if (el.getClientRects().length > 1) bad.push(`${el.textContent}: multi-line`);
      }
      return bad;
    });
    expect(th2Wrap).toEqual([]);
    await expect(page.locator("[data-testid='cmp-outlets-scroll-hint']")).toBeVisible();
    expect(await wrap.locator("[data-testid='cmp-outlets-scroll-hint']").count()).toBe(0);
    const pageWidth = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(pageWidth.scrollWidth).toBeLessThanOrEqual(pageWidth.clientWidth + 1);
  });

  test("apps both-apps-days fixture shows Zomato and Swiggy figures", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-compare?appsKind=both&view=apps");
    await expect(page.getByText("₹96,128")).toBeVisible();
    await expect(page.getByText("₹70,845")).toBeVisible();
    await expect(page.locator("[data-testid='cmp-not-in-warn']")).toHaveCount(0);
  });
});
