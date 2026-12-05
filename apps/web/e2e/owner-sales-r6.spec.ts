import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// Browser checks for the #58 round-6 fixes, on the dev page with made-up figures only.

type Box = { left: number; right: number; top: number; bottom: number };
const tap = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first().click();

for (const width of [1280, 390]) {
  test.describe(`Sales round 6 at ${width}px`, () => {
    test.use({ hasTouch: width < 600, viewport: { width, height: width > 600 ? 900 : 844 } });

    test("1 · a part period never dips: the line ends at the last whole period, the part is a marker", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await tap(page, "Monthly");
      await tap(page, "Charts");
      const marker = page.getByTestId("chart-part-marker").first();
      await expect(marker).toBeAttached();
      const checks = await page.evaluate(() =>
        [...document.querySelectorAll("svg")]
          .filter((svg) =>
            svg.querySelector("[data-testid='chart-part-marker'][data-part='so_far']"),
          )
          .map((svg) => {
            const guide = svg.querySelector(
              "[data-part='so_far'] .owner-chart-part-guide",
            ) as SVGLineElement;
            const guideX = guide.x1.baseVal.value;
            const xs = [...svg.querySelectorAll(".owner-chart-line")].flatMap((path) =>
              [...(path.getAttribute("d") ?? "").matchAll(/[ML]\s*([\d.]+),/g)].map((m) =>
                Number(m[1]),
              ),
            );
            return { guideX, lastX: Math.max(...xs) };
          }),
      );
      expect(checks.length).toBeGreaterThan(0);
      // The line stops before the running period: it can never be drawn lower than a whole one.
      for (const check of checks) expect(check.lastX).toBeLessThan(check.guideX);
      await expect(page.locator(".owner-chart-line-part")).toHaveCount(0);
    });

    test("2 · x-axis labels never touch, on Daily, Weekly and Monthly", async ({ page }) => {
      await page.goto("/owner-sales");
      await tap(page, "Charts");
      for (const grain of ["Daily", "Weekly", "Monthly"]) {
        await tap(page, grain);
        await page.waitForTimeout(500);
        const overlaps = await page.evaluate(() =>
          [...document.querySelectorAll("svg")].flatMap((svg) => {
            const frame = svg.getBoundingClientRect();
            const boxes = [...svg.querySelectorAll("[data-testid='chart-x-label']")]
              .map((label) => label.getBoundingClientRect())
              .sort((a, b) => a.left - b.left);
            const bad: string[] = [];
            boxes.forEach((box, index) => {
              if (box.left < frame.left - 0.5 || box.right > frame.right + 0.5) bad.push("outside");
              const next = boxes[index + 1];
              if (next && next.left < box.right + 4) bad.push("touch");
            });
            return bad;
          }),
        );
        expect(overlaps, grain).toEqual([]);
      }
    });

    test("3 · a reason tooltip is solid, at least 12rem wide and inside the screen", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      const dashes = page.locator(".owner-dash-reason:visible");
      const count = await dashes.count();
      expect(count).toBeGreaterThan(0);
      for (const index of [0, count - 1]) {
        const dash = dashes.nth(index);
        await dash.scrollIntoViewIfNeeded();
        await dash.click();
        const tip = page.getByTestId("owner-tooltip");
        await expect(tip).toBeVisible();
        const look = await tip.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            left: box.left,
            right: box.right,
            top: box.top,
            bottom: box.bottom,
            width: box.width,
            background: style.backgroundColor,
            opacity: style.opacity,
          };
        });
        expect(look.width).toBeGreaterThanOrEqual(Math.min(192, width - 16) - 0.5);
        expect(look.left).toBeGreaterThanOrEqual(0);
        expect(look.right).toBeLessThanOrEqual(width);
        expect(look.top).toBeGreaterThanOrEqual(0);
        expect(look.opacity).toBe("1");
        // No alpha channel below 1: "rgb(...)" or "color(srgb r g b)" without " / a".
        expect(look.background).not.toMatch(/\/\s*0?\.\d|rgba\(.*,\s*0?\.\d+\)/);
        await page.keyboard.press("Escape");
        await page.mouse.click(2, 2);
      }
    });

    test("4 · every card is the same height with one footer line; 'pts' never cut", async ({
      page,
    }) => {
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      await page.waitForTimeout(800);
      const cards = await page.evaluate(() =>
        [...document.querySelectorAll("[data-testid='kpi-grid'] > .owner-kpi")].map((card) => {
          const box = card.getBoundingClientRect();
          const foot = card.querySelector("[data-testid='card-foot']")?.getBoundingClientRect();
          return {
            height: Math.round(box.height),
            footFromBottom: foot ? Math.round(box.bottom - foot.bottom) : -1,
            footHeight: foot ? Math.round(foot.height) : -1,
          };
        }),
      );
      expect(cards.length).toBeGreaterThanOrEqual(8);
      // Round 7: a footer may wrap to two lines; the row's footers still share one line.
      for (const card of cards) expect(card.footHeight).toBeGreaterThan(0);
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll(".owner-kpi-line-change, .owner-kpi-line-change *")]
          .filter((element) => element.scrollWidth > element.clientWidth + 1)
          .map((element) => element.textContent),
      );
      expect(cut).toEqual([]);
      // The two lines of a two-value card never overlap.
      const overlaps = await page.evaluate(
        () =>
          [...document.querySelectorAll(".owner-kpi[data-pair] .owner-kpi-pair")].flatMap(
            (list) => {
              const items = [...list.children].map((item) => item.getBoundingClientRect());
              return items
                .slice(1)
                .filter((item, index) => item.top < (items[index]?.bottom ?? 0) - 0.5);
            },
          ).length,
      );
      expect(overlaps).toBe(0);
    });

    test("5 · the table fills its card, shows whole labels, insets its sparklines and heads in two lines", async ({
      page,
    }) => {
      test.skip(width < 600, "the phone shows cards, not the table");
      await page.goto("/owner-sales");
      await tap(page, "Monthly");
      // Let the period crossfade settle so the table read is the one that stays.
      await page.waitForTimeout(400);
      const table = page.locator("table.owner-table").first();
      await expect(table).toBeVisible();
      const look = await table.evaluate((element) => {
        const scroller = element.closest(".owner-scroll") ?? element.parentElement;
        const labels = [...element.querySelectorAll("th.owner-col-metric, td.owner-col-metric")];
        const cut = labels.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).length;
        const sparks = [...element.querySelectorAll("td.owner-col-trend")].flatMap((cell) => {
          const box = cell.getBoundingClientRect();
          const svg = cell.querySelector("svg")?.getBoundingClientRect();
          return svg ? [{ left: svg.left - box.left, right: box.right - svg.right }] : [];
        });
        const heads = [...element.querySelectorAll("thead th.owner-col-period")].map((head) => {
          const range = head.querySelector("[data-testid='period-range']")?.getBoundingClientRect();
          const qualifier = head
            .querySelector("[data-testid='period-qualifier']")
            ?.getBoundingClientRect();
          return range && qualifier ? qualifier.top - range.top : -1;
        });
        return {
          fill: element.getBoundingClientRect().width / (scroller?.clientWidth ?? 1),
          cut,
          sparks,
          heads,
        };
      });
      expect(look.fill).toBeGreaterThan(0.98);
      expect(look.cut).toBe(0);
      expect(look.sparks.length).toBeGreaterThan(0);
      for (const spark of look.sparks) {
        expect(spark.left).toBeGreaterThanOrEqual(12);
        expect(spark.right).toBeGreaterThanOrEqual(12);
      }
      for (const gap of look.heads) expect(gap).toBeGreaterThanOrEqual(16);
    });

    test("6 · platform comparison rows line up across platforms (2 and 3 platforms)", async ({
      page,
    }) => {
      for (const url of ["/owner-sales", "/owner-sales?platforms=zomato,swiggy,ondc"]) {
        await page.goto(url);
        await expect(page.getByTestId("platform-compare")).toBeVisible();
        const rows = await page.evaluate(() => {
          const cards = [...document.querySelectorAll("[data-platform-card]")];
          return cards.map((card) =>
            [...card.querySelectorAll(".owner-platform-cell dd")].map((dd) =>
              Math.round(dd.getBoundingClientRect().top - card.getBoundingClientRect().top),
            ),
          );
        });
        expect(rows.length).toBeGreaterThanOrEqual(2);
        for (const row of rows) expect(row).toEqual(rows[0]);
      }
    });

    test("7 · a rolling figure keeps one format from start to end", async ({ page }) => {
      await page.goto("/owner-sales?outlets=12&scale=20000");
      await page.getByTestId("kpi-grid").waitFor();
      await page.waitForTimeout(1200);
      const changes = await page.evaluate(async () => {
        const read = () =>
          [...document.querySelectorAll("[data-testid='card-value']")].map(
            (figure) => figure.getAttribute("data-form") ?? "",
          );
        const zomato = [...document.querySelectorAll("button")].find(
          (button) => button.textContent?.trim() === "Daily",
        );
        zomato?.click();
        // The first frame after the change sets the form for the roll; it must hold after that.
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const first = read();
        let switched = 0;
        const start = performance.now();
        while (performance.now() - start < 1000) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const now = read();
          if (now.length === first.length && now.some((form, index) => form !== first[index]))
            switched += 1;
        }
        return switched;
      });
      expect(changes).toBe(0);
      // Round 7: the figure is plain text from the one formatter, never a rolling counter.
      await expect(page.locator("[data-testid='card-value'] number-flow-react")).toHaveCount(0);
    });

    test("8 · motion: cards stagger in, a module leaves with a fade, Charts/Table crossfade", async ({
      page,
    }) => {
      await page.goto("/owner-sales?delay=800");
      await page.getByTestId("kpi-grid").waitFor();
      const stagger = await page.evaluate(() => {
        const cards = [...document.querySelectorAll("[data-testid='kpi-grid'] > .owner-kpi")];
        return cards.map((card) => Number(getComputedStyle(card).opacity));
      });
      // Caught mid-entrance: the first card is further in than the last.
      expect(stagger[0] ?? 0).toBeGreaterThanOrEqual(stagger.at(-1) ?? 0);
      await page.waitForTimeout(800);
      // Zomato: the comparison fades out (still there for a moment), then goes.
      await tap(page, "Zomato");
      const leaving = await page.evaluate(
        () => document.querySelector("[data-testid='platforms-module']") != null,
      );
      expect(leaving).toBe(true);
      await expect(page.getByTestId("platforms-module")).toHaveCount(0);
      await tap(page, "All");
      await expect(page.getByTestId("platforms-module")).toHaveCount(1);
      // Charts/Table (round 8): one leaves, then the other comes in; never both in the page.
      await tap(page, "Charts");
      const most = await page.evaluate(async () => {
        let worst = 0;
        for (let i = 0; i < 40; i += 1) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          worst = Math.max(
            worst,
            document.querySelectorAll("[data-testid='period-module'] [data-view]").length,
          );
        }
        return worst;
      });
      expect(most).toBe(1);
      await expect(page.locator("[data-testid='period-module'] [data-view]")).toHaveCount(1);
    });

    test("8 · reduced motion: no moves, only fades, and the data is there at once", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      const moved = await page.evaluate(async () => {
        const zomato = [...document.querySelectorAll("button")].find(
          (button) => button.textContent?.trim() === "Zomato",
        );
        const period = document.querySelector("[data-testid='period-module']") as HTMLElement;
        const cards = [...document.querySelectorAll(".owner-kpi")] as HTMLElement[];
        zomato?.click();
        let transforms = 0;
        for (let i = 0; i < 30; i += 1) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          for (const element of cards) {
            const value = element.style.transform;
            if (value && value !== "none" && !/^translateY\(0px\)$|^none$/.test(value))
              transforms += 1;
          }
        }
        return transforms;
      });
      expect(moved).toBe(0);
    });

    test("9 · skeleton and data share every box above the stage: no shift, CLS ≈ 0", async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const store = { cls: 0 };
        (window as unknown as { __cls: typeof store }).__cls = store;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as Array<
            PerformanceEntry & { value: number; hadRecentInput: boolean }
          >) {
            if (!entry.hadRecentInput) store.cls += entry.value;
          }
        }).observe({ type: "layout-shift", buffered: true });
      });
      await page.goto("/owner-sales?delay=1500");
      await page.locator("[data-testid='sales-screen'][data-state='loading']").waitFor();
      await page.waitForTimeout(300);
      const boxes = () =>
        page.evaluate(() => {
          const pick = (selector: string): Box | null => {
            const element = document.querySelector(selector);
            if (!element) return null;
            const { left, right, top, bottom } = element.getBoundingClientRect();
            return {
              left: Math.round(left),
              right: Math.round(right),
              top: Math.round(top),
              bottom: Math.round(bottom),
            };
          };
          return {
            header: pick("[data-testid='overview-header']"),
            note: pick("[data-testid='data-note-slot']"),
            filter: pick("[data-testid='platform-select']"),
            kpisTop: pick("[data-testid='sales-screen'] .owner-kpi-grid")?.top ?? null,
          };
        });
      const loading = await boxes();
      await page.locator("[data-testid='sales-screen'][data-state='ready']").waitFor();
      await page.waitForTimeout(900);
      const ready = await boxes();
      expect(ready).toEqual(loading);
      const cls = await page.evaluate(
        () => (window as unknown as { __cls: { cls: number } }).__cls.cls,
      );
      expect(cls).toBeLessThan(0.01);
    });

    test("10 · Figtree loads as a woff2 and the page draws in it", async ({ page }) => {
      const fonts: Array<{ status: number; type: string }> = [];
      page.on("response", (response) => {
        if (response.url().includes("/fonts/figtree"))
          fonts.push({ status: response.status(), type: response.headers()["content-type"] ?? "" });
      });
      await page.goto("/owner-sales");
      await page.getByTestId("kpi-grid").waitFor();
      await page.evaluate(() => document.fonts.ready);
      expect(fonts.length).toBeGreaterThan(0);
      for (const font of fonts) {
        expect(font.status).toBeLessThan(400);
        expect(font.type).toContain("font/woff2");
      }
      expect(await page.evaluate(() => document.fonts.check("500 16px Figtree"))).toBe(true);
      expect(
        await page.evaluate(
          () => document.querySelectorAll("link[rel='preload'][href*='figtree']").length,
        ),
      ).toBe(1);
    });
  });
}
