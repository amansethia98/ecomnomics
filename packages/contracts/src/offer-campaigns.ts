/**
 * Per-offer / per-coupon rows for the offers list (Stage 1 item H).
 *
 * These are not the Zomato daily totals (orders_with_offers / offer_gross_sales).
 * Column names on live Zomato Track offers and Swiggy Coupon Performance files
 * are confirmed in a later read-only mapping session; the parser accepts a set
 * of generic English aliases so a fixture or a real export can be stored for
 * any restaurant. It never invents a missing figure (null, not 0).
 */
export type OfferCampaignSource =
  | "zomato_track_offers"
  | "swiggy_coupon_performance"
  | "swiggy_discount_summary"
  | "zomato_payout_order_level";

export interface OfferCampaignRow {
  platform: "zomato" | "swiggy";
  periodStart: string;
  periodEnd: string;
  offerName: string;
  offerCode: string | null;
  orders: number | null;
  discountPaise: number | null;
  salesPaise: number | null;
  source: OfferCampaignSource;
  /** Swiggy `swiggy` or `toing` (separate blocks in the payout file). Empty when the source has none. */
  channel?: string;
  /** Set on /metrics reads so a multi-outlet response can be split by outlet. */
  outletId?: string;
  /** Offer orders that fail the sanity check are returned as not_available, never invented. */
  status?: "ok" | "not_available";
  reason?: string;
}

export interface OfferCampaignParse {
  rows: OfferCampaignRow[];
  warnings: string[];
}

const NAME_HEADERS = [
  "offer name",
  "campaign name",
  "campaign",
  "offer title",
  "offer",
  "coupon name",
];
const CODE_HEADERS = ["offer code", "coupon code", "campaign id", "campaign code", "code"];
const ORDER_HEADERS = ["orders", "order count", "billed orders", "transacting orders"];
const DISCOUNT_HEADERS = [
  "discount",
  "restaurant discount",
  "restaurant share",
  "discount given",
  "cost",
  "rdgmv",
];
const SALES_HEADERS = ["sales", "gross sales", "sales from offers", "gmv", "offer sales"];
const START_HEADERS = ["period start", "start date", "valid from", "from", "date", "day"];
const END_HEADERS = ["period end", "end date", "valid to", "to"];

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/[_/]+/g, " ").replace(/\s+/g, " ");
}

function pick(header: string[], aliases: string[]): number {
  return header.findIndex((h) => aliases.includes(norm(h)));
}

/** Rupee or integer text to paise. Null when the cell is empty or not a number. */
export function paiseFromCell(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[₹,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (!cleaned || cleaned === "-") return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

export function countFromCell(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const n = Number(trimmed.replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  return n;
}

function civil(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  return null;
}

function splitCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      if (cell.endsWith("\r")) cell = cell.slice(0, -1);
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export function parseOfferCampaignCsv(
  text: string,
  opts: {
    platform: "zomato" | "swiggy";
    source: OfferCampaignSource;
    periodStart?: string;
    periodEnd?: string;
  },
): OfferCampaignParse {
  const table = splitCsv(text);
  const warnings: string[] = [];
  const header = table[0];
  if (!header || table.length < 2) return { rows: [], warnings: ["empty_file"] };
  const nameI = pick(header, NAME_HEADERS);
  const codeI = pick(header, CODE_HEADERS);
  const orderI = pick(header, ORDER_HEADERS);
  const discI = pick(header, DISCOUNT_HEADERS);
  const salesI = pick(header, SALES_HEADERS);
  const startI = pick(header, START_HEADERS);
  const endI = pick(header, END_HEADERS);
  if (nameI < 0) return { rows: [], warnings: ["offer_name_column_missing"] };
  const rows: OfferCampaignRow[] = [];
  for (const cells of table.slice(1)) {
    const offerName = (cells[nameI] ?? "").trim();
    if (!offerName) continue;
    const periodStart = civil(startI >= 0 ? cells[startI] : "") ?? opts.periodStart ?? null;
    const periodEnd = civil(endI >= 0 ? cells[endI] : "") ?? opts.periodEnd ?? periodStart;
    if (!periodStart || !periodEnd) {
      warnings.push(`missing_dates:${offerName}`);
      continue;
    }
    rows.push({
      platform: opts.platform,
      periodStart,
      periodEnd,
      offerName,
      offerCode: codeI >= 0 ? (cells[codeI] ?? "").trim() || null : null,
      orders: orderI >= 0 ? countFromCell(cells[orderI]) : null,
      discountPaise: discI >= 0 ? paiseFromCell(cells[discI]) : null,
      salesPaise: salesI >= 0 ? paiseFromCell(cells[salesI]) : null,
      source: opts.source,
    });
  }
  return { rows, warnings };
}

/** Orders must be a whole number, and must not exceed delivered orders when that total is known. */
export function offerOrdersSane(orders: number | null, deliveredOrders?: number | null): boolean {
  if (orders == null) return true;
  if (!Number.isInteger(orders) || orders < 0) return false;
  if (deliveredOrders != null && orders > deliveredOrders) return false;
  return true;
}
