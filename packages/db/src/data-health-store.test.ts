import { describe, expect, it } from "vitest";
import type { DataHealthRecord, DataHealthWriter } from "./data-health-store.js";
import { fillMissingDays, recordClampedDays, recordStoredDays } from "./data-health-store.js";

function memoryWriter(): DataHealthWriter & { rows: Map<string, DataHealthRecord> } {
  const rows = new Map<string, DataHealthRecord>();
  const key = (outletId: string, platform: string, date: string) =>
    `${outletId}|${platform}|${date}`;
  return {
    rows,
    async get(outletId, platform, date) {
      return rows.get(key(outletId, platform, date)) ?? null;
    },
    async upsert(record) {
      rows.set(key(record.outletId, record.platform, record.date), record);
    },
  };
}

const scope = {
  restaurantId: "r1",
  spaceId: "s1",
  outletId: "o1",
  platform: "swiggy" as const,
};

describe("data-health store", () => {
  it("marks a first store fresh and a later file restated", async () => {
    const writer = memoryWriter();
    const first = await recordStoredDays(
      writer,
      scope,
      ["2026-11-22"],
      "f1",
      "2026-11-23T05:30:00+05:30",
      "2026-11-29",
    );
    expect(first[0]).toMatchObject({ status: "fresh", fetchId: "f1", lagBanner: false });
    const second = await recordStoredDays(
      writer,
      scope,
      ["2026-11-22"],
      "f2",
      "2026-11-29T05:30:00+05:30",
      "2026-11-29",
    );
    expect(second[0]).toMatchObject({
      status: "restated",
      fetchId: "f2",
      previousFetchId: "f1",
    });
  });

  it("records the 22-27 Nov Swiggy clamp as late, not missing and not zero", async () => {
    const writer = memoryWriter();
    await recordStoredDays(
      writer,
      scope,
      ["2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"],
      "f-night",
      "2026-11-29T05:30:00+05:30",
      "2026-11-29",
    );
    const late = await recordClampedDays(
      writer,
      scope,
      "2026-11-22",
      "2026-11-29",
      "2026-11-28",
      "2026-11-29",
    );
    expect(late.map((row) => row.date)).toEqual(["2026-11-28"]);
    expect(late[0]).toMatchObject({ status: "late", lagBanner: true });
    expect(writer.rows.get("o1|swiggy|2026-11-27")?.status).toBe("fresh");
  });

  it("fills an older unstored day as missing and leaves stored days alone", async () => {
    const writer = memoryWriter();
    await recordStoredDays(
      writer,
      { ...scope, platform: "zomato" },
      ["2026-11-11"],
      "f1",
      "t",
      "2026-11-29",
    );
    const filled = await fillMissingDays(
      writer,
      { ...scope, platform: "zomato" },
      ["2026-11-10", "2026-11-11"],
      "2026-11-29",
    );
    expect(filled.map((row) => [row.date, row.status])).toEqual([["2026-11-10", "missing"]]);
    expect(writer.rows.get("o1|zomato|2026-11-11")?.status).toBe("fresh");
  });
});
