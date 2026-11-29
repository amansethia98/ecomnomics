import { describe, expect, it } from "vitest";
import { utrLast4 } from "./utr-last4.js";

describe("utrLast4", () => {
  it("keeps the last four of a made-up bank reference and never the full value", () => {
    expect(utrLast4("TESTUTRAA000201")).toBe("0201");
    expect(utrLast4("SBIN12AB345678C9")).toBe("78C9");
    expect(utrLast4("IMPS-0000-9999-A8K3")).toBe("A8K3");
    expect(utrLast4("0201")).toBe("0201");
    expect(utrLast4("A9K3")).toBe("A9K3");
  });

  it("does not store page words such as down, or last-four of Breakdown/Download", () => {
    expect(utrLast4("down")).toBeNull();
    expect(utrLast4("DOWN")).toBeNull();
    expect(utrLast4("Breakdown")).toBeNull();
    expect(utrLast4("Download")).toBeNull();
    expect(utrLast4("paid")).toBeNull();
    expect(utrLast4("pending")).toBeNull();
    expect(utrLast4("settled")).toBeNull();
    expect(utrLast4("ABCD")).toBeNull();
    const shortLabel = "UTR";
    expect(utrLast4(shortLabel)).toBeNull();
  });

  it("picks a real reference sitting next to a page label", () => {
    expect(utrLast4("Bank reference TESTUTRAA000201")).toBe("0201");
    expect(utrLast4("Breakdown TESTUTRBB000199")).toBe("0199");
  });

  it("returns null for empty or short values", () => {
    expect(utrLast4("")).toBeNull();
    expect(utrLast4("A12")).toBeNull();
    expect(utrLast4("---")).toBeNull();
  });
});
