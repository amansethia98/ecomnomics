import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import type { OverviewData } from "@rakazo/contracts";
import { signup } from "./helpers";

// The live Overview against a seeded test database (made-up restaurants only).
// The e2e harness switches the live page on for every restaurant.
const here = path.dirname(fileURLToPath(import.meta.url));

// The seed lays its payout weeks out by weekday, and on a Tuesday (India date) Zomato's week that
// has just been paid has no ad line, so Net Payout reads "Not in yet" with no estimate under it.
// Pin the seed to a Monday so the test checks the same thing on every day it runs.
const SEED_TODAY = "2026-12-14";

function seed(email: string, outlets: string) {
  const out = execFileSync(
    "pnpm",
    [
      "exec",
      "tsx",
      path.join(here, "fixtures/overview-live-seed-cli.ts"),
      `--email=${email}`,
      `--outlets=${outlets}`,
      `--today=${SEED_TODAY}`,
    ],
    { cwd: path.resolve(here, "../../.."), env: process.env, encoding: "utf8" },
  );
  return JSON.parse(out.trim().split("\n").at(-1) ?? "{}") as {
    restaurants: { outlets: number; restaurantId: string; outletIds: string[] }[];
  };
}

function rupees(paise: number | null): string {
  if (paise == null) return "—";
  const rounded = Math.round(paise / 100);
  return `${rounded < 0 ? "−" : ""}₹${Math.abs(rounded).toLocaleString("en-IN")}`;
}

test.describe("live owner overview", () => {
  test("shows seeded figures, refetches on filters, and fits at 1280 and 390", async ({ page }) => {
    test.setTimeout(240_000);
    const email = `overview-live-${Date.now()}@rakazo.test`;
    await signup(page, email, "password12", "Overview QA");
    const { restaurants } = seed(email, "3");
    const restaurant = restaurants[0];
    if (!restaurant) throw new Error("seed failed");

    await page.setViewportSize({ width: 1280, height: 900 });
    const first = page.waitForResponse((response) => response.url().includes("/overview?"));
    await page.goto(`/restaurants/${restaurant.restaurantId}/overview`);
    const data = (await (await first).json()) as OverviewData;
    expect(data.outlets).toHaveLength(4);
    await expect(page.getByTestId("owner-overview")).toBeVisible();
    const sales = data.cards.find((card) => card.key === "sales");
    await expect(page.locator("[data-card=sales] .v")).toHaveText(rupees(sales?.value ?? null));
    const net = data.cards.find((card) => card.key === "net_payout");
    expect(net?.empty).toBeUndefined();
    // The newest payout weeks have no payout file yet, so those days are estimated. Swiggy's net
    // payout does not pass the backtest, so the card reads "Not in yet" with the estimate under it.
    expect(net?.estimate?.state).toBe("not-in-yet");
    await expect(page.locator("[data-card=net_payout] .v")).toHaveText("Not in yet");
    // Both apps: each app's figure is rounded to the rupee first, then added (as on Payouts).
    const shownNet = data.platforms.reduce((sum, block) => {
      const parts = block.payoutEstimate?.current.net_payout;
      return parts ? sum + Math.round((parts.confirmed + parts.estimated) / 100) * 100 : sum;
    }, 0);
    await expect(page.locator("[data-card=net_payout] .ch")).toHaveText(
      `Estimated ≈ ${rupees(shownNet)}`,
    );
    // Swiggy is behind: the callout names each app's last daily-report day. The range stops on
    // Swiggy's day, so there is no "haven't come in yet" line. No demo figure appears.
    await page.getByTestId("callout-more").click();
    await expect(page.getByTestId("data-callout")).toContainText("later days are estimated");
    await expect(page.getByTestId("data-callout")).toContainText("Zomato daily reports to");
    await expect(page.getByTestId("data-callout")).not.toContainText("haven't come in yet");
    await expect(page.locator("body")).not.toContainText("₹1,77,713");

    // Range preset and compare: the page asks the API again.
    await page.getByRole("button", { name: "Filters" }).click();
    const last30 = page.waitForResponse((response) => response.url().includes("preset=last_30"));
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Last 30 days/ })
      .click();
    await last30;
    await page.getByRole("button", { name: "Filters" }).click();
    const compareOff = page.waitForResponse((response) => response.url().includes("compare=off"));
    await page.getByRole("dialog").getByLabel("Compare with last period").uncheck();
    await compareOff;
    await expect(page.locator("[data-compare-chip]")).toHaveCount(0);
    // Platform is filtered on screen, without another request.
    await page.getByRole("dialog").getByRole("button", { name: "Zomato", exact: true }).click();
    await expect(page.locator("body")).toContainText("Zomato only");
    await page.keyboard.press("Escape");

    // One outlet: the request names it and the label follows.
    const picker = page.getByTestId("outlet-picker-btn");
    await picker.click();
    const oneOutlet = page.waitForResponse((response) =>
      response.url().includes(`outletIds=${restaurant.outletIds[0]}`),
    );
    const menu = page.getByTestId("outlet-picker-menu");
    await menu.getByRole("button", { name: "Clear" }).click();
    await menu.locator(`[data-outlet-row="${restaurant.outletIds[0]}"] input`).check();
    await oneOutlet;
    await expect(picker).toContainText("Alpha Road");
    await page.keyboard.press("Escape");

    // Trends grains read the same daily points.
    await page.getByRole("button", { name: "Weekly" }).click();
    await page.getByRole("button", { name: "Monthly" }).click();
    await expect(page.locator(".panel .ps").last()).not.toBeEmpty();

    const overflow1280 = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow1280).toBe(false);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("owner-overview")).toBeVisible();
    const overflow390 = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow390).toBe(false);
  });
});
