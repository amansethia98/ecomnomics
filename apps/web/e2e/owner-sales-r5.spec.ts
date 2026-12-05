import { expect, test } from "@playwright/test";

// Browser checks for the #58 round-5 fixes, on the dev page with made-up figures only.

for (const width of [1280, 390]) {
  test.describe(`Sales round 5 at ${width}px`, () => {
    test.use({ hasTouch: width < 600, viewport: { width, height: width > 600 ? 900 : 844 } });

    test("1 · the first paint, before any app script, is the Aurora backdrop and a skeleton", async ({
      page,
    }) => {
      // The app script never arrives: what shows is index.html alone.
      await page.route(/\/src\/main\.tsx/, () => undefined);
      await page.goto("/owner-sales", { waitUntil: "commit" });
      const boot = page.locator(".boot");
      await expect(boot).toBeVisible();
      const paint = await page.evaluate(() => ({
        page: getComputedStyle(document.body).backgroundColor,
        image: getComputedStyle(document.querySelector(".boot") as Element).backgroundImage,
      }));
      expect(paint.page).toBe("rgb(231, 243, 240)");
      expect(paint.image).toContain("radial-gradient");
      await expect(page.locator(".boot .boot-card")).toHaveCount(9);
    });

    test("2 · skeleton to data: the figures are in at once, the skeleton fades off over them", async ({
      page,
    }) => {
      // Recorded in the page on every DOM change, so a slow runner cannot miss the 360ms overlap.
      await page.addInitScript(() => {
        const seen = { both: false, figure: "", fade: "" };
        (window as unknown as { __seen: typeof seen }).__seen = seen;
        const look = () => {
          const exit = document.querySelector("[data-testid='skeleton-exit']");
          const value = document.querySelector(
            "[data-metric='sales_paise'] [data-testid='card-value']",
          );
          if (exit && value && !seen.both) {
            seen.both = true;
            seen.figure = value.getAttribute("data-value") ?? "";
            // Motion fades the skeleton layer: watch its opacity fall over the next frames.
            const start = Number(getComputedStyle(exit).opacity);
            const watch = () => {
              if (!exit.isConnected) return;
              const now = Number(getComputedStyle(exit).opacity);
              if (now < start) seen.fade = "opacity";
              else requestAnimationFrame(watch);
            };
            requestAnimationFrame(watch);
          }
        };
        new MutationObserver(look).observe(document, { childList: true, subtree: true });
      });
      await page.goto("/owner-sales?delay=1200");
      await expect(page.getByTestId("owner-loading").first()).toBeVisible();
      await page.getByTestId("kpi-grid").waitFor();
      const both = await page.evaluate(
        () =>
          (window as unknown as { __seen: { both: boolean; figure: string; fade: string } }).__seen,
      );
      expect(both.both).toBe(true);
      expect(both.figure).toContain("₹");
      // The fade runs over the next frames; a slow runner may read before the first one.
      await expect
        .poll(() =>
          page.evaluate(() => (window as unknown as { __seen: { fade: string } }).__seen.fade),
        )
        .toBe("opacity");
      await expect(page.getByTestId("skeleton-exit")).toHaveCount(0, { timeout: 1500 });
    });

    test("3 · choosing one platform slides the modules below into place (transform only)", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await expect(page.getByTestId("platform-compare")).toBeVisible();
      // Round 7: the comparison folds in the flow, so the block below follows it with no
      // transform and never overlaps it.
      const moved = await page.evaluate(async () => {
        const zomato = [...document.querySelectorAll("button")].find(
          (button) => button.textContent?.trim() === "Zomato",
        );
        const period = document.querySelector("[data-testid='period-module']") as HTMLElement;
        zomato?.click();
        let transform = false;
        for (let i = 0; i < 40; i += 1) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          if (period.style.transform && period.style.transform !== "none") transform = true;
        }
        return transform;
      });
      expect(moved).toBe(false);
      await expect(page.getByTestId("platform-compare")).toHaveCount(0);
    });

    test("4 · on a filter change the figure rolls old → new in whole, formatted steps", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      // Let the first roll land before changing the filter.
      await expect(
        page.locator("[data-metric='delivered_orders'] [data-testid='card-value-final']"),
      ).toHaveCount(0);
      const seen = await page.evaluate(async () => {
        const read = () =>
          document.querySelector("[data-metric='delivered_orders'] [data-testid='card-value']")
            ?.textContent ?? "";
        const texts: string[] = [read()];
        const daily = [...document.querySelectorAll("button")].find(
          (button) => button.textContent?.trim() === "Daily",
        );
        daily?.click();
        const start = performance.now();
        while (performance.now() - start < 1200) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const text = read();
          if (text) texts.push(text);
        }
        return texts;
      });
      const numbers = seen.map((text) => {
        expect(text).toMatch(/^\d{1,3}(,\d{2,3})*$/);
        return Number(text.replace(/,/g, ""));
      });
      const before = numbers[0] ?? 0;
      const after = numbers.at(-1) ?? 0;
      expect(after).not.toBe(before);
      const low = Math.min(before, after);
      const high = Math.max(before, after);
      for (const number of numbers) {
        expect(number).toBeGreaterThanOrEqual(low);
        expect(number).toBeLessThanOrEqual(high);
      }
    });

    test("6 · the phone header has the logo and the wordmark (dev page and real app frame)", async ({
      page,
    }) => {
      for (const url of ["/owner-sales", "/owner-sales?frame=app"]) {
        await page.goto(url);
        await page.getByTestId("kpi-grid").waitFor();
        const brand = page.locator("header [data-testid='phone-brand']");
        if (width < 768) {
          await expect(brand).toBeVisible();
          await expect(brand).toContainText("Ecomnomics");
          await expect(brand.getByTestId("brand-mark")).toBeVisible();
        } else {
          await expect(brand).toBeHidden();
        }
      }
    });

    test("7 · chart axis text is 11–12 real pixels", async ({ page }) => {
      await page.goto("/owner-sales");
      await page.getByRole("button", { name: "Charts", exact: true }).click();
      await page.locator("svg.owner-chart").first().waitFor();
      const sizes = await page.evaluate(() =>
        [...document.querySelectorAll<SVGTextElement>("svg.owner-chart .owner-chart-tick")].map(
          (text) => {
            const svg = text.ownerSVGElement;
            const scale = svg?.getScreenCTM()?.a ?? 0;
            return Number.parseFloat(getComputedStyle(text).fontSize) * scale;
          },
        ),
      );
      expect(sizes.length).toBeGreaterThan(4);
      for (const size of sizes) {
        expect(size).toBeGreaterThanOrEqual(11);
        expect(size).toBeLessThanOrEqual(12.5);
      }
    });

    test("9 · 'pts' always shows on the Charges % and Commission % changes", async ({ page }) => {
      await page.goto("/owner-sales");
      for (const key of ["charges_pct", "commission_pct"]) {
        const changes = page.locator(`[data-metric='${key}'] [data-testid='card-delta']`);
        await expect(changes.first()).toBeVisible();
        let moved = 0;
        for (const change of await changes.all()) {
          const text = (await change.textContent()) ?? "";
          if (text.includes("No change")) continue;
          moved += 1;
          await expect(change).toContainText("pts");
          await expect(change.locator(".owner-kpi-pts")).toBeVisible();
        }
        expect(moved).toBeGreaterThan(0);
      }
    });

    test("11 · Monthly charts mark the running month 'so far', off the line", async ({ page }) => {
      await page.goto("/owner-sales");
      await page.getByRole("button", { name: "Monthly", exact: true }).click();
      await page.getByRole("button", { name: "Charts", exact: true }).click();
      await expect(
        page.getByTestId("chart-part-label").filter({ hasText: "so far" }).first(),
      ).toBeVisible();
      await expect(page.getByTestId("chart-part-marker").first()).toBeAttached();
      await expect(page.locator(".owner-chart-line-part")).toHaveCount(0);
    });

    test("12 · every card's footer in a row starts on one line, empty ones too", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      const rows = await page.evaluate(() => {
        const byRow = new Map<number, number[]>();
        for (const card of document.querySelectorAll("[data-testid='kpi-grid'] > .owner-kpi")) {
          const top = Math.round(card.getBoundingClientRect().top);
          const foot = card.querySelector("[data-testid='card-foot']");
          if (!foot) return null;
          byRow.set(top, [
            ...(byRow.get(top) ?? []),
            // Round 7: a footer may wrap, so the row lines up the footers' first line.
            Math.round(foot.getBoundingClientRect().top),
          ]);
        }
        return [...byRow.values()];
      });
      expect(rows).not.toBeNull();
      for (const bottoms of rows ?? [])
        expect(Math.max(...bottoms) - Math.min(...bottoms)).toBeLessThanOrEqual(1);
    });
  });
}

// 8 · the table's sparklines never ride over the figures, on a phone and a tablet.
for (const width of [390, 820]) {
  test(`8 · sparklines have their own column at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/owner-sales");
    for (const period of ["Daily", "Weekly", "Monthly"]) {
      await page.getByRole("button", { name: period, exact: true }).click();
      await page.waitForTimeout(150);
      const hits = await page.evaluate(() => {
        const overlap = (a: DOMRect, b: DOMRect) =>
          a.left < b.right - 0.5 &&
          b.left < a.right - 0.5 &&
          a.top < b.bottom - 0.5 &&
          b.top < a.bottom - 0.5;
        // A figure that has scrolled under the sticky columns is covered, not overlapped.
        const visible = (cell: Element) => {
          const box = cell.getBoundingClientRect();
          const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return top != null && (top === cell || cell.contains(top));
        };
        const figures = [...document.querySelectorAll("td, .owner-card-row > span")]
          .filter(
            (cell) =>
              /^[₹\d]/.test(cell.textContent?.trim() ?? "") &&
              !cell.querySelector("svg") &&
              visible(cell),
          )
          .map((cell) => cell.getBoundingClientRect());
        let count = 0;
        for (const spark of document.querySelectorAll("svg.owner-spark")) {
          const box = spark.getBoundingClientRect();
          if (figures.some((cell) => overlap(box, cell))) count += 1;
        }
        // The sticky columns are fully opaque, so nothing shows through them.
        const seeThrough = [...document.querySelectorAll(".owner-table .owner-sticky")].filter(
          (cell) => {
            const style = getComputedStyle(cell);
            return !(
              style.backgroundImage.includes("gradient") &&
              style.backgroundColor === "rgb(255, 255, 255)"
            );
          },
        ).length;
        return count + seeThrough;
      });
      expect(hits).toBe(0);
    }
  });
}

test.describe("Sales round 5 with reduced motion", () => {
  test.use({ reducedMotion: "reduce", viewport: { width: 1280, height: 900 } });
  test("no module slide and no blink; the skeleton just fades", async ({ page }) => {
    await page.goto("/owner-sales");
    await expect(page.getByTestId("platform-compare")).toBeVisible();
    const moved = await page.evaluate(async () => {
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent?.trim() === "Zomato")
        ?.click();
      let seen = 0;
      for (let i = 0; i < 30; i += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        seen += document.querySelector("[data-flip='period']")?.getAnimations().length ?? 0;
      }
      return seen;
    });
    expect(moved).toBe(0);
  });
});
