import { readFile } from "node:fs/promises";
import { PAYOUT_PARSER_VERSION, parsePayoutWorkbook } from "@rakazo/contracts/payout";
import { describe, expect, it } from "vitest";
import type {
  ParsedParts,
  PayoutPartsRow,
  PayoutPartsStore,
  PayoutPartsWrite,
} from "./payout-parts-backfill.js";
import {
  backfillPayoutOrderParts,
  formatPayoutPartsSummary,
  grossFromParts,
  payoutFileKey,
} from "./payout-parts-backfill.js";

const OLD_VERSION = "2026-11-30.payout.8";
const fixture = (name: string) =>
  readFile(new URL(`../../contracts/fixtures/payouts/${name}`, import.meta.url));

async function parse(
  bytes: Uint8Array,
  platform: "zomato" | "swiggy",
): Promise<ParsedParts[] | null> {
  const parsed = await parsePayoutWorkbook(bytes, platform, null);
  return parsed.ok ? parsed.payout.orders : null;
}

function memoryStore(rows: PayoutPartsRow[], fetch = { id: "fetch-a", platform: "zomato" }) {
  const writes: PayoutPartsWrite[] = [];
  const store: PayoutPartsStore = {
    async fetches() {
      return [{ ...fetch, sha256: "made-up-sha", parserVersion: OLD_VERSION }];
    },
    async rows() {
      return rows;
    },
    async write(next) {
      writes.push(...next);
      return next.length;
    },
  };
  return { store, writes };
}

async function zomatoRows(): Promise<{ rows: PayoutPartsRow[]; parsed: ParsedParts[] }> {
  const parsed = await parsePayoutWorkbook(await fixture("zomato-900002.xlsx"), "zomato", null);
  if (!parsed.ok) throw new Error(parsed.reason);
  const rows = parsed.payout.orders.map((order, index) => ({
    id: `row-${index}`,
    platformOrderId: order.platformOrderId,
    orderStatus: order.orderStatus,
    grossSalesPaise: order.grossSalesPaise,
    superseded: false,
  }));
  return { rows, parsed: parsed.payout.orders };
}

describe("payout parts backfill", () => {
  it("reads the file under the parser version it was kept with, not today's", async () => {
    expect(PAYOUT_PARSER_VERSION).not.toBe(OLD_VERSION);
    const { rows } = await zomatoRows();
    const { store } = memoryStore(rows);
    const asked: string[] = [];
    const bytes = new Uint8Array(await fixture("zomato-900002.xlsx"));
    const summary = await backfillPayoutOrderParts({
      store,
      readFile: async (key) => {
        asked.push(key);
        return key === `payouts/${OLD_VERSION}/made-up-sha` ? bytes : null;
      },
      parse,
      dryRun: true,
    });
    expect(asked).toEqual([`payouts/${OLD_VERSION}/made-up-sha`]);
    expect(payoutFileKey({ parserVersion: OLD_VERSION, sha256: "x" })).toBe(
      `payouts/${OLD_VERSION}/x`,
    );
    expect(summary.filesMissing).toBe(0);
    expect(summary.rowsWouldFill).toBe(rows.length);
  });

  it("fills delivered and cancelled rows whose parts rebuild the stored gross", async () => {
    const { rows, parsed } = await zomatoRows();
    const { store, writes } = memoryStore(rows);
    const bytes = new Uint8Array(await fixture("zomato-900002.xlsx"));
    const summary = await backfillPayoutOrderParts({
      store,
      readFile: async () => bytes,
      parse,
      dryRun: false,
    });
    expect(summary.rowsFilled).toBe(33);
    expect(summary.mismatches).toBe(0);
    const cancelled = parsed.find((order) => order.orderStatus === "CANCELLED");
    const written = writes.find(
      (row) => row.id === `row-${parsed.indexOf(cancelled as (typeof parsed)[number])}`,
    );
    // Cancelled orders keep their real item total; the delivered-only filter leaves them out.
    expect(written?.itemTotalPaise).toBe(cancelled?.itemTotalPaise);
    for (const order of parsed.filter((item) => item.orderStatus === "DELIVERED")) {
      const row = rows.find((item) => item.platformOrderId === order.platformOrderId);
      expect((order.itemTotalPaise ?? 0) + (order.packagingPaise ?? 0)).toBe(row?.grossSalesPaise);
    }
  });

  it("leaves a mismatched row null, logs it and counts it, and never writes gross", async () => {
    const { rows } = await zomatoRows();
    const first = rows[0] as PayoutPartsRow;
    rows[0] = { ...first, grossSalesPaise: (first.grossSalesPaise ?? 0) + 1 };
    const { store, writes } = memoryStore(rows);
    const bytes = new Uint8Array(await fixture("zomato-900002.xlsx"));
    const lines: string[] = [];
    const summary = await backfillPayoutOrderParts({
      store,
      readFile: async () => bytes,
      parse,
      dryRun: false,
      log: (line) => lines.push(line),
    });
    expect(summary.mismatches).toBe(1);
    expect(writes.some((row) => row.id === first.id)).toBe(false);
    expect(lines.join("\n")).toContain(`row ${first.id} mismatch`);
    for (const row of writes)
      expect(Object.keys(row).sort()).toEqual(["id", "itemTotalPaise", "packagingPaise"]);
    expect(formatPayoutPartsSummary(summary, false)).toContain("1 gross mismatches");
  });

  it("dry run checks everything and writes nothing", async () => {
    const { rows } = await zomatoRows();
    const { store, writes } = memoryStore(rows);
    const bytes = new Uint8Array(await fixture("zomato-900002.xlsx"));
    const summary = await backfillPayoutOrderParts({
      store,
      readFile: async () => bytes,
      parse,
      dryRun: true,
    });
    expect(writes).toEqual([]);
    expect(summary.rowsFilled).toBe(0);
    expect(summary.rowsWouldFill).toBe(33);
    expect(formatPayoutPartsSummary(summary, true)).toContain(
      "33 rows would be filled (dry run, nothing written)",
    );
  });

  it("skips superseded rows and counts missing files and columns", async () => {
    const { rows } = await zomatoRows();
    rows[1] = { ...(rows[1] as PayoutPartsRow), superseded: true };
    const { store, writes } = memoryStore(rows);
    const bytes = new Uint8Array(await fixture("zomato-900002.xlsx"));
    const summary = await backfillPayoutOrderParts({
      store,
      readFile: async () => bytes,
      parse,
      dryRun: false,
    });
    expect(summary.supersededSkipped).toBe(1);
    expect(writes.some((row) => row.id === "row-1")).toBe(false);

    const missing = await backfillPayoutOrderParts({
      store: memoryStore(rows).store,
      readFile: async () => null,
      parse,
      dryRun: false,
    });
    expect(missing.filesMissing).toBe(1);

    const noColumns = await backfillPayoutOrderParts({
      store: memoryStore(rows).store,
      readFile: async () => bytes,
      parse: async (file, platform) =>
        (await parse(file, platform))?.map((order) => ({ ...order, packagingPaise: null })) ?? null,
      dryRun: false,
    });
    expect(noColumns.columnMissing).toBe(32);
    expect(noColumns.rowsFilled).toBe(0);
  });

  it("rebuilds gross the way the parser does", () => {
    expect(grossFromParts("zomato", "DELIVERED", 10000, 500)).toBe(10500);
    expect(grossFromParts("zomato", "CANCELLED", 10000, 500)).toBe(0);
    expect(grossFromParts("swiggy", "CANCELLED", 10000, 500)).toBe(10500);
  });
});
