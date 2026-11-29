import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { latestMenuWindows, resolvePaymentOutletIds } from "./owner-desk.js";
import { RestaurantAgentError } from "./restaurant-agent.js";

it("keeps each outlet and app on its own latest menu window", () => {
  const older = new Date("2026-11-09T00:00:00.000Z");
  const newer = new Date("2026-11-16T00:00:00.000Z");
  const windows = latestMenuWindows([
    { outletId: "north", platform: "zomato", periodEnd: newer },
    { outletId: "north", platform: "zomato", periodEnd: older },
    { outletId: "north", platform: "swiggy", periodEnd: older },
    { outletId: "south", platform: "zomato", periodEnd: older },
  ]);
  expect(windows).toEqual([
    { outletId: "north", platform: "zomato", periodEnd: newer },
    { outletId: "north", platform: "swiggy", periodEnd: older },
    { outletId: "south", platform: "zomato", periodEnd: older },
  ]);
});

it("keeps inactive outlets out of the default payments list and rejects an explicit inactive id", () => {
  const outlets = [
    { id: "north", active: true },
    { id: "south", active: true },
    { id: "closed", active: false },
  ];
  expect(resolvePaymentOutletIds(outlets, undefined)).toEqual(["north", "south"]);
  expect(resolvePaymentOutletIds(outlets, "south")).toEqual(["south"]);
  expect(() => resolvePaymentOutletIds(outlets, "closed")).toThrow(RestaurantAgentError);
  expect(() => resolvePaymentOutletIds(outlets, "unknown")).toThrow(RestaurantAgentError);
  try {
    resolvePaymentOutletIds(outlets, "closed");
  } catch (error) {
    expect((error as RestaurantAgentError).status).toBe(422);
    expect((error as RestaurantAgentError).code).toBe("unknown_outlet");
    expect((error as RestaurantAgentError).message).toBe("Outlet is not part of this restaurant.");
  }
  expect(resolvePaymentOutletIds([], undefined)).toEqual([]);
});

it("loads the 12-week window and earliest cycle per stream without an 80-row cap", () => {
  const source = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "owner-desk.ts"),
    "utf8",
  );
  const start = source.indexOf("export async function readPaymentsForMember");
  const end = source.indexOf("export async function", start + 1);
  const paymentsFn = source.slice(start, end === -1 ? undefined : end);
  expect(start).toBeGreaterThan(-1);
  expect(paymentsFn).toContain("windowFrom");
  expect(paymentsFn).toContain("MONEY_CHECK_WEEKS");
  expect(paymentsFn).toContain("earliestStored");
  expect(paymentsFn).toContain('distinct: ["outletId", "platform"]');
  expect(paymentsFn).not.toMatch(/take:\s*80\b/);
  expect(paymentsFn).not.toContain("lookbackFrom");
});
