import { describe, expect, it } from "vitest";
import { ownerMetricLoadKeys } from "./owner-metrics-assemble.js";

describe("ownerMetricLoadKeys", () => {
  it("drops offline time even when a client asks for it, and keeps lunch orders", () => {
    const keys = ownerMetricLoadKeys(["offline_time_hours", "lunch_orders"]);
    expect(keys).not.toContain("offline_time_hours");
    expect(keys).toContain("lunch_orders");
    expect(keys).toContain("lag_banner");
  });
});
