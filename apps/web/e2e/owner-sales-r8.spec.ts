import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// Browser checks for the #58 round-8 fixes, on the dev page with made-up figures only.

const press = (page: Page, name: string) =>
  page.evaluate((label) => {
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent?.trim() === label && button.offsetParent)
      ?.click();
  }, name);

for (const width of [1280, 390]) {
  test.describe(`Sales round 8 at ${width}px`, () => {
    const touch = width < 600;
    test.use({ hasTouch: touch, viewport: { width, height: touch ? 844 : 900 } });

    test("1 and 2 · the first card never moves from boot to skeleton to figures", async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const seen = new Set<string>();
        (window as unknown as { __cards: Set<string> }).__cards = seen;
        const tick = () => {
          const card = document.querySelector(".boot-grid .boot-card, .owner-kpi");
          if (card) {
            const box = card.getBoundingClientRect();
            seen.add(`${Math.round(box.left)},${Math.round(box.top)}`);
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      await page.goto("/owner-sales?frame=app&delay=900&outlets=1");
      await page.locator("[data-testid='sales-screen'][data-state='ready']").waitFor();
      await page.waitForTimeout(600);
      const seen = await page.evaluate(() => [
        ...(window as unknown as { __cards: Set<string> }).__cards,
      ]);
      expect(seen, JSON.stringify(seen)).toHaveLength(1);
    });

    test("3 and 4 · a mouse scrub sets the figure at once and pulses, never vibrates", async ({
      page,
    }) => {
      test.skip(touch, "a mouse scrub is a desktop check");
      await page.addInitScript(() => {
        (window as unknown as { __vib: number }).__vib = 0;
        Object.defineProperty(navigator, "vibrate", {
          value: () => {
            (window as unknown as { __vib: number }).__vib += 1;
            return true;
          },
          configurable: true,
        });
      });
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      await press(page, "Charts");
      const chart = page.locator("[data-view='charts'] svg.owner-chart").first();
      await chart.scrollIntoViewIfNeeded();
      const box = await chart.boundingBox();
      if (!box) throw new Error("no chart");
      for (let i = 0; i <= 16; i += 1) {
        await page.mouse.move(box.x + 20 + ((box.width - 40) * i) / 16, box.y + box.height / 2);
        await page.waitForTimeout(16);
      }
      const rolling = await page.evaluate(() => {
        const value = document.querySelector("[data-testid='scrub-value']");
        const animations = (el: Element | ShadowRoot | null | undefined) =>
          el ? el.getAnimations().length : 0;
        return animations(value) + animations(value?.shadowRoot);
      });
      expect(rolling).toBe(0);
      expect(await page.evaluate(() => (window as unknown as { __vib: number }).__vib)).toBe(0);
      await expect(page.locator("[data-pulse='true']").first()).toBeVisible();
    });

    test("6 · no figure is written with K or L", async ({ page }) => {
      await page.goto("/owner-sales?platforms=zomato,swiggy,ondc");
      await page.getByTestId("kpi-grid").waitFor();
      for (const view of ["Charts", "Table"]) {
        await press(page, view);
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => document.body.innerText)).not.toMatch(
          /₹\s?[\d.,]+\s?[KkLl]\b/,
        );
      }
    });

    test("7 · the table fits, or starts at its left edge with nothing hidden", async ({ page }) => {
      test.skip(touch, "the phone table is its own layout");
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      await press(page, "Table");
      await page.waitForTimeout(700);
      const state = await page.evaluate(() => {
        const scroller = [...document.querySelectorAll<HTMLElement>(".owner-scroll")].find((e) =>
          e.querySelector("table"),
        );
        if (!scroller) return { left: 0, hidden: 0 };
        const edge = [
          ...scroller.querySelectorAll("thead th.owner-col-trend"),
        ][0]?.getBoundingClientRect();
        const first = [
          ...scroller.querySelectorAll("thead th.owner-col-period"),
        ][0]?.getBoundingClientRect();
        return {
          left: scroller.scrollLeft,
          hidden: edge && first ? Math.max(0, edge.right - first.left) : 0,
        };
      });
      expect(state.left).toBe(0);
      expect(state.hidden).toBeLessThanOrEqual(0.5);
    });

    test("9 · Charts and Table never show text at the same time, at any frame", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      for (const to of ["Charts", "Table", "Charts"]) {
        const both = await page.evaluate(async (label) => {
          const opacity = (view: string) => {
            const element = document.querySelector(`[data-view='${view}']`);
            let value = 1;
            for (let node = element; node && node !== document.body; node = node.parentElement) {
              value *= Number(getComputedStyle(node).opacity);
            }
            return element ? value : 0;
          };
          [...document.querySelectorAll("button")]
            .find((button) => button.textContent?.trim() === label && button.offsetParent)
            ?.click();
          let worst = 0;
          for (let i = 0; i < 50; i += 1) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            worst = Math.max(worst, Math.min(opacity("charts"), opacity("table")));
          }
          return worst;
        }, to);
        expect(both).toBeLessThan(0.05);
        await page.waitForTimeout(300);
      }
    });

    test("10 · the footer sits on the bottom of every card in its row", async ({ page }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      await page.waitForTimeout(600);
      const rows = await page.evaluate(() => {
        const byRow = new Map<number, number[]>();
        for (const card of document.querySelectorAll("[data-testid='kpi-grid'] > .owner-kpi")) {
          const foot = card.querySelector("[data-testid='card-foot']")?.getBoundingClientRect();
          if (!foot) continue;
          const key = Math.round(card.getBoundingClientRect().top);
          byRow.set(key, [
            ...(byRow.get(key) ?? []),
            Math.round(card.getBoundingClientRect().bottom - foot.bottom),
          ]);
        }
        return [...byRow.values()];
      });
      for (const gaps of rows) expect(new Set(gaps).size).toBe(1);
    });
  });
}
