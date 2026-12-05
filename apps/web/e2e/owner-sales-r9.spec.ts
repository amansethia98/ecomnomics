import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// Browser checks for the #58 final Sales pass, on the dev page with made-up figures only.

const press = (page: Page, name: string) =>
  page.evaluate((label) => {
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent?.trim() === label && button.offsetParent)
      ?.click();
  }, name);

for (const width of [1280, 390]) {
  test.describe(`Sales round 9 at ${width}px`, () => {
    const touch = width < 600;
    test.use({ hasTouch: touch, viewport: { width, height: touch ? 844 : 900 } });

    test("1 · a no-ads tip near the bottom never covers a figure or a label", async ({ page }) => {
      test.skip(!touch, "the r8b miss was on the phone, near the bottom");
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      await page.waitForTimeout(700);
      const dash = page.locator(".owner-dash-reason").first();
      await dash.scrollIntoViewIfNeeded();
      await dash.evaluate((el) => {
        const box = el.getBoundingClientRect();
        scrollBy(0, box.bottom - (innerHeight - 30));
      });
      await page.waitForTimeout(200);
      await dash.tap();
      await page.waitForTimeout(400);
      const covered = await page.evaluate(() => {
        const tip = document.querySelector("[data-testid='owner-tooltip']");
        if (!tip) return { missing: true, hits: [] as string[] };
        const box = tip.getBoundingClientRect();
        const hits: string[] = [];
        const walker = document.createTreeWalker(
          document.querySelector("[data-testid='sales-screen']") ?? document.body,
          NodeFilter.SHOW_TEXT,
        );
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const words = node.nodeValue?.trim() ?? "";
          if (!words || tip.contains(node)) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) {
            if (
              rect.width > 1 &&
              !(
                rect.right <= box.left ||
                rect.left >= box.right ||
                rect.bottom <= box.top ||
                rect.top >= box.bottom
              )
            ) {
              hits.push(words.slice(0, 24));
            }
          }
        }
        return { missing: false, side: tip.getAttribute("data-side"), hits: [...new Set(hits)] };
      });
      expect(covered.missing).toBe(false);
      expect(covered.hits).toEqual([]);
    });

    test("2 · the vs words have height and are visible in every comparison mode", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      await page.waitForTimeout(500);
      const select = page.getByRole("combobox").last();
      const options = await select.locator("option").allInnerTexts();
      const modes = options.filter((name) => name !== "No comparison");
      expect(modes.length).toBeGreaterThan(0);
      for (const mode of modes) {
        await select.selectOption({ label: mode });
        await page.waitForTimeout(400);
        const vs = page.locator("[data-testid='kpi-grid'] .owner-kpi-vs");
        expect(await vs.count(), mode).toBeGreaterThan(0);
        for (const one of await vs.all()) {
          await expect(one, mode).toBeVisible();
          const box = await one.boundingBox();
          expect(box && box.height, mode).toBeGreaterThan(0);
          expect(await one.innerText(), mode).toMatch(/^vs /);
        }
      }
    });

    test("3 · on release the legend figure rolls back to the latest", async ({ page }) => {
      test.skip(touch, "a mouse release is the desktop check");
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
      const during = await page.evaluate(() => {
        const value = document.querySelector("[data-testid='scrub-value']");
        return value?.getAnimations().length ?? 0;
      });
      expect(during).toBe(0);
      const held = await page
        .locator("[data-testid='scrub-value']")
        .first()
        .getAttribute("data-value");
      await page.mouse.move(box.x + box.width / 2, box.y - 120);
      const after = await page.evaluate(async () => {
        const counts: number[] = [];
        for (let i = 0; i < 20; i += 1) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const value = document.querySelector("[data-testid='scrub-value']");
          counts.push(
            (value?.shadowRoot?.getAnimations().length ?? 0) + (value?.getAnimations().length ?? 0),
          );
        }
        return {
          max: Math.max(...counts),
          latest: document.querySelector("[data-testid='scrub-value']")?.getAttribute("data-value"),
        };
      });
      expect(after.max).toBeGreaterThan(0);
      expect(after.latest).not.toBe(held);
    });
  });
}
