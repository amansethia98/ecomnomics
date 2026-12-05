import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// Browser checks for the #58 round-7 fixes, on the dev page with made-up figures only.

const tap = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first().click();

for (const width of [1280, 390]) {
  test.describe(`Sales round 7 at ${width}px`, () => {
    test.use({ hasTouch: width < 600, viewport: { width, height: width > 600 ? 900 : 844 } });

    test("1 · Zomato then All: the comparison and the block below never overlap, at any frame", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await expect(page.getByTestId("platform-compare")).toBeVisible();
      const overlap = await page.evaluate(async () => {
        const click = (name: string) =>
          [...document.querySelectorAll("button")]
            .find((button) => button.textContent?.trim() === name)
            ?.click();
        const period = document.querySelector("[data-testid='period-module']") as HTMLElement;
        let worst = Number.NEGATIVE_INFINITY;
        const watch = async () => {
          for (let i = 0; i < 45; i += 1) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const module = document.querySelector("[data-testid='platforms-module']");
            if (!module) continue;
            worst = Math.max(
              worst,
              module.getBoundingClientRect().bottom - period.getBoundingClientRect().top,
            );
          }
        };
        click("Zomato");
        await watch();
        click("All");
        await watch();
        return worst;
      });
      expect(overlap).toBeLessThanOrEqual(0.5);
      await expect(page.getByTestId("platforms-module")).toHaveCount(1);
    });

    test("2 · on Zomato the figures are Zomato's on the very next frame", async ({ page }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      const seen = await page.evaluate(async () => {
        const read = () =>
          document.querySelector("[data-metric='delivered_orders'] [data-testid='card-value']")
            ?.textContent ?? "";
        const before = read();
        [...document.querySelectorAll("button")]
          .find((button) => button.textContent?.trim() === "Zomato")
          ?.click();
        const texts: string[] = [];
        for (let i = 0; i < 20; i += 1) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          texts.push(read());
        }
        return { before, texts };
      });
      const last = seen.texts.at(-1);
      expect(last).not.toBe(seen.before);
      // Once the new figure shows it never goes back, and nothing in between is drawn.
      const first = seen.texts.findIndex((text) => text !== seen.before);
      expect(seen.texts.slice(first).every((text) => text === last)).toBe(true);
    });

    test("5 · footers are never cut, and a row of cards shares one height and footer line", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      const rows = await page.evaluate(() => {
        const byRow = new Map<number, Array<{ h: number; foot: number; cut: boolean }>>();
        for (const card of document.querySelectorAll("[data-testid='kpi-grid'] > .owner-kpi")) {
          const box = card.getBoundingClientRect();
          const foot = card.querySelector("[data-testid='card-foot']") as HTMLElement;
          const list = byRow.get(Math.round(box.top)) ?? [];
          list.push({
            h: Math.round(box.height),
            foot: Math.round(foot.getBoundingClientRect().bottom),
            cut: foot.scrollWidth > foot.clientWidth + 1 || /…$/.test(foot.textContent ?? ""),
          });
          byRow.set(Math.round(box.top), list);
        }
        return [...byRow.values()];
      });
      for (const row of rows) {
        expect(new Set(row.map((card) => card.h)).size).toBe(1);
        expect(new Set(row.map((card) => card.foot)).size).toBe(1);
        for (const card of row) expect(card.cut).toBe(false);
      }
    });

    test("10 · Charts/Table keeps the page still and charts are drawn at once", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      const section = page.getByTestId("period-module");
      await section.evaluate((element) => element.scrollIntoView({ block: "start" }));
      await page.waitForTimeout(300);
      const before = await section.evaluate((element) => element.getBoundingClientRect().top);
      await tap(page, "Charts");
      // Round 8: the table leaves first, then the chart comes in already drawn, with no wipe.
      await page.locator("[data-view='charts'] .owner-chart-line").first().waitFor();
      const drawn = await page.evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const path = document.querySelector("[data-view='charts'] .owner-chart-line");
        return path ? path.getBoundingClientRect().width : 0;
      });
      expect(drawn).toBeGreaterThan(20);
      await page.waitForTimeout(700);
      const after = await section.evaluate((element) => element.getBoundingClientRect().top);
      expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
      await tap(page, "Table");
      await page.waitForTimeout(700);
      const back = await section.evaluate((element) => element.getBoundingClientRect().top);
      expect(Math.abs(back - before)).toBeLessThanOrEqual(1);
    });

    test("13 and 14 · the first paint and the snapshot wait use the screen's own boxes", async ({
      page,
    }) => {
      const boxes = (selectors: string[]) =>
        page.evaluate(
          (list) =>
            list.map((selector) => {
              const box = document.querySelector(selector)?.getBoundingClientRect();
              return box ? [Math.round(box.top), Math.round(box.height)] : null;
            }),
          selectors,
        );
      await page.route(/\/src\/main\.tsx/, () => undefined);
      await page.goto("/owner-sales?outlets=1", { waitUntil: "commit" });
      await page.locator(".boot").waitFor();
      const boot = await boxes([
        ".boot-header",
        ".boot-note",
        ".boot-filter",
        ".boot-grid .boot-card",
      ]);
      await page.unroute(/\/src\/main\.tsx/);
      // The snapshot never answers here: the page stays in its loading state.
      await page.route("http://snapshot.local/**", () => undefined);
      await page.goto("/owner-sales?snapshot=http://snapshot.local/bundle.json");
      await page.locator("[data-testid='sales-screen'][data-state='loading']").waitFor();
      const loading = await boxes([
        "[data-testid='overview-header']",
        "[data-testid='data-note-slot']",
        "section.owner-filter",
        ".owner-kpi",
      ]);
      expect(boot).toEqual(loading);
      await expect(page.getByTestId("owner-loading-bot")).toBeVisible();
    });
  });
}
