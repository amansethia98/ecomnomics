import { describe, expect, it } from "vitest";
import type { DataHealthRecord, DataHealthWriter } from "./data-health-store.js";
import {
  fillMissingDays,
  prismaDataHealthWriter,
  recordClampedDays,
  recordStoredDays,
  writeDataHealthForIngest,
} from "./data-health-store.js";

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

describe("file-store ingest writes data_health_days", () => {
  const daily = {
    restaurantId: "r1",
    spaceId: "s1",
    outletId: "o1",
    platform: "swiggy" as const,
    report: "daily" as const,
    requestedStart: "2026-11-22",
    requestedEnd: "2026-11-29",
    observedPeriods: [
      { start: "2026-11-22", end: "2026-11-23" },
      { start: "2026-11-23", end: "2026-11-24" },
      { start: "2026-11-24", end: "2026-11-25" },
      { start: "2026-11-25", end: "2026-11-26" },
      { start: "2026-11-26", end: "2026-11-27" },
      { start: "2026-11-27", end: "2026-11-28" },
    ],
    storedAt: "2026-11-29T05:30:00+05:30",
    asOf: "2026-11-29",
  };

  it("marks a first stored daily file fresh", async () => {
    const writer = memoryWriter();
    const rows = await writeDataHealthForIngest(writer, { ...daily, fetchId: "f1" });
    const stored = rows.filter((row) => row.status === "fresh").map((row) => row.date);
    expect(stored).toEqual([
      "2026-11-22",
      "2026-11-23",
      "2026-11-24",
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
    ]);
    expect(writer.rows.get("o1|swiggy|2026-11-22")).toMatchObject({
      status: "fresh",
      fetchId: "f1",
    });
  });

  it("marks a later file for the same days restated", async () => {
    const writer = memoryWriter();
    await writeDataHealthForIngest(writer, { ...daily, fetchId: "f1" });
    const rows = await writeDataHealthForIngest(writer, { ...daily, fetchId: "f2" });
    const restated = rows.filter((row) => row.status === "restated").map((row) => row.date);
    expect(restated).toEqual([
      "2026-11-22",
      "2026-11-23",
      "2026-11-24",
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
    ]);
    expect(writer.rows.get("o1|swiggy|2026-11-27")).toMatchObject({
      status: "restated",
      fetchId: "f2",
      previousFetchId: "f1",
    });
  });

  it("records the clamped Swiggy tail as late, not zero", async () => {
    const writer = memoryWriter();
    const rows = await writeDataHealthForIngest(writer, { ...daily, fetchId: "f-night" });
    const late = rows.filter((row) => row.status === "late");
    expect(late.map((row) => row.date)).toEqual(["2026-11-28"]);
    expect(late[0]).toMatchObject({ status: "late", lagBanner: true });
    expect(writer.rows.get("o1|swiggy|2026-11-27")?.status).toBe("fresh");
    expect(writer.rows.get("o1|swiggy|2026-11-28")?.status).toBe("late");
  });

  it("fills an older requested day with no column as missing", async () => {
    const writer = memoryWriter();
    const rows = await writeDataHealthForIngest(writer, {
      ...daily,
      platform: "zomato",
      requestedStart: "2026-11-10",
      requestedEnd: "2026-11-12",
      observedPeriods: [{ start: "2026-11-11", end: "2026-11-12" }],
      fetchId: "f1",
    });
    expect(rows.map((row) => [row.date, row.status])).toEqual([
      ["2026-11-11", "fresh"],
      ["2026-11-10", "missing"],
    ]);
  });

  it("does not write daily health from a weekly or monthly file", async () => {
    const writer = memoryWriter();
    const weekly = await writeDataHealthForIngest(writer, {
      ...daily,
      report: "weekly",
      fetchId: "week",
    });
    const monthly = await writeDataHealthForIngest(writer, {
      ...daily,
      report: "monthly",
      fetchId: "month",
    });
    expect(weekly).toEqual([]);
    expect(monthly).toEqual([]);
    expect(writer.rows.size).toBe(0);
  });

  it("round-trips through the Prisma file-store writer", async () => {
    const rows = new Map<string, Record<string, unknown>>();
    const key = (outletId: string, platform: string, date: Date) =>
      `${outletId}|${platform}|${date.toISOString()}`;
    const db = {
      dataHealthDay: {
        async findFirst(args: { where: { outletId: string; platform: string; date: Date } }) {
          return (rows.get(key(args.where.outletId, args.where.platform, args.where.date)) ??
            null) as never;
        },
        async create(args: { data: Record<string, unknown> }) {
          const data: Record<string, unknown> = { id: `id-${rows.size + 1}`, ...args.data };
          rows.set(
            key(String(data["outletId"]), String(data["platform"]), data["date"] as Date),
            data,
          );
        },
        async update(args: { where: { id: string }; data: Record<string, unknown> }) {
          for (const [k, row] of rows) {
            if (row.id === args.where.id) {
              rows.set(k, { ...row, ...args.data });
              return;
            }
          }
        },
      },
    };
    const writer = prismaDataHealthWriter(db);
    await writeDataHealthForIngest(writer, { ...daily, fetchId: "f1" });
    expect(rows.size).toBe(7);
    const first = await writer.get("o1", "swiggy", "2026-11-22");
    expect(first).toMatchObject({ status: "fresh", fetchId: "f1", date: "2026-11-22" });
    const late = await writer.get("o1", "swiggy", "2026-11-28");
    expect(late).toMatchObject({ status: "late", lagBanner: true });
  });
});
