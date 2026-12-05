import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// Chart scrubbing (round 7) on the dev page, made-up figures only.

async function openCharts(page: Page) {
  await page.goto("/owner-sales");
  await page.getByRole("button", { name: "Charts", exact: true }).first().click();
  const chart = page.locator("[data-view='charts'] svg.owner-chart").first();
  await chart.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  return chart;
}

test.describe("scrub at 1280px", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("a pointer scrubs: crosshair 1:1, dots, period label and live legend, reset on leave", async ({
    page,
  }) => {
    const chart = await openCharts(page);
    const box = await chart.boundingBox();
    if (!box) throw new Error("no chart");
    const figure = chart.locator("xpath=ancestor::figure[1]");
    const value = figure.locator("[data-testid='scrub-value']").first();
    const latest = await value.getAttribute("data-value");
    expect(latest).toMatch(/\d/);
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.3, y);
    const label = figure.locator("[data-testid='chart-scrub-label']");
    await expect(label).toBeVisible();
    await expect(figure.locator("[data-testid='chart-scrub-dot']").first()).toBeVisible();
    // The crosshair sits under the pointer, to the pixel.
    const crossAt = async () =>
      figure.locator("[data-testid='chart-crosshair'] line").evaluate((line) => {
        const r = line.getBoundingClientRect();
        return r.left + r.width / 2;
      });
    for (const share of [0.31, 0.45, 0.62]) {
      const px = box.x + box.width * share;
      await page.mouse.move(px, y);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      expect(Math.abs((await crossAt()) - px)).toBeLessThanOrEqual(1.5);
    }
    // The first period's figure is not the latest one in the made-up figures.
    await page.mouse.move(box.x + box.width * 0.12, y);
    await expect(value).not.toHaveAttribute("data-value", latest ?? "");
    await page.mouse.move(box.x + box.width / 2, box.y - 200);
    await expect(label).toHaveCount(0);
    await expect(value).toHaveAttribute("data-value", latest ?? "");
  });
});

test.describe("scrub at 390px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  async function drag(page: Page, from: [number, number], to: [number, number]) {
    const cdp = await page.context().newCDPSession(page);
    const point = ([x, y]: [number, number]) => [{ x, y }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from) });
    const steps = 12;
    for (let i = 1; i <= steps; i += 1) {
      const at: [number, number] = [
        from[0] + ((to[0] - from[0]) * i) / steps,
        from[1] + ((to[1] - from[1]) * i) / steps,
      ];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(at) });
    }
    return {
      end: () => cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
    };
  }

  test("a sideways drag scrubs and the page stays; an upward drag scrolls; one tick per new point", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as { __ticks: number[] }).__ticks = [];
      Object.defineProperty(navigator, "vibrate", {
        configurable: true,
        value: (ms: number) => {
          (window as unknown as { __ticks: number[] }).__ticks.push(ms);
          return true;
        },
      });
    });
    const chart = await openCharts(page);
    const box = await chart.boundingBox();
    if (!box) throw new Error("no chart");
    const figure = chart.locator("xpath=ancestor::figure[1]");
    const y = box.y + box.height / 2;
    const before = await page.evaluate(() => window.scrollY);
    const sideways = await drag(page, [box.x + 30, y], [box.x + box.width - 20, y + 4]);
    await expect(figure.locator("[data-testid='chart-scrub-label']")).toBeVisible();
    const seen = await page.evaluate(() => ({
      scroll: window.scrollY,
      ticks: (window as unknown as { __ticks: number[] }).__ticks,
    }));
    expect(Math.abs(seen.scroll - before)).toBeLessThanOrEqual(1);
    expect(seen.ticks.length).toBeGreaterThan(1);
    expect(seen.ticks.every((ms) => ms === 5)).toBe(true);
    // One tick per period crossed, never more than the periods on the chart.
    const periods = await chart.evaluate(
      (svg) =>
        Number(svg.closest("[data-testid='chart-scrub']")?.getAttribute("aria-valuemax")) + 1,
    );
    expect(seen.ticks.length).toBeLessThanOrEqual(periods);
    await sideways.end();
    await expect(figure.locator("[data-testid='chart-scrub-label']")).toHaveCount(0);
    const up = await drag(
      page,
      [box.x + box.width / 2, y + 60],
      [box.x + box.width / 2 + 2, y - 140],
    );
    await up.end();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 40);
  });
});
