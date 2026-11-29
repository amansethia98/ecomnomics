import { describe, expect, it } from "vitest";
import {
  isZomatoComplaintCancellationLine,
  isZomatoOtherOrderLevelDeductionsLine,
  ORDER_ATTRIBUTION,
  SWIGGY_CHANNELS_IN_RESTAURANT_TOTAL,
  swiggyChannelCategory,
} from "./payout-rules.js";

describe("locked payout rules (item I)", () => {
  it("locks Q29 to the placed day (Order Date)", () => {
    expect(ORDER_ATTRIBUTION).toBe("order_date");
  });

  it("treats Zomato complaint and cancellation lines as the deduction, not Other order level deductions", () => {
    expect(isZomatoComplaintCancellationLine("Customer Compensation/Recoupment")).toBe(true);
    expect(isZomatoComplaintCancellationLine("Customer Complaints & Cancellation Charges")).toBe(
      true,
    );
    expect(isZomatoComplaintCancellationLine("Complaint & Cancellation Charges")).toBe(true);
    expect(isZomatoOtherOrderLevelDeductionsLine("D Other order level deductions")).toBe(true);
    expect(isZomatoComplaintCancellationLine("D Other order level deductions")).toBe(false);
    expect(isZomatoComplaintCancellationLine("Rejection penalty")).toBe(false);
    expect(isZomatoComplaintCancellationLine("Promo recovery")).toBe(false);
  });

  it("keeps Toing and train inside the restaurant Swiggy total", () => {
    expect(swiggyChannelCategory("Toing")).toBe("Toing");
    expect(swiggyChannelCategory("TOING")).toBe("Toing");
    expect(swiggyChannelCategory("Train order")).toBe("TRAIN_ORDER");
    expect(SWIGGY_CHANNELS_IN_RESTAURANT_TOTAL).toContain("Toing");
    expect(SWIGGY_CHANNELS_IN_RESTAURANT_TOTAL).toContain("TRAIN_ORDER");
  });
});
