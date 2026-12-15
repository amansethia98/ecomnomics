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
    // Phone Outlets: value only (no change % / was); Swiggy-to pill stacks under Zomato.
    await expect(grid.locator(".cmp-chg")).toHaveCount(0);
    await expect(grid.locator(".cmp-was")).toHaveCount(0);
    await expect(grid.locator(".cmp-apps").first()).toHaveClass(/stack/);
    const phoneApps = await grid
      .locator(".cmp-apps")
      .first()
      .evaluate((node) => {
        const style = getComputedStyle(node);
        const pills = [...node.querySelectorAll(".cmp-mini")].map((el) => ({
          text: (el.textContent ?? "").trim(),
          lines: el.getClientRects().length,
        }));
        return { dir: style.flexDirection, pills };
      });
    expect(phoneApps.dir).toBe("column");
    expect(phoneApps.pills.some((p) => /Swiggy to /.test(p.text) && p.lines === 1)).toBe(true);

    await page.addInitScript(() => {
      window.localStorage.setItem(
        "ecomnomics.compare.metrics.fixture.outlets",
        JSON.stringify(["repeat_customer_orders", "menu_opens", "poor_rated_orders"]),
      );
    });
    await page.setViewportSize({ width: 768, height: 1000 });
    await page.goto("/owner-compare?view=outlets&appsKind=both&outlets=1&restated=1");
    const wrap = page.locator(".cmp-outlets-scroll");
    await expect(wrap).toBeVisible();
    const table = page.locator("[data-testid='cmp-outlets-table']");
    await expect(table).toBeVisible();
    // At rest: Sales shows full ₹ + made-up 7-digit + restated dot; no change % / was.
    const salesBold = page.locator("[data-testid='cmp-outlets'] .cmp-cell b").first();
    await expect(salesBold).toContainText("₹17,71,300");
    await expect(page.locator("[data-testid='cmp-outlets'] .cmp-restated").first()).toBeVisible();
    await expect(
      page.locator("[data-testid='cmp-outlets-table'] tbody td:nth-child(2) .cmp-was"),
    ).toHaveCount(0);
    await expect(
      page.locator("[data-testid='cmp-outlets-table'] tbody td:nth-child(2) .cmp-chg"),
    ).toHaveCount(0);
    await expect(
      page.locator("[data-testid='cmp-outlets-table'] .cmp-unit").filter({ hasText: "minutes" }),
    ).toBeVisible();
    await expect(
      page
        .locator("[data-testid='cmp-outlets-table'] .cmp-unit")
        .filter({ hasText: "avg of daily" }),
    ).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const sticky = document.querySelector(
            "[data-testid='cmp-outlets-table'] thead th:first-child",
          );
          const salesTd = document.querySelector(
            "[data-testid='cmp-outlets-table'] tbody td:nth-child(2)",
          );
          const salesB = salesTd?.querySelector("b");
          if (
            !(sticky instanceof HTMLElement) ||
            !(salesTd instanceof HTMLElement) ||
            !(salesB instanceof HTMLElement)
          ) {
            return "missing";
          }
          const stickyRight = sticky.getBoundingClientRect().right;
          const tdBox = salesTd.getBoundingClientRect();
          const textNode = [...salesB.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
          if (!textNode) return "no-text";
          const range = document.createRange();
          range.selectNodeContents(textNode);
          const textBox = range.getBoundingClientRect();
          // ₹ must sit inside the Sales cell, clear of the sticky outlet column.
          if (textBox.left < stickyRight - 0.5) return "rupee-clipped";
          if (textBox.left < tdBox.left - 0.5) return "rupee-overflow";
          const units = [
            ...document.querySelectorAll("[data-testid='cmp-outlets-table'] .cmp-unit"),
          ];
          for (const el of units) {
            if (!(el instanceof HTMLElement)) continue;
            if (Number.parseFloat(getComputedStyle(el).fontSize) < 12) return "unit-font";
            if (el.getClientRects().length > 1) return `unit-wrap:${el.textContent}`;
          }
          return "ok";
        }),
      )
      .toBe("ok");
    // Fixed colgroup with 3 extras scrolls under sticky at 768.
    await expect
      .poll(async () => table.evaluate((node) => (node as HTMLElement).offsetWidth))
      .toBeGreaterThanOrEqual(850);

    await wrap.evaluate((node) => {
      node.scrollLeft = node.scrollWidth;
      node.dispatchEvent(new Event("scrollend"));
    });
    // Settled end: Prep through full Apps visible together; nothing cut under sticky.
    await expect
      .poll(async () =>
        wrap.evaluate(() => {
          const sticky = document.querySelector(
            "[data-testid='cmp-outlets-table'] thead th:first-child",
          );
          const wrapEl = document.querySelector(".cmp-outlets-scroll");
          const prep = document.querySelector(
            "[data-testid='cmp-outlets-table'] tbody td:nth-child(5)",
          );
          const apps = document.querySelector(
            "[data-testid='cmp-outlets-table'] tbody td:last-child",
          );
          if (
            !(sticky instanceof HTMLElement) ||
            !(wrapEl instanceof HTMLElement) ||
            !(prep instanceof HTMLElement) ||
            !(apps instanceof HTMLElement)
          ) {
            return "missing";
          }
          const stickyRight = sticky.getBoundingClientRect().right;
          const wrapRight = wrapEl.getBoundingClientRect().right;
          const prepBox = prep.getBoundingClientRect();
          const appsBox = apps.getBoundingClientRect();
          if (prepBox.left < stickyRight - 1) return "prep-hidden";
          if (appsBox.right > wrapRight + 2)
            return `apps-cut:${Math.round(appsBox.right - wrapRight)}`;
          // No large blank gap after Apps (end pad should be ~0 when columns fit).
          if (wrapRight - appsBox.right > 16) return `gap:${Math.round(wrapRight - appsBox.right)}`;
          const prepText = (prep.textContent ?? "").replace(/\s+/g, " ").trim();
          if (!prepText.startsWith("11.0")) return `prep:${prepText}`;
          if (!(apps.textContent ?? "").includes("Zomato")) return "no-apps";
          const cells = [
            ...document.querySelectorAll("[data-testid='cmp-outlets-table'] tbody td"),
          ] as HTMLElement[];
          for (const cell of cells.slice(1)) {
            const r = cell.getBoundingClientRect();
            if (r.left < stickyRight - 1 && r.right > stickyRight + 1) {
              return `cut:${(cell.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 24)}`;
            }
          }
          return "ok";
        }),
      )
      .toBe("ok");
    await expect(page.locator("[data-testid='cmp-outlets'] .cmp-oname-text").first()).toContainText(
      "Outlet",
    );
    await expect(page.locator("[data-testid='cmp-outlets'] .cmp-oname small").first()).toHaveText(
      "City 1",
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

  test("outlets long name ellipsizes; lag tag wraps in full", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-compare?view=outlets&appsKind=live&outlets=1&longName=1");
    const name = page.locator("[data-testid='cmp-outlets'] .cmp-oname-text").first();
    await expect(name).toBeVisible();
    await expect(name).toHaveAttribute("title", /Flagship Kitchen/);
    await expect(name).not.toContainText(/Salt Lake/);
    const clipped = await name.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        ellipsis: style.textOverflow === "ellipsis",
        nowrap: style.whiteSpace === "nowrap",
        overflow: node.scrollWidth > node.clientWidth + 1,
      };
    });
    expect(clipped.ellipsis && clipped.nowrap).toBe(true);
    expect(clipped.overflow).toBe(true);
    const tag = page.locator("[data-testid='cmp-outlets'] .cmp-tagm").first();
    await expect(tag).toContainText("Zomato only");
    await expect(tag).toHaveCSS("white-space", "normal");
    // Name must not spill past the sticky outlet column into Sales.
    const spill = await page.evaluate(() => {
      const nameEl = document.querySelector("[data-testid='cmp-outlets'] .cmp-oname-text");
      const sticky = document.querySelector(
        "[data-testid='cmp-outlets-table'] thead th:first-child",
      );
      if (!(nameEl instanceof HTMLElement) || !(sticky instanceof HTMLElement)) return true;
      return nameEl.getBoundingClientRect().right > sticky.getBoundingClientRect().right + 1;
    });
    expect(spill).toBe(false);
    // "Swiggy to 1 Dec" stays on one line in the Apps column.
    const lagPill = page.locator("[data-testid='cmp-outlets-table'] .cmp-mini.off").first();
    await expect(lagPill).toContainText(/Swiggy to /);
    await expect(lagPill).toHaveCSS("white-space", "nowrap");
    expect(await lagPill.evaluate((node) => node.getClientRects().length)).toBe(1);
  });

  test("outlets at 1280 with 3 extras fits with full Apps at rest", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "ecomnomics.compare.metrics.fixture.outlets",
        JSON.stringify(["repeat_customer_orders", "menu_opens", "poor_rated_orders"]),
      );
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-compare?view=outlets&appsKind=both&outlets=1&restated=1");
    const wrap = page.locator(".cmp-outlets-scroll");
    await expect(wrap).toBeVisible();
    // No sideways scroll inside the card for 3 extras at 1280.
    await expect
      .poll(async () => wrap.evaluate((node) => node.scrollWidth - node.clientWidth))
      .toBeLessThanOrEqual(1);
    await expect(page.locator("[data-testid='cmp-outlets'] .cmp-cell b").first()).toContainText(
      "₹17,71,300",
    );
    await expect(
      page.locator("[data-testid='cmp-outlets-table'] tbody td:nth-child(2) .cmp-was"),
    ).toHaveCount(0);
    await expect(
      page.locator("[data-testid='cmp-outlets-table'] .cmp-unit").filter({ hasText: "minutes" }),
    ).toBeVisible();
    await expect(
      page
        .locator("[data-testid='cmp-outlets-table'] .cmp-unit")
        .filter({ hasText: "avg of daily" }),
    ).toBeVisible();
    const apps = page.locator("[data-testid='cmp-outlets-table'] tbody td:last-child");
    await expect(apps).toContainText("Zomato");
    await expect(apps).toContainText("Swiggy");
    const appsCut = await apps.evaluate((node) => {
      const wrapEl = node.closest(".cmp-outlets-scroll");
      if (!(wrapEl instanceof HTMLElement)) return true;
      return node.getBoundingClientRect().right > wrapEl.getBoundingClientRect().right + 2;
    });
    expect(appsCut).toBe(false);
  });

  test("apps both-apps-days fixture shows Zomato and Swiggy figures", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-compare?appsKind=both&view=apps");
    await expect(page.getByText("₹96,128")).toBeVisible();
    await expect(page.getByText("₹70,845")).toBeVisible();
    await expect(page.locator("[data-testid='cmp-not-in-warn']")).toHaveCount(0);
  });

  test("outlets total-row dual values stay in-cell with 16 extras; no sticky sliver", async ({
    page,
  }) => {
    const allExtras = [
      "discount_per_order",
      "new_customer_orders",
      "complaints",
      "repeat_customer_orders",
      "lapsed_dormant_orders",
      "impressions",
      "menu_opens",
      "cart_builds",
      "rated_orders",
      "poor_rated_orders",
      "late_10_min",
      "ads_orders",
      "ads_sales",
      "lunch_orders",
      "dinner_orders",
      "cancelled_by_you",
    ];
    await page.addInitScript((keys) => {
      window.localStorage.setItem(
        "ecomnomics.compare.metrics.fixture.outlets",
        JSON.stringify(keys),
      );
    }, allExtras);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/owner-compare?view=outlets&outlets=3&appsKind=both");
    await expect(page.locator("tr.cmp-tot")).toBeVisible();
    await expect(page.locator("tr.cmp-tot")).toContainText("per app total");

    const fit = await page.evaluate(() => {
      const headers = [
        ...document.querySelectorAll("[data-testid='cmp-outlets-table'] thead th"),
      ].map((h) => (h.textContent ?? "").replace(/\s+/g, " ").trim());
      const tot = [...document.querySelectorAll("tr.cmp-tot td")];
      const adsIdx = headers.findIndex((h) => h.includes("Sales from Ads"));
      const impressIdx = headers.findIndex((h) => h.includes("Impressions"));
      if (adsIdx < 0 || impressIdx < 0) return "missing-cols";
      // Wider than the fixture: 7-digit money + large impressions totals.
      const adsBold = tot[adsIdx]?.querySelector("b");
      const impressBold = tot[impressIdx]?.querySelector("b");
      if (!(adsBold instanceof HTMLElement) || !(impressBold instanceof HTMLElement)) {
        return "missing-bold";
      }
      adsBold.textContent = "₹1,47,400 · ₹1,25,000";
      impressBold.textContent = "1,94,600 · 1,41,300";
      // Two wide neighbours: keep ≥12px between value boxes.
      const lunchBold = tot[adsIdx + 1]?.querySelector("b");
      if (lunchBold instanceof HTMLElement) {
        lunchBold.textContent = "₹1,47,400 · ₹1,25,000";
      }
      const spills: string[] = [];
      for (const cell of tot.slice(1, -1)) {
        if (!(cell instanceof HTMLElement)) continue;
        const bold = cell.querySelector("b");
        if (!(bold instanceof HTMLElement)) continue;
        const cr = cell.getBoundingClientRect();
        const br = bold.getBoundingClientRect();
        if (br.left < cr.left - 0.5 || br.right > cr.right + 0.5) {
          spills.push((bold.textContent ?? "").trim().slice(0, 36));
        }
      }
      if (spills.length) return `spill:${spills[0]}`;
      const adsBox = adsBold.getBoundingClientRect();
      const lunchBox = lunchBold?.getBoundingClientRect();
      const gap = lunchBox ? lunchBox.left - adsBox.right : 99;
      if (gap < 12 - 0.5) return `gap:${gap.toFixed(1)}`;
      return "ok";
    });
    expect(fit).toBe("ok");

    await page.setViewportSize({ width: 768, height: 1000 });
    await page.goto("/owner-compare?view=outlets&outlets=3&appsKind=both");
    const wrap = page.locator(".cmp-outlets-scroll");
    await expect(wrap).toBeVisible();
    await wrap.evaluate((node) => {
      node.scrollLeft = node.scrollWidth;
      node.dispatchEvent(new Event("scrollend"));
    });
    const sliver = await page.evaluate(() => {
      const sticky = document.querySelector(
        "[data-testid='cmp-outlets-table'] thead th:first-child",
      );
      if (!(sticky instanceof HTMLElement)) return "no-sticky";
      const stickyRight = sticky.getBoundingClientRect().right;
      for (const cell of document.querySelectorAll("tr.cmp-tot td")) {
        if (!(cell instanceof HTMLTableCellElement) || cell.cellIndex === 0) continue;
        const bold = cell.querySelector("b") ?? cell;
        if (!(bold instanceof HTMLElement)) continue;
        const br = bold.getBoundingClientRect();
        const cr = cell.getBoundingClientRect();
        // Sliver: value paints across the sticky edge.
        if (br.left < stickyRight - 0.5 && br.right > stickyRight + 0.5) {
          return `sliver:${(bold.textContent ?? "").trim().slice(0, 24)}`;
        }
        if (br.left < cr.left - 0.5 || br.right > cr.right + 0.5) {
          return `overflow:${(bold.textContent ?? "").trim().slice(0, 24)}`;
        }
      }
      return "ok";
    });
    expect(sliver).toBe("ok");
  });
});
