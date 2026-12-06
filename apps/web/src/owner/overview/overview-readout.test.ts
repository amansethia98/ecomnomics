import { expect, it } from "vitest";
import { bucketTitle, formatChartValue, readoutText, scrubLabelText } from "./overview-readout";

it("titles a part week with the data end, not the coming Sunday", () => {
  const title = bucketTitle({
    start: "2026-11-30",
    end: "2026-12-01",
    part: "week",
    withYear: false,
  });
  expect(title).toBe("30 Nov – 1 Dec (part week)");
  expect(title).not.toMatch(/6 Dec/);
});

it("titles a so-far month with the dates through the data end", () => {
  const title = bucketTitle({
    start: "2026-12-01",
    end: "2026-12-01",
    part: "month",
    withYear: false,
  });
  expect(title).toBe("1 Dec (part month)");
  expect(title).not.toMatch(/31 Dec/);
});

it("titles a whole day and a whole week plainly, and adds the year when asked", () => {
  expect(
    bucketTitle({ start: "2026-11-24", end: "2026-11-24", part: false, withYear: false }),
  ).toBe("24 Nov");
  expect(
    bucketTitle({ start: "2026-11-23", end: "2026-11-29", part: false, withYear: false }),
  ).toBe("23 – 29 Nov");
  expect(
    bucketTitle({ start: "2026-11-24", end: "2026-11-24", part: false, withYear: true }),
  ).toMatch(/2026/);
  expect(
    scrubLabelText({
      start: "2026-11-24",
      end: "2026-11-24",
      part: false,
      withYear: false,
      grain: "day",
    }),
  ).toBe("24 Nov");
});

it("formats figures for the legend and the reader", () => {
  expect(formatChartValue(null, "sales")).toBe("—");
  expect(formatChartValue(1561, "orders")).toBe("1,561");
  expect(formatChartValue(420.5, "aov")).toBe("₹421");
  expect(
    readoutText({
      title: "24 Nov",
      rows: [
        { name: "Zomato", value: "₹899" },
        { name: "Swiggy", value: "₹662" },
      ],
    }),
  ).toBe("24 Nov. Zomato ₹899. Swiggy ₹662");
});
