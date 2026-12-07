/**
 * One-off backfill: fill `item_total_paise` and `packaging_paise` on payout orders stored
 * before those columns existed, by re-reading each kept (redacted) payout file.
 *
 * - Files are read where they were kept: `payouts/{parserVersion}/{sha256}` with the
 *   parserVersion recorded on that fetch (the old prefix), not today's parser version.
 * - A row is written only when the file's item total and packaging rebuild the gross already
 *   stored on it (the same rule the parser uses: Zomato counts the gross on delivered orders
 *   only). On a mismatch both stay null, the row is logged and counted. The gross is never
 *   overwritten.
 * - Superseded rows are skipped (counted, never written). Topline reads current rows only.
 * - Rows that already have either value are left alone, so the backfill can be rerun.
 * - `dryRun` reads and checks everything and prints the same counts without writing.
 */
import type { LabelBook } from "@rakazo/contracts";
import type { PrismaClient } from "./client.js";
import { loadLabelBook } from "./metric-labels.js";

export type PayoutPartsFetch = {
  id: string;
  platform: string;
  sha256: string;
  parserVersion: string;
};

export type PayoutPartsRow = {
  id: string;
  platformOrderId: string;
  orderStatus: string;
  grossSalesPaise: number | null;
  superseded: boolean;
};

export type PayoutPartsWrite = { id: string; itemTotalPaise: number; packagingPaise: number };

export type ParsedParts = {
  platformOrderId: string;
  orderStatus: string;
  itemTotalPaise: number | null;
  packagingPaise: number | null;
};

export interface PayoutPartsStore {
  /** Stored payout fetches that still have rows with neither value. */
  fetches(): Promise<PayoutPartsFetch[]>;
  rows(fetchId: string): Promise<PayoutPartsRow[]>;
  write(rows: PayoutPartsWrite[]): Promise<number>;
}

export type PayoutPartsSummary = {
  files: number;
  filesMissing: number;
  filesUnreadable: number;
  rowsChecked: number;
  rowsFilled: number;
  rowsWouldFill: number;
  mismatches: number;
  columnMissing: number;
  notInFile: number;
  supersededSkipped: number;
};

export function payoutFileKey(fetch: Pick<PayoutPartsFetch, "parserVersion" | "sha256">): string {
  return `payouts/${fetch.parserVersion}/${fetch.sha256}`;
}

/** The gross the parser derives from item total and packaging for this order. */
export function grossFromParts(
  platform: string,
  orderStatus: string,
  itemTotalPaise: number,
  packagingPaise: number,
): number {
  if (platform === "zomato" && orderStatus !== "DELIVERED") return 0;
  return itemTotalPaise + packagingPaise;
}

export async function backfillPayoutOrderParts(input: {
  store: PayoutPartsStore;
  readFile: (key: string) => Promise<Uint8Array | null>;
  parse: (bytes: Uint8Array, platform: "zomato" | "swiggy") => Promise<ParsedParts[] | null>;
  dryRun: boolean;
  log?: (line: string) => void;
}): Promise<PayoutPartsSummary> {
  const log = input.log ?? (() => {});
  const summary: PayoutPartsSummary = {
    files: 0,
    filesMissing: 0,
    filesUnreadable: 0,
    rowsChecked: 0,
    rowsFilled: 0,
    rowsWouldFill: 0,
    mismatches: 0,
    columnMissing: 0,
    notInFile: 0,
    supersededSkipped: 0,
  };
  for (const fetch of await input.store.fetches()) {
    if (fetch.platform !== "zomato" && fetch.platform !== "swiggy") continue;
    summary.files += 1;
    const key = payoutFileKey(fetch);
    const bytes = await input.readFile(key);
    if (!bytes) {
      summary.filesMissing += 1;
      log(`fetch ${fetch.id}: no kept file at ${key}`);
      continue;
    }
    const parsed = await input.parse(bytes, fetch.platform);
    if (!parsed) {
      summary.filesUnreadable += 1;
      log(`fetch ${fetch.id}: the kept file did not parse`);
      continue;
    }
    const byOrder = new Map(parsed.map((order) => [order.platformOrderId, order]));
    const writes: PayoutPartsWrite[] = [];
    for (const row of await input.store.rows(fetch.id)) {
      if (row.superseded) {
        summary.supersededSkipped += 1;
        continue;
      }
      summary.rowsChecked += 1;
      const order = byOrder.get(row.platformOrderId);
      if (!order) {
        summary.notInFile += 1;
        log(`fetch ${fetch.id}: row ${row.id} is not in the kept file`);
        continue;
      }
      if (order.itemTotalPaise == null || order.packagingPaise == null) {
        summary.columnMissing += 1;
        continue;
      }
      const rebuilt = grossFromParts(
        fetch.platform,
        row.orderStatus,
        order.itemTotalPaise,
        order.packagingPaise,
      );
      if (row.grossSalesPaise == null || rebuilt !== row.grossSalesPaise) {
        summary.mismatches += 1;
        log(
          `fetch ${fetch.id}: row ${row.id} mismatch (stored gross ${row.grossSalesPaise ?? "null"}, item + packaging ${rebuilt}); left null`,
        );
        continue;
      }
      writes.push({
        id: row.id,
        itemTotalPaise: order.itemTotalPaise,
        packagingPaise: order.packagingPaise,
      });
    }
    if (input.dryRun) summary.rowsWouldFill += writes.length;
    else if (writes.length > 0) summary.rowsFilled += await input.store.write(writes);
  }
  return summary;
}

export function formatPayoutPartsSummary(summary: PayoutPartsSummary, dryRun: boolean): string {
  const filled = dryRun
    ? `${summary.rowsWouldFill} rows would be filled (dry run, nothing written)`
    : `${summary.rowsFilled} rows filled`;
  return [
    `files: ${summary.files} read, ${summary.filesMissing} missing, ${summary.filesUnreadable} unreadable`,
    `rows: ${summary.rowsChecked} checked, ${filled}`,
    `left null: ${summary.mismatches} gross mismatches, ${summary.columnMissing} without the columns, ${summary.notInFile} not in the file`,
    `superseded rows skipped: ${summary.supersededSkipped}`,
  ].join("\n");
}

/** The store over the database. Run it as the migration (table owner) role. */
export function prismaPayoutPartsStore(db: PrismaClient): PayoutPartsStore {
  const empty = { itemTotalPaise: null, packagingPaise: null };
  return {
    async fetches() {
      const rows = await db.metricFetch.findMany({
        where: {
          reportKind: "payout",
          status: "stored",
          payoutOrders: { some: empty },
        },
        select: { id: true, platform: true, sha256: true, parserVersion: true },
        orderBy: { createdAt: "asc" },
      });
      return rows.flatMap((row) =>
        row.sha256 ? [{ ...row, sha256: row.sha256, parserVersion: row.parserVersion ?? "" }] : [],
      );
    },
    async rows(fetchId) {
      const rows = await db.payoutOrder.findMany({
        where: { fetchId, ...empty },
        select: {
          id: true,
          platformOrderId: true,
          orderStatus: true,
          grossSalesPaise: true,
          supersededAt: true,
        },
      });
      return rows.map((row) => ({
        id: row.id,
        platformOrderId: row.platformOrderId,
        orderStatus: row.orderStatus,
        grossSalesPaise: row.grossSalesPaise,
        superseded: row.supersededAt != null,
      }));
    },
    async write(rows) {
      return db.$transaction(async (tx) => {
        let count = 0;
        for (const row of rows) {
          // Never touches gross; only fills rows that are still empty.
          const result = await tx.payoutOrder.updateMany({
            where: { id: row.id, supersededAt: null, ...empty },
            data: { itemTotalPaise: row.itemTotalPaise, packagingPaise: row.packagingPaise },
          });
          count += result.count;
        }
        return count;
      });
    },
  };
}

/** Parses a kept file with the current parser and label book. */
export async function payoutPartsParser(
  db: PrismaClient,
): Promise<(bytes: Uint8Array, platform: "zomato" | "swiggy") => Promise<ParsedParts[] | null>> {
  const payoutFile = await import("@rakazo/contracts/payout");
  const book: LabelBook = await loadLabelBook(db);
  return async (bytes, platform) => {
    try {
      const parsed = await payoutFile.parsePayoutWorkbook(bytes, platform, null, book);
      return parsed.ok ? parsed.payout.orders : null;
    } catch {
      return null;
    }
  };
}
