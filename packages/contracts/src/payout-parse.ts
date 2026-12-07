import { createHmac } from "node:crypto";
import type { Cell, CellValue, Worksheet } from "exceljs";
import { addIsoDays } from "./metric-dates.js";
import type { MetricPlatform } from "./metric-dictionary.js";
import { PAISE_SUM_TOLERANCE } from "./metric-dictionary.js";
import type { LabelBook } from "./metric-label.js";
import { resolveColumn, resolveColumns } from "./metric-label.js";
import type { LabelChangeFinding } from "./metric-label-change.js";
import { detectPayoutLabels } from "./metric-label-change.js";
import type { ObservedReportIdentity } from "./metric-parse.js";
import {
  costPaise,
  discountPaise,
  rupeesToPaise,
  rupeesToScaled,
  scaledRupeesToPaise,
  signedPaise,
} from "./payout-money.js";
import { isZomatoComplaintCancellationLine, swiggyChannelCategory } from "./payout-rules.js";
import { openPayoutWorkbook } from "./payout-workbook.js";
import { utrLast4 as last4 } from "./utr-last4.js";

export const PAYOUT_PARSER_VERSION = "2026-12-07.payout.9";

export interface PayoutOrderAmounts {
  grossSalesPaise: number | null;
  discountPaise: number | null;
  commissionPaise: number | null;
  platformFeesPaise: number | null;
  taxesPaise: number | null;
  tdsPaise: number | null;
  tcsPaise: number | null;
  cvPaise: number | null;
  gstCollectedPaise: number | null;
  complaintsCancellationChargesPaise: number | null;
  netPayoutPaise: number | null;
}

/** Amount fields a renamed column leaves unknown. A blank cell on a present column stays 0. */
export const PAYOUT_PENDING_FIELDS = [
  "grossSalesPaise",
  "discountPaise",
  "commissionPaise",
  "platformFeesPaise",
  "taxesPaise",
  "tdsPaise",
  "tcsPaise",
  "cvPaise",
  "gstCollectedPaise",
  "complaintsCancellationChargesPaise",
  "netPayoutPaise",
] as const;
export type PayoutPendingField = (typeof PAYOUT_PENDING_FIELDS)[number];

export interface ParsedPayoutOrder extends PayoutOrderAmounts {
  platformOrderId: string;
  orderDate: string;
  orderStatus: string;
  category: string | null;
  cancelledBy: string | null;
  settlementStatus: "settled" | "pending";
  settlementDate: string | null;
  utrLast4: string | null;
  customerHash: string | null;
  mfrMarked: boolean | null;
  mfrAccurate: boolean | null;
  /// Bank paid amount for this order, when the file has a per-order settled amount.
  paidAmountPaise: number | null;
  /// GST Swiggy deducted on this order. Null when that column is missing or the cell is blank.
  gstDeductionPaise: number | null;
  recomputedNetPaise: number;
  /** Amounts stored as null because their column was renamed. */
  pendingFields: PayoutPendingField[];
  /**
   * Item total on this order line (Zomato `Subtotal (items total)`, Swiggy `Item Total`), kept
   * for every status. Null when the sheet has no such column or the gross is pending; never 0 for
   * a missing column.
   */
  itemTotalPaise: number | null;
  /** Packaging on this order line (Zomato `Packaging charge`, Swiggy `Packaging Charges`). Same null rules. */
  packagingPaise: number | null;
}

export interface ParsedAdjustment {
  type: string;
  invoiceId: string;
  periodFrom: string;
  periodTo: string;
  amountPaise: number;
  bookedCycle: string;
}

export interface ParsedCycleTotals {
  orderCount: number | null;
  grossSalesPaise: number | null;
  discountPaise: number | null;
  cvPaise: number | null;
  commissionPaise: number | null;
  platformFeesPaise: number | null;
  taxesPaise: number | null;
  tdsPaise: number | null;
  tcsPaise: number | null;
  gstCollectedPaise: number | null;
  complaintsCancellationChargesPaise: number | null;
  adSpendPaise: number | null;
  platformNetPayoutPaise: number | null;
  /// Bank paid amount. Zomato Amount Settled, or the Swiggy summary total payout. Null when the file has neither.
  paidAmountPaise: number | null;
  pendingFields: PayoutPendingField[];
}

export interface PayoutCheck {
  key: string;
  rebuiltValue: number;
  platformValue: number;
  gap: number;
  tolerance: number;
  pass: boolean;
  /** Set when a column in the rebuild is missing, so the check is not a failure. */
  skipped?: boolean;
  reason?: string;
}

export interface ParsedPayoutFile {
  observed: ObservedReportIdentity;
  cycleId: string;
  cycleStart: string;
  cycleEnd: string;
  settlementStatus: "settled" | "pending";
  settlementDate: string | null;
  utrLast4: string | null;
  orders: ParsedPayoutOrder[];
  adjustments: ParsedAdjustment[];
  totals: ParsedCycleTotals;
  checks: PayoutCheck[];
  warnings: string[];
  /** Order checks left out because a formula column was not in the sheet. */
  skippedChecks?: PayoutCheck[];
  /** Present only when an expected column is missing and a new header is present. */
  labelFindings?: LabelChangeFinding[];
}

export type PayoutParseResult =
  | { ok: true; payout: ParsedPayoutFile }
  | {
      ok: false;
      reason: string;
      observed: ObservedReportIdentity | null;
      layout?: boolean;
      labelFindings?: LabelChangeFinding[];
    };

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

export async function parsePayoutWorkbook(
  bytes: Uint8Array,
  platform: MetricPlatform,
  customerHashSalt: string | null,
  book?: LabelBook,
): Promise<PayoutParseResult> {
  let workbook: Awaited<ReturnType<typeof openPayoutWorkbook>>;
  try {
    workbook = await openPayoutWorkbook(bytes);
  } catch {
    return { ok: false, reason: "The file is not a payout workbook.", observed: null };
  }
  const sheets = new Map<string, string[][]>();
  const worksheets = new Map<string, Worksheet>();
  for (const sheet of workbook.worksheets) {
    const key = norm(sheet.name);
    sheets.set(key, grid(sheet));
    worksheets.set(key, sheet);
  }
  return platform === "swiggy"
    ? parseSwiggy(sheets, customerHashSalt, book)
    : parseZomato(sheets, worksheets, customerHashSalt, book);
}

function columnFor(
  book: LabelBook | undefined,
  header: string[],
  slot: string,
  fallback: () => number | null,
): number | null {
  return book ? resolveColumn(header, book, slot) : fallback();
}

function columnsFor(
  book: LabelBook | undefined,
  header: string[],
  slot: string,
  fallback: () => number[],
): number[] {
  return book ? resolveColumns(header, book, slot) : fallback();
}

function parseZomato(
  sheets: Map<string, string[][]>,
  worksheets: Map<string, Worksheet>,
  salt: string | null,
  book?: LabelBook,
): PayoutParseResult {
  const summary = sheets.get("summary") ?? [];
  const hidden = sheets.get("hsummary") ?? [];
  const identity = zomatoIdentity(summary, hidden);
  const range = firstRange(summary) ?? firstRange(hidden);
  if (!identity.restaurantId || !range) {
    return {
      ok: false,
      reason: "The file has no restaurant id or payout cycle.",
      observed: identity.observed,
    };
  }
  const ordersSheet = sheetNamed(sheets, "order", "level");
  if (!ordersSheet) {
    return {
      ok: false,
      reason: "The workbook has no Order Level sheet.",
      observed: identity.observed,
    };
  }
  const header = headerRow(ordersSheet, "order id", "order status");
  if (!header) {
    return {
      ok: false,
      reason: "The Order Level sheet has no header row with Order ID and Order status.",
      observed: identity.observed,
      layout: true,
    };
  }
  const warnings: string[] = [];
  if (!salt)
    warnings.push("Customer hashes were not stored because CUSTOMER_HASH_SALT is not set.");
  const orders: ParsedPayoutOrder[] = [];
  const seen = new Set<string>();
  const head = header.header;
  const orderIdCol = columnFor(book, head, "zomato.payout.order_level.order_id", () =>
    col(head, "order id"),
  );
  const orderDateCol = columnFor(book, head, "zomato.payout.order_level.order_date", () =>
    orderDateColumn(head),
  );
  const orderStatusCol = columnFor(book, head, "zomato.payout.order_level.order_status", () =>
    col(head, "order status"),
  );
  const subtotalCol = columnFor(book, head, "zomato.payout.order_level.subtotal", () =>
    col(head, "subtotal"),
  );
  const packagingCol = columnFor(book, head, "zomato.payout.order_level.packaging", () =>
    col(head, "packaging"),
  );
  const promoCol = columnFor(book, head, "zomato.payout.order_level.promo_discount", () =>
    colIncludes(head, "discount", "promo"),
  );
  const otherDiscountCol = columnFor(book, head, "zomato.payout.order_level.other_discount", () =>
    column(head, (label) => label.includes("restaurant discount") && !label.includes("promo")),
  );
  const serviceFeeCol = columnFor(book, head, "zomato.payout.order_level.service_fee", () =>
    serviceFeeColumn(head),
  );
  const paymentCol = columnFor(book, head, "zomato.payout.order_level.payment_fee", () =>
    paymentFeeColumn(head),
  );
  const taxesCol = columnFor(book, head, "zomato.payout.order_level.taxes", () =>
    colIncludes(head, "taxes on service"),
  );
  const tdsCol = columnFor(book, head, "zomato.payout.order_level.tds", () =>
    colIncludes(head, "tds"),
  );
  const tcsCols = columnsFor(book, head, "zomato.payout.order_level.tcs", () => tcsColumns(head));
  const complaintsCol = columnFor(book, head, "zomato.payout.order_level.complaints", () =>
    column(head, isZomatoComplaintCancellationLine),
  );
  const additionsCol = columnFor(book, head, "zomato.payout.order_level.net_additions", () =>
    colIncludes(head, "net additions"),
  );
  const cvCol = columnFor(book, head, "zomato.payout.order_level.commissionable", () =>
    colIncludes(head, "commissionable"),
  );
  const gstCollectedCol = columnFor(book, head, "zomato.payout.order_level.gst_collected", () =>
    colIncludes(head, "gst collected"),
  );
  const gstOnBehalfCol = columnFor(book, head, "zomato.payout.order_level.gst_paid_9_5", () =>
    column(head, (label) => label.includes("gst") && label.includes("9(5)")),
  );
  const gstRestaurantCol = columnFor(
    book,
    head,
    "zomato.payout.order_level.gst_restaurant_payable",
    () =>
      column(
        head,
        (label) =>
          label.includes("gst") &&
          (label.includes("restaurant partner") ||
            (label.includes("to be paid") && label.includes("govt"))),
      ),
  );
  const payoutCol = columnFor(book, head, "zomato.payout.order_level.order_level_payout", () =>
    colIncludes(head, "order level payout"),
  );
  const settlementDateCol = columnFor(book, head, "zomato.payout.order_level.settlement_date", () =>
    colIncludes(head, "settlement date"),
  );
  const cancelledByCol = columnFor(book, head, "zomato.payout.order_level.cancelled_by", () =>
    colIncludes(head, "cancelled by"),
  );
  const settlementStatusCol = columnFor(
    book,
    head,
    "zomato.payout.order_level.settlement_status",
    () => colIncludes(head, "settlement status"),
  );
  const utrCol = columnFor(book, head, "zomato.payout.order_level.utr", () =>
    colIncludes(head, "utr"),
  );
  const customerCol = columnFor(book, head, "zomato.payout.order_level.customer_id", () =>
    colIncludes(head, "customer id"),
  );
  const paidCol = columnFor(book, head, "zomato.payout.order_level.paid_amount", () =>
    paidColumn(head),
  );
  const missingDate = missingOrderDate(book, "zomato", "payout", identity.observed, head, [
    ["zomato.payout.order_level.order_id", orderIdCol],
    ["zomato.payout.order_level.order_date", orderDateCol],
    ["zomato.payout.order_level.order_status", orderStatusCol],
  ]);
  if (missingDate) return missingDate;
  for (const row of ordersSheet.slice(header.index + 1)) {
    const rawId = cell(row, orderIdCol);
    if (isJunk(rawId)) continue;
    const platformOrderId = rawId.trim().replace(/\.0$/, "");
    if (!platformOrderId) continue;
    if (seen.has(platformOrderId)) {
      return {
        ok: false,
        reason: `The file repeats order ${platformOrderId}.`,
        observed: identity.observed,
      };
    }
    seen.add(platformOrderId);
    const orderDate = parseCivilDate(cell(row, orderDateCol), range.year);
    if (!orderDate) {
      return {
        ok: false,
        reason: `Order ${platformOrderId} has no order date.`,
        observed: identity.observed,
      };
    }
    const status = orderStatus(cell(row, orderStatusCol));
    const delivered = status === "DELIVERED";
    const subtotal = costPaise(cell(row, subtotalCol));
    const packaging = costPaise(cell(row, packagingCol));
    const promo = discountPaise(cell(row, promoCol));
    const otherDiscount = discountPaise(cell(row, otherDiscountCol));
    const gross = delivered ? subtotal + packaging : 0;
    const discount = delivered ? promo + otherDiscount : 0;
    const commission = costPaise(cell(row, serviceFeeCol));
    const payment = costPaise(cell(row, paymentCol));
    const taxes = costPaise(cell(row, taxesCol));
    const tds = costPaise(cell(row, tdsCol));
    const tcs = tcsCols.reduce((total, index) => total + costPaise(cell(row, index)), 0);
    const complaints = costPaise(cell(row, complaintsCol));
    const additions = signedPaise(cell(row, additionsCol));
    const cvParsed = rupeesToPaise(cell(row, cvCol));
    const cv = cvParsed == null ? Math.max(0, gross - discount) : Math.abs(cvParsed);
    const gstCollected = costPaise(cell(row, gstCollectedCol));
    // AJ is customer GST the restaurant still owes. The printed payout keeps it.
    // A blank cell is collected minus the 9(5) amount the platform already paid.
    const listedGst = rupeesToPaise(cell(row, gstRestaurantCol));
    const recomputed =
      cv -
      commission -
      payment -
      taxes -
      tds -
      tcs -
      complaints +
      additions +
      (listedGst ?? gstCollected - costPaise(cell(row, gstOnBehalfCol)));
    const printed = signedPaise(cell(row, payoutCol));
    const settlementDate = parseCivilDate(cell(row, settlementDateCol), range.year);
    orders.push({
      platformOrderId,
      orderDate,
      orderStatus: status,
      category: null,
      cancelledBy: blankToNull(cell(row, cancelledByCol)),
      settlementStatus: inferSettlement(cell(row, settlementStatusCol), settlementDate),
      settlementDate,
      utrLast4: last4(cell(row, utrCol)),
      customerHash: hashCustomer(cell(row, customerCol), salt),
      mfrMarked: null,
      mfrAccurate: null,
      grossSalesPaise: gross,
      discountPaise: discount,
      commissionPaise: commission,
      platformFeesPaise: payment,
      taxesPaise: taxes,
      tdsPaise: tds,
      tcsPaise: tcs,
      cvPaise: cv,
      gstCollectedPaise: gstCollected,
      // The restaurant-payable GST cell. A blank cell is not in the report.
      gstDeductionPaise: listedGst,
      complaintsCancellationChargesPaise: complaints,
      netPayoutPaise: printed,
      paidAmountPaise: rupeesToPaise(cell(row, paidCol)),
      recomputedNetPaise: recomputed,
      pendingFields: [],
      itemTotalPaise: subtotalCol == null ? null : subtotal,
      packagingPaise: packagingCol == null ? null : packaging,
    });
  }
  if (orders.length === 0) {
    return {
      ok: false,
      reason: "The Order Level sheet has no order rows.",
      observed: identity.observed,
    };
  }
  const cycle = cycleFromOrders(identity.restaurantId, "zomato", range, orders);
  const summaryDate = summarySettlementDate(summary, range.year);
  if (summaryDate) cycle.settlementDate = summaryDate;
  const summaryReference = last4(labeledText(summary, "bank utr"));
  if (summaryReference) cycle.utrLast4 = summaryReference;
  const adjustments = zomatoAdjustments(sheets.get("addition deductions details") ?? [], book);
  const totals = zomatoTotals(sheets.get("payout breakup") ?? [], book);
  fillMissingZomatoTotals(totals, orders, adjustments, {
    sales: subtotalCol != null || packagingCol != null,
    discounts: promoCol != null || otherDiscountCol != null,
    commission: serviceFeeCol != null,
    fees: paymentCol != null,
    taxes: taxesCol != null,
    tds: tdsCol != null,
    tcs: tcsCols.length > 0,
    gst: gstCollectedCol != null,
  });
  if (totals.complaintsCancellationChargesPaise == null && complaintsCol != null) {
    totals.complaintsCancellationChargesPaise = orders.reduce(
      (total, order) => total + (order.complaintsCancellationChargesPaise ?? 0),
      0,
    );
  }
  applyZomatoPaidTotal(totals, sheets, worksheets, summaryPaid(summary));
  const observed = withPeriod(identity.observed, cycle.cycleStart, cycle.cycleEnd);
  const labels = watchedPayoutLabels("zomato", "payout", book, head, [
    ["zomato.payout.order_level.order_id", orderIdCol],
    ["zomato.payout.order_level.order_date", orderDateCol],
    ["zomato.payout.order_level.order_status", orderStatusCol],
    ["zomato.payout.order_level.subtotal", subtotalCol],
    ["zomato.payout.order_level.packaging", packagingCol],
    ["zomato.payout.order_level.promo_discount", promoCol],
    ["zomato.payout.order_level.other_discount", otherDiscountCol],
    ["zomato.payout.order_level.service_fee", serviceFeeCol],
    ["zomato.payout.order_level.payment_fee", paymentCol],
    ["zomato.payout.order_level.taxes", taxesCol],
    ["zomato.payout.order_level.tds", tdsCol],
    ["zomato.payout.order_level.tcs", tcsCols[0] ?? null],
    ["zomato.payout.order_level.complaints", complaintsCol],
    ["zomato.payout.order_level.net_additions", additionsCol],
    ["zomato.payout.order_level.commissionable", cvCol],
    ["zomato.payout.order_level.gst_collected", gstCollectedCol],
    ["zomato.payout.order_level.gst_paid_9_5", gstOnBehalfCol],
    ["zomato.payout.order_level.order_level_payout", payoutCol],
    ["zomato.payout.order_level.settlement_date", settlementDateCol],
    ["zomato.payout.order_level.cancelled_by", cancelledByCol],
    ["zomato.payout.order_level.utr", utrCol],
    ["zomato.payout.order_level.customer_id", customerCol],
    ["zomato.payout.order_level.paid_amount", paidCol],
  ]);
  if (labels?.layoutReason) {
    return {
      ok: false,
      reason: labels.layoutReason,
      observed: identity.observed,
      layout: true,
      labelFindings: labels.findings,
    };
  }
  return {
    ok: true,
    payout: finish(
      "zomato",
      observed,
      cycle,
      orders,
      adjustments,
      totals,
      warnings,
      pendingLabelSlots(labels?.findings),
      labels?.findings,
    ),
  };
}

function parseSwiggy(
  sheets: Map<string, string[][]>,
  _salt: string | null,
  book?: LabelBook,
): PayoutParseResult {
  const summary = sheets.get("summary");
  if (!summary) return { ok: false, reason: "The file has no Summary sheet.", observed: null };
  const identity = swiggyIdentity(summary);
  const printed = swiggyPeriod(summary);
  if (!identity.restaurantId || !printed) {
    return {
      ok: false,
      reason: "The Summary sheet has no restaurant id or payout period.",
      observed: identity.observed,
    };
  }
  const ordersSheet = sheetNamed(sheets, "order", "level");
  if (!ordersSheet) {
    return {
      ok: false,
      reason: "The workbook has no Order Level sheet.",
      observed: identity.observed,
    };
  }
  const header = headerRow(ordersSheet, "order id", "order status");
  if (!header) {
    return {
      ok: false,
      reason: "The Order Level sheet has no header row with Order ID and Order status.",
      observed: identity.observed,
      layout: true,
    };
  }
  const draft: Array<Omit<ParsedPayoutOrder, "orderDate"> & { orderDate: string | null }> = [];
  const seen = new Set<string>();
  const head = header.header;
  const orderIdCol = columnFor(book, head, "swiggy.payout_annexure.order_level.order_id", () =>
    col(head, "order id"),
  );
  const orderDateCol = columnFor(book, head, "swiggy.payout_annexure.order_level.order_date", () =>
    orderDateColumn(head),
  );
  const orderStatusCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.order_status",
    () => col(head, "order status"),
  );
  const itemCol = columnFor(book, head, "swiggy.payout_annexure.order_level.item_total", () =>
    colIncludes(head, "item total"),
  );
  const packagingCol = columnFor(book, head, "swiggy.payout_annexure.order_level.packaging", () =>
    colIncludes(head, "packaging"),
  );
  const discountCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.discount",
    () =>
      column(head, (label) => label.includes("discount share")) ?? colIncludes(head, "discount"),
  );
  const commissionCol = columnFor(book, head, "swiggy.payout_annexure.order_level.commission", () =>
    exactCol(head, "commission"),
  );
  const feesCol = columnFor(book, head, "swiggy.payout_annexure.order_level.total_fees", () =>
    colIncludes(head, "total swiggy fees"),
  );
  const gstOnFeesCol = columnFor(book, head, "swiggy.payout_annexure.order_level.gst_on_fees", () =>
    colIncludes(head, "gst on service"),
  );
  const tdsCol = columnFor(book, head, "swiggy.payout_annexure.order_level.tds", () =>
    exactCol(head, "tds"),
  );
  const tcsCol = columnFor(book, head, "swiggy.payout_annexure.order_level.tcs", () =>
    exactCol(head, "tcs"),
  );
  const complaintsCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.complaints",
    () =>
      column(head, (label) => label.includes("complaint") && label.includes("cancellation")) ??
      colIncludes(head, "complaint"),
  );
  const netBillCol = columnFor(book, head, "swiggy.payout_annexure.order_level.net_bill", () =>
    colIncludes(head, "net bill"),
  );
  const settlementDateCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.settlement_date",
    () => colIncludes(head, "settlement date"),
  );
  const cancelledByCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.cancelled_by",
    () => colIncludes(head, "cancelled by"),
  );
  const categoryCol = columnFor(book, head, "swiggy.payout_annexure.order_level.category", () =>
    colIncludes(head, "category"),
  );
  const settlementStatusCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.settlement_status",
    () => colIncludes(head, "settlement status"),
  );
  const utrCol = columnFor(book, head, "swiggy.payout_annexure.order_level.utr", () =>
    colIncludes(head, "utr"),
  );
  const mfrMarkedCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.mfr_marked",
    () => colIncludes(head, "mfr pressed") ?? colIncludes(head, "mfr marked"),
  );
  const mfrAccurateCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.mfr_accurate",
    () => colIncludes(head, "mfr accurate"),
  );
  const gstCollectedCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.gst_collected",
    () => colIncludes(head, "gst collected"),
  );
  const gstDeductionCol = columnFor(
    book,
    head,
    "swiggy.payout_annexure.order_level.gst_deduction",
    () => colIncludes(head, "gst deduction"),
  );
  const payoutCol = columnFor(book, head, "swiggy.payout_annexure.order_level.net_payout", () =>
    colIncludes(head, "net payout"),
  );
  const paidCol = columnFor(book, head, "swiggy.payout_annexure.order_level.paid_amount", () =>
    paidColumn(head),
  );
  const missingDate = missingOrderDate(book, "swiggy", "payout_annexure", identity.observed, head, [
    ["swiggy.payout_annexure.order_level.order_id", orderIdCol],
    ["swiggy.payout_annexure.order_level.order_date", orderDateCol],
    ["swiggy.payout_annexure.order_level.order_status", orderStatusCol],
  ]);
  if (missingDate) return missingDate;
  for (const row of ordersSheet.slice(header.index + 1)) {
    const rawId = cell(row, orderIdCol);
    if (isJunk(rawId)) continue;
    const platformOrderId = rawId.trim().replace(/\.0$/, "");
    if (!/^\d+(\.0)?$/.test(rawId.trim()) && !/^[A-Za-z0-9-]{4,}$/.test(platformOrderId)) continue;
    if (seen.has(platformOrderId)) {
      return {
        ok: false,
        reason: `The file repeats order ${platformOrderId}.`,
        observed: identity.observed,
      };
    }
    seen.add(platformOrderId);
    const item = costPaise(cell(row, itemCol));
    const packaging = costPaise(cell(row, packagingCol));
    const discount = discountPaise(cell(row, discountCol));
    const gross = item + packaging;
    const commission = costPaise(cell(row, commissionCol));
    const totalFees = costPaise(cell(row, feesCol));
    const gstOnFees = costPaise(cell(row, gstOnFeesCol));
    const platformFees = Math.max(0, totalFees - commission - gstOnFees);
    const tds = costPaise(cell(row, tdsCol));
    const tcs = costPaise(cell(row, tcsCol));
    const complaints = costPaise(cell(row, complaintsCol));
    const cvParsed = rupeesToPaise(cell(row, netBillCol));
    const cv = cvParsed == null ? Math.max(0, gross - discount) : Math.abs(cvParsed);
    const status = orderStatus(cell(row, orderStatusCol));
    const cancelledBy = blankToNull(cell(row, cancelledByCol));
    const gstCollected = costPaise(cell(row, gstCollectedCol));
    const gstDeductionPaise = swiggyGstDeductionPaise(gstDeductionCol, row);
    const recomputed = swiggyRecomputedNet({
      cvPaise: cv,
      gstCollectedPaise: gstCollected,
      gstDeductionPaise,
      commissionPaise: commission,
      platformFeesPaise: platformFees,
      taxesPaise: gstOnFees,
      tdsPaise: tds,
      tcsPaise: tcs,
      complaintsCancellationChargesPaise: complaints,
    });
    const settlementDate = parseCivilDate(cell(row, settlementDateCol), null);
    draft.push({
      platformOrderId,
      orderDate: parseCivilDate(cell(row, orderDateCol), null),
      orderStatus: status,
      category: swiggyCategory(cell(row, categoryCol)),
      cancelledBy,
      settlementStatus: inferSettlement(cell(row, settlementStatusCol), settlementDate),
      settlementDate,
      utrLast4: last4(cell(row, utrCol)),
      customerHash: null,
      mfrMarked: flag(cell(row, mfrMarkedCol)),
      mfrAccurate: flag(cell(row, mfrAccurateCol)),
      grossSalesPaise: gross,
      discountPaise: discount,
      commissionPaise: commission,
      platformFeesPaise: platformFees,
      taxesPaise: gstOnFees,
      tdsPaise: tds,
      tcsPaise: tcs,
      cvPaise: cv,
      gstCollectedPaise: gstCollected,
      gstDeductionPaise,
      complaintsCancellationChargesPaise: complaints,
      netPayoutPaise: signedPaise(cell(row, payoutCol)),
      paidAmountPaise: rupeesToPaise(cell(row, paidCol)),
      recomputedNetPaise: recomputed,
      pendingFields: [],
      itemTotalPaise: itemCol == null ? null : item,
      packagingPaise: packagingCol == null ? null : packaging,
    });
  }
  const dated = draft.flatMap((order) => (order.orderDate ? [order.orderDate] : []));
  if (dated.length === 0) {
    return {
      ok: false,
      reason: "The Order Level sheet has no order dates.",
      observed: identity.observed,
    };
  }
  const corrected = correctSwiggyPeriod(printed, dated);
  const orders: ParsedPayoutOrder[] = [];
  for (const order of draft) {
    const orderDate = order.orderDate;
    if (!orderDate) {
      return {
        ok: false,
        reason: `Order ${order.platformOrderId} has no order date.`,
        observed: identity.observed,
      };
    }
    orders.push({ ...order, orderDate });
  }
  const cycle = {
    cycleId: `swiggy:${identity.restaurantId}:${corrected.start}:${corrected.end}`,
    cycleStart: corrected.start,
    cycleEnd: corrected.end,
    settlementStatus: orders.some((order) => order.settlementStatus === "pending")
      ? ("pending" as const)
      : ("settled" as const),
    settlementDate: mode(
      orders.flatMap((order) => (order.settlementDate ? [order.settlementDate] : [])),
    ),
    utrLast4: mode(orders.flatMap((order) => (order.utrLast4 ? [order.utrLast4] : []))),
  };
  const summaryDate = summarySettlementDate(summary, Number(corrected.start.slice(0, 4)));
  if (summaryDate) cycle.settlementDate = summaryDate;
  const summaryReference = last4(labeledText(summary, "bank utr"));
  if (summaryReference) cycle.utrLast4 = summaryReference;
  const growth = sheetNamed(sheets, "growth") ?? [];
  const adjustments = swiggyGrowthAdjustments(growth, corrected, book);
  const totals = swiggyTotals(sheets.get("payout breakup") ?? [], book);
  const marketing = adjustments
    .filter((row) => /marketing|co-branded/i.test(row.type))
    .reduce((total, row) => total + row.amountPaise, 0);
  if (totals.adSpendPaise != null || marketing !== 0) {
    totals.adSpendPaise = (totals.adSpendPaise ?? 0) + marketing;
  }
  applyPaidTotal(totals, orders, summaryPaid(summary));
  const observed = withPeriod(identity.observed, cycle.cycleStart, cycle.cycleEnd);
  const labels = watchedPayoutLabels("swiggy", "payout_annexure", book, head, [
    ["swiggy.payout_annexure.order_level.order_id", orderIdCol],
    ["swiggy.payout_annexure.order_level.order_date", orderDateCol],
    ["swiggy.payout_annexure.order_level.order_status", orderStatusCol],
    ["swiggy.payout_annexure.order_level.item_total", itemCol],
    ["swiggy.payout_annexure.order_level.packaging", packagingCol],
    ["swiggy.payout_annexure.order_level.discount", discountCol],
    ["swiggy.payout_annexure.order_level.commission", commissionCol],
    ["swiggy.payout_annexure.order_level.total_fees", feesCol],
    ["swiggy.payout_annexure.order_level.gst_on_fees", gstOnFeesCol],
    ["swiggy.payout_annexure.order_level.tds", tdsCol],
    ["swiggy.payout_annexure.order_level.tcs", tcsCol],
    ["swiggy.payout_annexure.order_level.complaints", complaintsCol],
    ["swiggy.payout_annexure.order_level.net_bill", netBillCol],
    ["swiggy.payout_annexure.order_level.settlement_date", settlementDateCol],
    ["swiggy.payout_annexure.order_level.cancelled_by", cancelledByCol],
    ["swiggy.payout_annexure.order_level.category", categoryCol],
    ["swiggy.payout_annexure.order_level.settlement_status", settlementStatusCol],
    ["swiggy.payout_annexure.order_level.utr", utrCol],
    ["swiggy.payout_annexure.order_level.mfr_marked", mfrMarkedCol],
    ["swiggy.payout_annexure.order_level.mfr_accurate", mfrAccurateCol],
    ["swiggy.payout_annexure.order_level.gst_collected", gstCollectedCol],
    ["swiggy.payout_annexure.order_level.net_payout", payoutCol],
    ["swiggy.payout_annexure.order_level.paid_amount", paidCol],
  ]);
  if (labels?.layoutReason) {
    return {
      ok: false,
      reason: labels.layoutReason,
      observed: identity.observed,
      layout: true,
      labelFindings: labels.findings,
    };
  }
  return {
    ok: true,
    payout: finish(
      "swiggy",
      observed,
      cycle,
      orders,
      adjustments,
      totals,
      [],
      pendingLabelSlots(labels?.findings),
      labels?.findings,
    ),
  };
}

interface CycleFields {
  cycleId: string;
  cycleStart: string;
  cycleEnd: string;
  settlementStatus: "settled" | "pending";
  settlementDate: string | null;
  utrLast4: string | null;
}

function pendingLabelSlots(findings: LabelChangeFinding[] | undefined): string[] {
  return (
    findings?.flatMap((finding) =>
      finding.kind === "metric_label_change" && finding.slotId ? [finding.slotId] : [],
    ) ?? []
  );
}

/** A renamed order-date header is an anchor failure, before any row is read as dateless. */
function missingOrderDate(
  book: LabelBook | undefined,
  platform: "swiggy" | "zomato",
  reportKind: string,
  observed: ObservedReportIdentity,
  head: string[],
  columns: Array<[string, number | null]>,
): PayoutParseResult | null {
  const date = columns.find(([slotId]) => slotId.endsWith(".order_date"));
  if (date?.[1] != null) return null;
  const labels = watchedPayoutLabels(platform, reportKind, book, head, columns);
  return {
    ok: false,
    reason: labels?.layoutReason ?? "A payout key column is missing.",
    observed,
    layout: true,
    ...(labels && labels.findings.length > 0 ? { labelFindings: labels.findings } : {}),
  };
}

const PAYOUT_CHECK_INPUTS: Record<string, readonly string[]> = {
  net_payout_paise: [
    "commission",
    "total_fees",
    "gst_on_fees",
    "gst_collected",
    "service_fee",
    "payment_fee",
    "taxes",
    "tds",
    "tcs",
    "complaints",
    "net_bill",
    "item_total",
    "commissionable",
  ],
  commission_paise: ["commission", "service_fee"],
  platform_fees_paise: ["total_fees", "commission", "gst_on_fees", "payment_fee"],
  taxes_paise: ["gst_on_fees", "taxes"],
  tds_paise: ["tds"],
  tcs_paise: ["tcs"],
  gst_collected_paise: ["gst_collected"],
  complaints_cancellation_charges_paise: ["complaints"],
  cv_paise: ["net_bill", "item_total", "commissionable"],
  gross_sales_paise: ["item_total", "packaging", "subtotal"],
  discount_paise: ["discount", "promo_discount", "other_discount"],
  platform_net_payout_paise: ["net_payout", "order_level_payout"],
  paid_amount_paise: ["paid_amount"],
};

function checkDependsOnPending(key: string, pending: readonly string[]): boolean {
  const inputs = PAYOUT_CHECK_INPUTS[key];
  if (!inputs) return false;
  return pending.some((slotId) => inputs.some((input) => slotId.endsWith(`.${input}`)));
}

function watchedPayoutLabels(
  platform: "swiggy" | "zomato",
  reportKind: string,
  book: LabelBook | undefined,
  headers: string[],
  columns: Array<[string, number | null]>,
): { layoutReason: string | null; findings: LabelChangeFinding[] } | null {
  if (!book) return null;
  const detected = detectPayoutLabels({
    platform,
    reportKind,
    section: "order_level",
    book,
    headers,
    columns: columns.map(([slotId, index]) => ({ slotId, index })),
  });
  return { layoutReason: detected.layoutReason, findings: detected.findings };
}

const PAYOUT_FIELD_BY_SLOT: Record<string, PayoutPendingField> = {
  subtotal: "grossSalesPaise",
  packaging: "grossSalesPaise",
  item_total: "grossSalesPaise",
  promo_discount: "discountPaise",
  other_discount: "discountPaise",
  discount: "discountPaise",
  service_fee: "commissionPaise",
  commission: "commissionPaise",
  payment_fee: "platformFeesPaise",
  total_fees: "platformFeesPaise",
  gst_on_fees: "taxesPaise",
  taxes: "taxesPaise",
  tds: "tdsPaise",
  tcs: "tcsPaise",
  net_bill: "cvPaise",
  commissionable: "cvPaise",
  gst_collected: "gstCollectedPaise",
  complaints: "complaintsCancellationChargesPaise",
  order_level_payout: "netPayoutPaise",
  net_payout: "netPayoutPaise",
};

function clearCycleField(totals: ParsedCycleTotals, field: PayoutPendingField): void {
  if (field === "netPayoutPaise") return;
  totals[field] = null;
}

function pendingAmountFields(slots: readonly string[]): PayoutPendingField[] {
  const fields = new Set<PayoutPendingField>();
  for (const slotId of slots) {
    const suffix = slotId.split(".").at(-1) ?? "";
    const field = PAYOUT_FIELD_BY_SLOT[suffix];
    if (field) fields.add(field);
  }
  return PAYOUT_PENDING_FIELDS.filter((field) => fields.has(field));
}

function finish(
  platform: MetricPlatform,
  observed: ObservedReportIdentity,
  cycle: CycleFields,
  orders: ParsedPayoutOrder[],
  adjustments: ParsedAdjustment[],
  totals: ParsedCycleTotals,
  warnings: string[],
  pendingSlots: readonly string[] = [],
  labelFindings?: LabelChangeFinding[],
): ParsedPayoutFile {
  const checks = buildChecks(platform, orders, adjustments, totals, pendingSlots);
  const pendingFields = pendingAmountFields(pendingSlots);
  if (pendingFields.length > 0) {
    for (const order of orders) {
      order.pendingFields = pendingFields;
      for (const field of pendingFields) order[field] = null;
      if (pendingFields.includes("grossSalesPaise")) {
        order.itemTotalPaise = null;
        order.packagingPaise = null;
      }
    }
    totals.pendingFields = pendingFields;
    for (const field of pendingFields) clearCycleField(totals, field);
  }
  const skippedChecks = checks.filter((check) => check.skipped);
  const kept = checks.filter((check) => !check.skipped);
  return {
    observed,
    ...cycle,
    orders,
    adjustments: adjustments.map((row) => ({ ...row, bookedCycle: cycle.cycleId })),
    totals,
    checks: kept,
    warnings,
    ...(skippedChecks.length > 0 ? { skippedChecks } : {}),
    ...(labelFindings && labelFindings.length > 0 ? { labelFindings } : {}),
  };
}

/** Null when the GST Deduction slot is absent or this cell is blank. Zero is stored. */
function swiggyGstDeductionPaise(index: number | null, row: string[]): number | null {
  if (index == null) return null;
  const parsed = rupeesToPaise(cell(row, index));
  return parsed == null ? null : Math.abs(parsed);
}

/** A null GST deduction means Swiggy deducted the GST it collected. */
function amount(value: number | null | undefined): number {
  return value ?? 0;
}

function swiggyRecomputedNet(order: {
  cvPaise: number | null;
  gstCollectedPaise: number | null;
  gstDeductionPaise: number | null;
  commissionPaise: number | null;
  platformFeesPaise: number | null;
  taxesPaise: number | null;
  tdsPaise: number | null;
  tcsPaise: number | null;
  complaintsCancellationChargesPaise: number | null;
}): number {
  const gstCollected = amount(order.gstCollectedPaise);
  const gstDeduction = order.gstDeductionPaise ?? gstCollected;
  return (
    amount(order.cvPaise) +
    (gstCollected - gstDeduction) -
    amount(order.commissionPaise) -
    amount(order.platformFeesPaise) -
    amount(order.taxesPaise) -
    amount(order.tdsPaise) -
    amount(order.tcsPaise) -
    amount(order.complaintsCancellationChargesPaise)
  );
}

function buildChecks(
  _platform: MetricPlatform,
  orders: ParsedPayoutOrder[],
  adjustments: ParsedAdjustment[],
  totals: ParsedCycleTotals,
  pendingSlots: readonly string[] = [],
): PayoutCheck[] {
  const checks: PayoutCheck[] = [];
  const keep = (check: PayoutCheck) => {
    checks.push(
      checkDependsOnPending(check.key, pendingSlots)
        ? { ...check, skipped: true, reason: "pending_label", pass: false }
        : check,
    );
  };
  for (const order of orders) {
    const rebuilt = _platform === "swiggy" ? swiggyRecomputedNet(order) : order.recomputedNetPaise;
    if (order.netPayoutPaise == null) {
      keep({
        ...moneyCheck("net_payout_paise", rebuilt, 0),
        skipped: true,
        reason: "pending_label",
        pass: false,
      });
    } else {
      keep(moneyCheck("net_payout_paise", rebuilt, order.netPayoutPaise));
    }
  }
  const sum = (pick: (order: ParsedPayoutOrder) => number | null) =>
    orders.reduce((total, order) => total + amount(pick(order)), 0);
  const compare = (key: string, rebuilt: number, platformValue: number | null, count = false) => {
    if (platformValue == null) return;
    keep(count ? countCheck(key, rebuilt, platformValue) : moneyCheck(key, rebuilt, platformValue));
  };
  compare("payout_orders", orders.length, totals.orderCount, true);
  compare(
    "gross_sales_paise",
    sum((order) => order.grossSalesPaise),
    totals.grossSalesPaise,
  );
  compare(
    "discount_paise",
    sum((order) => order.discountPaise),
    totals.discountPaise,
  );
  compare(
    "cv_paise",
    sum((order) => order.cvPaise),
    totals.cvPaise,
  );
  compare(
    "commission_paise",
    sum((order) => order.commissionPaise),
    totals.commissionPaise,
  );
  compare(
    "platform_fees_paise",
    sum((order) => order.platformFeesPaise),
    totals.platformFeesPaise,
  );
  compare(
    "taxes_paise",
    sum((order) => order.taxesPaise),
    totals.taxesPaise,
  );
  compare(
    "tds_paise",
    sum((order) => order.tdsPaise),
    totals.tdsPaise,
  );
  compare(
    "tcs_paise",
    sum((order) => order.tcsPaise),
    totals.tcsPaise,
  );
  compare(
    "gst_collected_paise",
    sum((order) => order.gstCollectedPaise),
    totals.gstCollectedPaise,
  );
  compare(
    "complaints_cancellation_charges_paise",
    sum((order) => order.complaintsCancellationChargesPaise),
    totals.complaintsCancellationChargesPaise,
  );
  const ads = adjustments
    .filter((row) => isAds(row.type))
    .reduce((total, row) => total + row.amountPaise, 0);
  compare("ad_spend_paise", ads, totals.adSpendPaise);
  const deduction = adjustments.reduce((total, row) => total + row.amountPaise, 0);
  compare(
    "platform_net_payout_paise",
    sum((order) => order.netPayoutPaise) - deduction,
    totals.platformNetPayoutPaise,
  );
  if (totals.paidAmountPaise != null && orders.every((order) => order.paidAmountPaise != null)) {
    compare(
      "paid_amount_paise",
      orders.reduce((total, order) => total + (order.paidAmountPaise ?? 0), 0),
      totals.paidAmountPaise,
    );
  }
  return checks;
}

function moneyCheck(key: string, rebuilt: number, platformValue: number): PayoutCheck {
  const gap = Math.abs(rebuilt - platformValue);
  return {
    key,
    rebuiltValue: rebuilt,
    platformValue,
    gap,
    tolerance: PAISE_SUM_TOLERANCE,
    pass: gap <= PAISE_SUM_TOLERANCE,
  };
}

function countCheck(key: string, rebuilt: number, platformValue: number): PayoutCheck {
  const gap = Math.abs(rebuilt - platformValue);
  return { key, rebuiltValue: rebuilt, platformValue, gap, tolerance: 0, pass: gap === 0 };
}

function stampAdjustmentKeys(
  rows: Array<ParsedAdjustment & { sourceRow: number }>,
  sheet: string,
): ParsedAdjustment[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const invoice = row.invoiceId.trim();
    const slot = invoice || `${sheet}#${row.sourceRow}`;
    const count = (seen.get(`${row.type}\0${slot}`) ?? 0) + 1;
    seen.set(`${row.type}\0${slot}`, count);
    const invoiceId = invoice && count === 1 ? invoice : count === 1 ? slot : `${slot}#${count}`;
    return {
      type: row.type,
      invoiceId,
      periodFrom: row.periodFrom,
      periodTo: row.periodTo,
      amountPaise: row.amountPaise,
      bookedCycle: row.bookedCycle,
    };
  });
}

function zomatoAdjustments(rows: string[][], book?: LabelBook): ParsedAdjustment[] {
  let section = "";
  let header: string[] | null = null;
  const found: Array<ParsedAdjustment & { sourceRow: number }> = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] ?? [];
    const joined = row.map(norm).filter(Boolean).join(" ");
    if (/^[a-d]\)/.test(joined) || joined.startsWith("section ")) {
      section = joined;
      header = null;
      continue;
    }
    if (joined.includes("total deductions") || joined.startsWith("total ")) {
      header = null;
      continue;
    }
    if (col(row, "type") != null && (col(row, "adjusted") != null || col(row, "amount") != null)) {
      header = row;
      continue;
    }
    if (!header || !section) continue;
    const columns = header;
    const type = cell(
      row,
      columnFor(book, columns, "zomato.payout.order_level.adjustment_type", () =>
        col(columns, "type"),
      ),
    );
    if (!type || norm(type).startsWith("total")) continue;
    const amount = costPaise(
      cell(
        row,
        columnFor(
          book,
          columns,
          "zomato.payout.order_level.adjustment_amount",
          () => col(columns, "adjusted") ?? col(columns, "total amount"),
        ),
      ),
    );
    if (!amount) continue;
    const period = inclusiveRange(
      cell(
        row,
        columnFor(
          book,
          columns,
          "zomato.payout.order_level.adjustment_period",
          () => col(columns, "period") ?? col(columns, "deduction"),
        ),
      ),
    );
    if (!period) continue;
    found.push({
      type: type.trim(),
      invoiceId: cell(
        row,
        columnFor(
          book,
          columns,
          "zomato.payout.order_level.adjustment_invoice",
          () => col(columns, "invoice") ?? col(columns, "campaign"),
        ),
      ).trim(),
      periodFrom: period.start,
      periodTo: period.end,
      amountPaise: amount,
      bookedCycle: "",
      sourceRow: index + 1,
    });
  }
  return stampAdjustmentKeys(found, "addition deductions");
}

/** Breakup cells win. A missing order column stays null instead of becoming zero. */
function fillMissingZomatoTotals(
  totals: ParsedCycleTotals,
  orders: ParsedPayoutOrder[],
  adjustments: ParsedAdjustment[],
  present: {
    sales: boolean;
    discounts: boolean;
    commission: boolean;
    fees: boolean;
    taxes: boolean;
    tds: boolean;
    tcs: boolean;
    gst: boolean;
  },
): void {
  const sum = (pick: (order: ParsedPayoutOrder) => number | null) =>
    orders.reduce((total, order) => total + (pick(order) ?? 0), 0);
  const fill = (
    field:
      | "grossSalesPaise"
      | "discountPaise"
      | "commissionPaise"
      | "platformFeesPaise"
      | "taxesPaise"
      | "tdsPaise"
      | "tcsPaise"
      | "gstCollectedPaise",
    known: boolean,
    pick: (order: ParsedPayoutOrder) => number | null,
  ) => {
    if (!known || totals[field] != null) return;
    totals[field] = sum(pick);
  };
  fill("grossSalesPaise", present.sales, (order) => order.grossSalesPaise);
  fill("discountPaise", present.discounts, (order) => order.discountPaise);
  fill("commissionPaise", present.commission, (order) => order.commissionPaise);
  fill("platformFeesPaise", present.fees, (order) => order.platformFeesPaise);
  fill("taxesPaise", present.taxes, (order) => order.taxesPaise);
  fill("tdsPaise", present.tds, (order) => order.tdsPaise);
  fill("tcsPaise", present.tcs, (order) => order.tcsPaise);
  fill("gstCollectedPaise", present.gst, (order) => order.gstCollectedPaise);
  if (totals.adSpendPaise == null) {
    const ads = adjustments.filter((row) => isAds(row.type));
    if (ads.length > 0) {
      totals.adSpendPaise = ads.reduce((total, row) => total + row.amountPaise, 0);
    }
  }
}

function zomatoTotals(rows: string[][], book?: LabelBook): ParsedCycleTotals {
  const header = headerRow(rows, "particular");
  const totals = emptyTotals();
  if (!header) return totals;
  const labelCol = col(header.header, "particular") ?? 0;
  const totalCol = col(header.header, "total") ?? header.header.length - 1;
  const lookup = rows.slice(header.index + 1).map((row) => ({
    label: norm(cell(row, labelCol)),
    amount: cell(row, totalCol),
  }));
  const labels = lookup.map((row) => row.label);
  const pick = (slot: string, accept: (label: string) => boolean) => {
    const indexes = book
      ? resolveColumns(labels, book, slot)
      : lookup.flatMap((row, index) => (accept(row.label) ? [index] : []));
    for (const index of indexes) {
      const amount = lookup[index]?.amount;
      if (amount != null && rupeesToPaise(amount) != null) return costPaise(amount);
    }
    return null;
  };
  const signed = (slot: string, accept: (label: string) => boolean) => {
    const indexes = book
      ? resolveColumns(labels, book, slot)
      : lookup.flatMap((row, index) => (accept(row.label) ? [index] : []));
    for (const index of indexes) {
      const amount = lookup[index]?.amount;
      if (amount != null && rupeesToPaise(amount) != null) return signedPaise(amount);
    }
    return null;
  };
  const orderCountIndexes = book
    ? resolveColumns(labels, book, "zomato.payout.breakup.order_count")
    : lookup.flatMap((row, index) => (row.label.includes("number of orders") ? [index] : []));
  totals.orderCount = countCell(lookup[orderCountIndexes[0] ?? -1]?.amount ?? "");
  const subtotal = pick("zomato.payout.order_level.subtotal", (label) =>
    label.includes("subtotal"),
  );
  const packaging = pick("zomato.payout.order_level.packaging", (label) =>
    label.includes("packaging"),
  );
  totals.grossSalesPaise =
    subtotal == null && packaging == null ? null : (subtotal ?? 0) + (packaging ?? 0);
  const promo = pick(
    "zomato.payout.order_level.promo_discount",
    (label) => label.includes("discount") && label.includes("promo"),
  );
  const other = pick(
    "zomato.payout.order_level.other_discount",
    (label) => label.includes("restaurant discount") && !label.includes("promo"),
  );
  totals.discountPaise = promo == null && other == null ? null : (promo ?? 0) + (other ?? 0);
  totals.commissionPaise = pick(
    "zomato.payout.order_level.service_fee",
    (label) => label.includes("service fee") && !label.includes("payment") && !label.includes("%"),
  );
  totals.platformFeesPaise = pick(
    "zomato.payout.order_level.payment_fee",
    (label) =>
      label.includes("payment mechanism") && !label.includes("service") && !label.includes("tax"),
  );
  totals.taxesPaise = pick("zomato.payout.order_level.taxes", (label) =>
    label.includes("taxes on service"),
  );
  totals.tdsPaise = pick("zomato.payout.order_level.tds", (label) => label.includes("tds"));
  totals.tcsPaise = pick(
    "zomato.payout.breakup.tcs",
    (label) =>
      label.includes("tax collected at source") ||
      (label.includes("tcs") && label.includes("igst")),
  );
  totals.gstCollectedPaise = pick("zomato.payout.order_level.gst_collected", (label) =>
    label.includes("gst collected"),
  );
  totals.complaintsCancellationChargesPaise = pick(
    "zomato.payout.order_level.complaints",
    isZomatoComplaintCancellationLine,
  );
  totals.adSpendPaise = pick("zomato.payout.breakup.ad_spend", (label) =>
    label.includes("total ads"),
  );
  totals.platformNetPayoutPaise = signed("zomato.payout.breakup.net_payout", (label) =>
    label.includes("net payout"),
  );
  totals.paidAmountPaise = signed(
    "zomato.payout.breakup.paid_amount",
    (label) => label === "amount settled" || label.startsWith("amount settled"),
  );
  const cv = totals.grossSalesPaise;
  const discount = totals.discountPaise;
  totals.cvPaise = cv == null || discount == null ? null : cv - discount;
  return totals;
}

function swiggyGrowthAdjustments(
  rows: string[][],
  period: { start: string; end: string },
  book?: LabelBook,
): ParsedAdjustment[] {
  let header: string[] | null = null;
  const found: Array<ParsedAdjustment & { sourceRow: number }> = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] ?? [];
    if (
      col(row, "period from") != null &&
      (col(row, "adjustment type") != null || col(row, "type") != null)
    ) {
      header = row;
      continue;
    }
    if (!header) continue;
    const columns = header;
    const type = cell(
      row,
      columnFor(
        book,
        columns,
        "swiggy.payout_annexure.breakup.adjustment_type",
        () => col(columns, "adjustment type") ?? col(columns, "type"),
      ),
    ).trim();
    if (!type || norm(type).startsWith("total")) continue;
    const settled = rupeesToPaise(
      cell(
        row,
        columnFor(book, columns, "swiggy.payout_annexure.breakup.settled_amount", () =>
          col(columns, "settled"),
        ),
      ),
    );
    const total = rupeesToPaise(
      cell(
        row,
        columnFor(book, columns, "swiggy.payout_annexure.breakup.total_amount", () =>
          col(columns, "total amount"),
        ),
      ),
    );
    const amount =
      settled != null && settled !== 0 ? Math.abs(settled) : total == null ? 0 : Math.abs(total);
    if (!amount) continue;
    const from = parseCivilDate(
      cell(
        row,
        columnFor(book, columns, "swiggy.payout_annexure.breakup.period_from", () =>
          col(columns, "period from"),
        ),
      ),
      null,
    );
    const to = parseCivilDate(
      cell(
        row,
        columnFor(book, columns, "swiggy.payout_annexure.breakup.period_to", () =>
          col(columns, "period to"),
        ),
      ),
      null,
    );
    found.push({
      type,
      invoiceId: cell(
        row,
        columnFor(book, columns, "swiggy.payout_annexure.breakup.invoice", () =>
          col(columns, "invoice"),
        ),
      ).trim(),
      periodFrom: from ?? period.start,
      periodTo: to ? addIsoDays(to, 1) : period.end,
      amountPaise: amount,
      bookedCycle: "",
      sourceRow: index + 1,
    });
  }
  return found.length > 0 ? stampAdjustmentKeys(found, "growth") : swiggyAdjustments(rows, period);
}

function swiggyAdjustments(
  rows: string[][],
  period: { start: string; end: string },
): ParsedAdjustment[] {
  const header = headerRow(rows, "particular");
  if (!header) return [];
  const labelCol = col(header.header, "particular") ?? 0;
  const codeCol = Math.max(0, labelCol - 1);
  const totalCol = col(header.header, "total") ?? header.header.length - 1;
  let section = "";
  const found: Array<ParsedAdjustment & { sourceRow: number }> = [];
  for (let index = header.index + 1; index < rows.length; index += 1) {
    const row = rows[index] ?? [];
    const code = cell(row, codeCol).trim();
    const label = cell(row, labelCol).trim();
    if (!label) continue;
    if (/^[A-G]$/.test(code)) section = code;
    if (section !== "D" && section !== "E") continue;
    if (code === section) continue;
    const amount = costPaise(cell(row, totalCol));
    if (!amount) continue;
    if (section === "E" && !isAds(label)) continue;
    found.push({
      type: label,
      invoiceId: "",
      periodFrom: period.start,
      periodTo: period.end,
      amountPaise: amount,
      bookedCycle: "",
      sourceRow: index + 1,
    });
  }
  return stampAdjustmentKeys(found, "payout breakup");
}

function swiggyTotals(rows: string[][], book?: LabelBook): ParsedCycleTotals {
  const header = headerRow(rows, "particular");
  const totals = emptyTotals();
  if (!header) return totals;
  const labelCol = col(header.header, "particular") ?? 0;
  const totalCol = col(header.header, "total") ?? header.header.length - 1;
  const lookup = rows.slice(header.index + 1).map((row) => ({
    label: norm(cell(row, labelCol)),
    amount: cell(row, totalCol),
  }));
  const labels = lookup.map((row) => row.label);
  const indexesFor = (slot: string, accept: (label: string) => boolean) =>
    book
      ? resolveColumns(labels, book, slot)
      : lookup.flatMap((row, index) => (accept(row.label) ? [index] : []));
  const pick = (slot: string, accept: (label: string) => boolean) => {
    const index = indexesFor(slot, accept)[0];
    return index == null ? null : costPaise(lookup[index]?.amount ?? "");
  };
  const orderCount = indexesFor(
    "swiggy.payout_annexure.breakup.order_count",
    (label) => label === "orders" || label.includes("number of orders"),
  )[0];
  totals.orderCount = countCell(lookup[orderCount ?? -1]?.amount ?? "");
  const item = pick("swiggy.payout_annexure.order_level.item_total", (label) =>
    label.includes("item total"),
  );
  const packaging = pick("swiggy.payout_annexure.order_level.packaging", (label) =>
    label.includes("packaging"),
  );
  totals.grossSalesPaise =
    item == null && packaging == null ? null : (item ?? 0) + (packaging ?? 0);
  const discountIndexes = indexesFor(
    "swiggy.payout_annexure.breakup.restaurant_discount",
    (label) => label.includes("restaurant discount"),
  );
  const discountRows = discountIndexes
    .map((index) => lookup[index])
    .filter((row) => row != null && rupeesToPaise(row.amount) != null);
  totals.discountPaise =
    discountRows.length === 0
      ? null
      : discountRows.reduce((total, row) => total + costPaise(row?.amount ?? ""), 0);
  const fees = pick("swiggy.payout_annexure.breakup.swiggy_fees", (label) =>
    label.includes("swiggy fees"),
  );
  const commission = pick("swiggy.payout_annexure.breakup.commission", (label) =>
    label.includes("commission"),
  );
  totals.commissionPaise = commission;
  totals.platformFeesPaise =
    fees == null ? null : commission == null ? fees : Math.max(0, fees - commission);
  totals.taxesPaise = pick("swiggy.payout_annexure.order_level.gst_on_fees", (label) =>
    label.includes("gst on service"),
  );
  totals.tdsPaise = pick("swiggy.payout_annexure.breakup.tds", (label) => label.includes("tds"));
  totals.tcsPaise = pick("swiggy.payout_annexure.breakup.tcs", (label) => label.includes("tcs"));
  totals.gstCollectedPaise = pick("swiggy.payout_annexure.order_level.gst_collected", (label) =>
    label.includes("gst collected"),
  );
  totals.complaintsCancellationChargesPaise = pick(
    "swiggy.payout_annexure.breakup.complaints",
    (label) => label.includes("complaint"),
  );
  const growth = indexesFor("swiggy.payout_annexure.breakup.ad_spend", (label) =>
    label.includes("growth"),
  );
  const ads =
    book == null
      ? lookup.flatMap((row, index) => (row.label.includes("ads") ? [index] : []))
      : growth;
  const adIndex = book ? growth[0] : (growth[0] ?? ads[0]);
  totals.adSpendPaise = adIndex == null ? null : costPaise(lookup[adIndex]?.amount ?? "");
  const netIndex = indexesFor(
    "swiggy.payout_annexure.breakup.net_payout",
    (label) => label.startsWith("net payout") || label === "g",
  )[0];
  const net = netIndex == null ? undefined : lookup[netIndex];
  totals.platformNetPayoutPaise = net
    ? signedPaise(net.amount)
    : pick("swiggy.payout_annexure.breakup.net_payout", (label) => label.includes("net payout"));
  totals.cvPaise =
    totals.grossSalesPaise == null || totals.discountPaise == null
      ? null
      : totals.grossSalesPaise - totals.discountPaise;
  return totals;
}

function emptyTotals(): ParsedCycleTotals {
  return {
    orderCount: null,
    grossSalesPaise: null,
    discountPaise: null,
    cvPaise: null,
    commissionPaise: null,
    platformFeesPaise: null,
    taxesPaise: null,
    tdsPaise: null,
    tcsPaise: null,
    gstCollectedPaise: null,
    complaintsCancellationChargesPaise: null,
    adSpendPaise: null,
    platformNetPayoutPaise: null,
    paidAmountPaise: null,
    pendingFields: [],
  };
}

function cycleFromOrders(
  restaurantId: string,
  platform: MetricPlatform,
  range: { start: string; end: string },
  orders: ParsedPayoutOrder[],
): CycleFields {
  return {
    cycleId: `${platform}:${restaurantId}:${range.start}:${range.end}`,
    cycleStart: range.start,
    cycleEnd: range.end,
    settlementStatus: orders.some((order) => order.settlementStatus === "pending")
      ? "pending"
      : "settled",
    settlementDate: mode(
      orders.flatMap((order) => (order.settlementDate ? [order.settlementDate] : [])),
    ),
    utrLast4: mode(orders.flatMap((order) => (order.utrLast4 ? [order.utrLast4] : []))),
  };
}

function zomatoIdentity(
  summary: string[][],
  hidden: string[][],
): { restaurantId: string; observed: ObservedReportIdentity } {
  const labeled = labeledIdentity(summary);
  if (labeled.restaurantId) return labeled;
  const row = hidden.find((cells) => cells.some((value) => value.trim())) ?? [];
  const restaurantId = (row[5] ?? "").trim().replace(/\.0$/, "");
  const place = placeFromAddress(row[9] ?? "");
  return {
    restaurantId,
    observed: {
      restaurantId,
      name: (row[8] ?? "").trim(),
      city: place.city,
      area: place.area,
      periods: [],
    },
  };
}

function labeledIdentity(rows: string[][]): {
  restaurantId: string;
  observed: ObservedReportIdentity;
} {
  let restaurantId = "";
  let name = "";
  let city = "";
  let area = "";
  for (const row of rows) {
    for (let index = 0; index < row.length; index += 1) {
      const label = norm(row[index] ?? "");
      const value = (row[index + 1] ?? "").trim();
      if (!value || norm(value) === "#ref!") continue;
      if (label.includes("restaurant id") || label === "res. id" || label === "res id")
        restaurantId = value;
      else if (label === "res name" || (label.includes("name") && !name)) name = value;
      else if (label === "city") city = value;
      else if (label === "area" || label === "subzone") area = value;
      else if (label === "address") {
        const place = placeFromAddress(value);
        if (!city) city = place.city;
        if (!area) area = place.area;
      }
    }
  }
  return {
    restaurantId: restaurantId.replace(/\.0$/, ""),
    observed: { restaurantId, name, city, area, periods: [] },
  };
}

function placeFromAddress(address: string): { city: string; area: string } {
  const parts = address
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const state = parts.findIndex((part) => /\bstate\b|\d{6}/i.test(part));
  if (state <= 0) return { city: "", area: "" };
  return { city: parts[state - 1] ?? "", area: state > 1 ? (parts[state - 2] ?? "") : "" };
}

function swiggyIdentity(rows: string[][]): {
  restaurantId: string;
  observed: ObservedReportIdentity;
} {
  const lines = rows
    .map((row) =>
      row
        .map((value) => value.trim())
        .filter(Boolean)
        .join(" "),
    )
    .filter(Boolean);
  const idIndex = lines.findIndex((line) => /rest\.?\s*id\s*[-:]/i.test(line));
  const idLine = idIndex >= 0 ? lines[idIndex] : "";
  const id = idLine?.match(/rest\.?\s*id\s*[-:]\s*(\S+)/i);
  const restaurantId = id?.[1]?.replace(/\.0$/, "") ?? "";
  const before = lines.slice(0, Math.max(idIndex, 0));
  const name = before.at(-3) ?? "";
  const area = before.length >= 2 ? (before.at(-2) ?? "") : "";
  const city = before.length >= 1 ? (before.at(-1) ?? "") : "";
  return { restaurantId, observed: { restaurantId, name, city, area, periods: [] } };
}

function swiggyPeriod(
  rows: string[][],
): { startDay: number; startMonth: number; endDay: number; endMonth: number } | null {
  for (const row of rows) {
    const joined = row.join(" ");
    const match = joined.match(
      /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s*[-–]\s*(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)/,
    );
    if (!match?.[1] || !match[2] || !match[3] || !match[4]) continue;
    const startMonth = monthIndex(match[2]);
    const endMonth = monthIndex(match[4]);
    if (startMonth == null || endMonth == null) continue;
    return {
      startDay: Number(match[1]),
      startMonth,
      endDay: Number(match[3]),
      endMonth,
    };
  }
  return null;
}

function correctSwiggyPeriod(
  printed: { startDay: number; startMonth: number; endDay: number; endMonth: number },
  orderDates: string[],
): { start: string; end: string; year: number } {
  const years = orderDates.map((date) => Number(date.slice(0, 4)));
  const year = mode(years.map(String));
  const baseYear = Number(year ?? orderDates[0]?.slice(0, 4) ?? "2026");
  const plain = inclusiveToRange(
    isoDate(baseYear, printed.startMonth, printed.startDay),
    isoDate(
      baseYear + (printed.endMonth < printed.startMonth ? 1 : 0),
      printed.endMonth,
      printed.endDay,
    ),
  );
  const shifted = {
    start: addIsoDays(plain.start, 1),
    end: addIsoDays(plain.end, 1),
  };
  const min = [...orderDates].sort()[0] ?? plain.start;
  const maxExclusive = addIsoDays([...orderDates].sort().at(-1) ?? plain.start, 1);
  if (min === shifted.start && maxExclusive === shifted.end) {
    return { ...shifted, year: Number(shifted.start.slice(0, 4)) };
  }
  if (min === plain.start && maxExclusive === plain.end) return { ...plain, year: baseYear };
  return { start: min, end: maxExclusive, year: Number(min.slice(0, 4)) };
}

function paidColumn(header: string[]): number | null {
  const found = header.findIndex((value) => {
    const label = norm(value);
    if (label.includes("unsettled")) return false;
    return (
      label.includes("amount settled") ||
      label.includes("settled amount") ||
      label.includes("amount paid") ||
      label === "paid amount"
    );
  });
  return found < 0 ? null : found;
}

function applyPaidTotal(
  totals: ParsedCycleTotals,
  orders: ParsedPayoutOrder[],
  summary: number | null,
): void {
  if (summary != null) {
    totals.paidAmountPaise = summary;
    return;
  }
  if (totals.paidAmountPaise != null) return;
  if (orders.length > 0 && orders.every((order) => order.paidAmountPaise != null)) {
    totals.paidAmountPaise = orders.reduce(
      (total, order) => total + (order.paidAmountPaise ?? 0),
      0,
    );
  }
}

/** Zomato Amount Settled is often an unevaluated formula with a stale cached 0. */
function applyZomatoPaidTotal(
  totals: ParsedCycleTotals,
  sheets: Map<string, string[][]>,
  worksheets: Map<string, Worksheet>,
  summary: number | null,
): void {
  const orderRows = sheets.get("order level") ?? sheetNamed(sheets, "order", "level") ?? [];
  if (zomatoHasOutstandingSettlement(orderRows)) {
    totals.paidAmountPaise = null;
    return;
  }
  const breakup = worksheetNamed(worksheets, "payout breakup");
  const printed = readAmountSettledCell(breakup);
  if (printed.kind === "number") {
    totals.paidAmountPaise = printed.paise;
    return;
  }
  if (printed.kind === "formula" && printed.paise != null && printed.paise !== 0) {
    totals.paidAmountPaise = printed.paise;
    return;
  }
  const recovered = recoverZomatoAmountSettled(
    sheets.get("order level") ?? sheetNamed(sheets, "order", "level") ?? [],
    sheets.get("addition deductions details") ?? sheetNamed(sheets, "addition", "deduction") ?? [],
  );
  if (recovered != null) {
    totals.paidAmountPaise = recovered;
    return;
  }
  if (summary != null) {
    totals.paidAmountPaise = summary;
    return;
  }
}

/**
 * Payout Breakup F59 = D59 + E59, Zomato's Amount Settled total.
 *
 * D59 (Delivered): sum of DELIVERED Settled payouts
 * + (Partial/Pending payouts − Unsettled Amount)
 * + Total Additions − Total Ads & misc − Total Hyperpure − Total deductions,
 * using the Addition Deductions *Adjusted amount* column (H).
 * E59 applies the same settlement math to CANCELLED, REJECTED, and TIMEDOUT,
 * so settled cancellation refunds are included in paid and tie to expected.
 */
function recoverZomatoAmountSettled(orders: string[][], additions: string[][]): number | null {
  const header = headerRow(orders, "order status");
  if (!header) return null;
  const statusCol = colIncludes(header.header, "order status");
  const payoutCol =
    colIncludes(header.header, "order level payout") ??
    colIncludes(header.header, "order-level payout");
  if (statusCol == null || payoutCol == null) return null;
  const settleCol = colIncludes(header.header, "settlement status");
  const unsettledCol = colIncludes(header.header, "unsettled amount");
  let delivered = 0n;
  let cancelled = 0n;
  let sawPayout = false;
  for (const row of orders.slice(header.index + 1)) {
    const status = norm(cell(row, statusCol));
    if (!status) continue;
    const payout = rupeesToScaled(cell(row, payoutCol));
    if (payout == null && !cell(row, payoutCol).trim()) continue;
    sawPayout = true;
    const amount = payout ?? 0n;
    const settle = settleCol == null ? "settled" : norm(cell(row, settleCol));
    const unsettled = unsettledCol == null ? 0n : (rupeesToScaled(cell(row, unsettledCol)) ?? 0n);
    const settledPortion = settledPayoutPortion(settle, amount, unsettled);
    if (settledPortion == null) continue;
    if (status === "delivered") delivered += settledPortion;
    else if (status === "cancelled" || status === "rejected" || status === "timedout") {
      cancelled += settledPortion;
    }
  }
  if (!sawPayout) return null;
  const added = additionAdjustedScaled(additions, "total additions");
  const ads = additionAdjustedScaled(additions, "total ads & miscellaneous services");
  const hyperpure = additionAdjustedScaled(additions, "total hyperpure");
  const deductions = additionAdjustedScaled(additions, "total deductions");
  return scaledRupeesToPaise(delivered + cancelled + added - ads - hyperpure - deductions);
}

function settledPayoutPortion(
  settlement: string,
  payoutScaled: bigint,
  unsettledScaled: bigint,
): bigint | null {
  if (settlement === "settled") return payoutScaled;
  if (settlement === "partial" || settlement === "pending") return payoutScaled - unsettledScaled;
  return null;
}

function additionAdjustedScaled(rows: string[][], label: string): bigint {
  if (rows.length === 0) return 0n;
  let header: string[] | null = null;
  let total = 0n;
  let found = false;
  for (const row of rows) {
    if (col(row, "type") != null && (col(row, "adjusted") != null || col(row, "amount") != null)) {
      header = row;
      continue;
    }
    const type = header
      ? norm(cell(row, col(header, "type") ?? 0))
      : norm(row.find((value) => value.trim()) ?? "");
    if (type !== label) continue;
    const amount = header
      ? cell(row, col(header, "adjusted") ?? col(header, "amount") ?? -1)
      : (row.find((value, index) => index > 0 && rupeesToScaled(value) != null) ?? "");
    const scaled = rupeesToScaled(amount);
    if (scaled != null) total += scaled;
    found = true;
  }
  return found ? total : 0n;
}

/** True when any order is still pending/partial or still carries an unsettled amount. */
function zomatoHasOutstandingSettlement(orders: string[][]): boolean {
  const header = headerRow(orders, "order status");
  if (!header) return false;
  const settleCol = colIncludes(header.header, "settlement status");
  const unsettledCol = colIncludes(header.header, "unsettled amount");
  if (settleCol == null && unsettledCol == null) return false;
  for (const row of orders.slice(header.index + 1)) {
    const settle = settleCol == null ? "" : norm(cell(row, settleCol));
    if (
      settle === "pending" ||
      settle === "partial" ||
      settle === "unsettled" ||
      settle === "processing"
    ) {
      return true;
    }
    const unsettled = unsettledCol == null ? 0n : (rupeesToScaled(cell(row, unsettledCol)) ?? 0n);
    if (unsettled > 0n) return true;
  }
  return false;
}

function readAmountSettledCell(sheet: Worksheet | undefined): {
  kind: "number" | "formula" | "blank";
  paise: number | null;
} {
  if (!sheet) return { kind: "blank", paise: null };
  let header: { particular: number; total: number; row: number } | null = null;
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (header) return;
    const texts = rowTexts(row);
    const particular = col(texts, "particular");
    const total = col(texts, "total");
    if (particular != null && total != null) {
      header = { particular, total, row: rowNumber };
    }
  });
  if (!header) return { kind: "blank", paise: null };
  let found: { kind: "number" | "formula" | "blank"; paise: number | null } | null = null;
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (found || rowNumber <= header!.row) return;
    const texts = rowTexts(row);
    const label = norm(texts[header!.particular] ?? "");
    if (label !== "amount settled" && !label.startsWith("amount settled")) return;
    found = inspectMoneyCell(row.getCell(header!.total + 1));
  });
  return found ?? { kind: "blank", paise: null };
}

function rowTexts(row: { values: CellValue[] | { [key: string]: CellValue } }): string[] {
  const values = row.values as CellValue[];
  const width = Array.isArray(values) ? values.length : 0;
  const cells: string[] = [];
  for (let index = 1; index < width; index += 1) cells.push(cellText(values[index]));
  return cells;
}

function inspectMoneyCell(cell: Cell): {
  kind: "number" | "formula" | "blank";
  paise: number | null;
} {
  const value = cell.value;
  if (value == null || value === "") return { kind: "blank", paise: null };
  const formula =
    (typeof value === "object" && value && "formula" in value
      ? String((value as { formula: unknown }).formula)
      : "") || (typeof cell.formula === "string" ? cell.formula : "");
  if (formula) {
    const result =
      typeof value === "object" && value && "result" in value
        ? (value as { result: unknown }).result
        : undefined;
    return {
      kind: "formula",
      paise: rupeesToPaise(result) ?? rupeesToPaise(cellText(result as CellValue)),
    };
  }
  const paise = rupeesToPaise(cellText(value as CellValue));
  if (paise == null) return { kind: "blank", paise: null };
  return { kind: "number", paise };
}

function worksheetNamed(
  sheets: Map<string, Worksheet>,
  ...needles: string[]
): Worksheet | undefined {
  for (const [name, sheet] of sheets) {
    if (needles.every((needle) => name.includes(needle))) return sheet;
  }
  return undefined;
}

function summaryPaid(rows: string[][]): number | null {
  return (
    labeledMoney(rows, "amount settled") ??
    labeledMoney(rows, "total payout") ??
    labeledMoney(rows, "payout amount")
  );
}

function summarySettlementDate(rows: string[][], year: number | null): string | null {
  const text =
    labeledText(rows, "payout settlement date") ||
    labeledText(rows, "settlement date") ||
    labeledText(rows, "payout date");
  return text ? parseCivilDate(text, year) : null;
}

function labeledMoney(rows: string[][], needle: string): number | null {
  const value = labeledText(rows, needle);
  return value ? rupeesToPaise(value) : null;
}

function labeledText(rows: string[][], needle: string): string {
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex] ?? [];
    for (let index = 0; index < row.length; index += 1) {
      const label = norm(row[index] ?? "");
      if (!label.includes(needle) || label === "#ref!") continue;
      const next = (row[index + 1] ?? "").trim();
      if (next && norm(next) !== "#ref!") return next;
      const below = (rows[rowIndex + 1]?.[index] ?? "").trim();
      if (below && norm(below) !== "#ref!") return below;
      const inline = (row[index] ?? "").replace(/^[^:：-]*[:：-]\s*/, "").trim();
      if (inline && norm(inline) !== label && norm(inline) !== "#ref!") return inline;
    }
  }
  return "";
}

function firstRange(rows: string[][]): { start: string; end: string; year: number } | null {
  for (const row of rows) {
    const range = inclusiveRange(row.join(" "));
    if (range) return { ...range, year: Number(range.start.slice(0, 4)) };
  }
  return null;
}

function inclusiveRange(text: string): { start: string; end: string } | null {
  const match = text.match(
    /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{2,4})\s*[-–]\s*(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{2,4})/,
  );
  if (!match?.[1] || !match[2] || !match[3] || !match[4] || !match[5] || !match[6]) return null;
  const startMonth = monthIndex(match[2]);
  const endMonth = monthIndex(match[5]);
  if (startMonth == null || endMonth == null) return null;
  const start = isoDate(expandYear(match[3]), startMonth, Number(match[1]));
  const endInclusive = isoDate(expandYear(match[6]), endMonth, Number(match[4]));
  return { start, end: addIsoDays(endInclusive, 1) };
}

function expandYear(year: string): number {
  const value = Number(year);
  if (year.length === 4) return value;
  return value >= 70 ? 1900 + value : 2000 + value;
}

function inclusiveToRange(start: string, endInclusive: string): { start: string; end: string } {
  return { start, end: addIsoDays(endInclusive, 1) };
}

function parseCivilDate(input: string, fallbackYear: number | null): string | null {
  const text = input.trim();
  if (!text || norm(text) === "#ref!") return null;
  let match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match?.[1] && match[2] && match[3]) return `${match[1]}-${match[2]}-${match[3]}`;
  match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (match?.[1] && match[2] && match[3])
    return isoDate(Number(match[3]), Number(match[2]), Number(match[1]));
  match = text.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)(?:\s+(\d{4}))?/);
  if (match?.[1] && match[2]) {
    const month = monthIndex(match[2]);
    const year = match[3] ? Number(match[3]) : fallbackYear;
    if (month == null || year == null) return null;
    return isoDate(year, month, Number(match[1]));
  }
  return null;
}

function isoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function monthIndex(name: string): number | null {
  const found = MONTHS.findIndex((month) => month.startsWith(name.toLowerCase().slice(0, 3)));
  return found < 0 ? null : found + 1;
}

function hashCustomer(id: string, salt: string | null): string | null {
  const trimmed = id.trim();
  if (!trimmed || norm(trimmed) === "#ref!" || !salt) return null;
  return createHmac("sha256", salt).update(trimmed).digest("hex");
}

function orderStatus(value: string): string {
  const text = value.trim().toUpperCase();
  if (text.includes("CANCEL")) return "CANCELLED";
  if (text.includes("REJECT")) return "REJECTED";
  if (text.includes("DELIVER")) return "DELIVERED";
  return text || "UNKNOWN";
}

function inferSettlement(value: string, date: string | null): "settled" | "pending" {
  const text = norm(value);
  if (
    text === "pending" ||
    text === "processing" ||
    text === "unsettled" ||
    text === "estimated" ||
    text === "partial"
  ) {
    return "pending";
  }
  if (text === "paid" || text === "settled" || text === "success") return "settled";
  if (!text) return date ? "settled" : "pending";
  return "pending";
}

function flag(value: string): boolean | null {
  const text = norm(value);
  if (!text) return null;
  if (["yes", "y", "true", "1", "accurate"].includes(text)) return true;
  if (["no", "n", "false", "0", "inaccurate"].includes(text)) return false;
  return null;
}

function swiggyCategory(value: string): string | null {
  return swiggyChannelCategory(value);
}

function isAds(label: string): boolean {
  return /\b(ads?|advertis\w*|cpc|sponsored|hyperboost|marketing)\b|top picks|co-branded/i.test(
    label,
  );
}

function withPeriod(
  observed: ObservedReportIdentity,
  start: string,
  end: string,
): ObservedReportIdentity {
  return { ...observed, periods: [{ start, end, label: "payout" }] };
}

function mode(values: string[]): string | null {
  if (values.length === 0) return null;
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return (
    [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null
  );
}

function isJunk(value: string): boolean {
  const text = norm(value);
  return !text || text === "#ref!" || text === "order id";
}

function blankToNull(value: string): string | null {
  const text = value.trim();
  return text && norm(text) !== "#ref!" ? text : null;
}

function grid(sheet: Worksheet): string[][] {
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = row.values as CellValue[];
    const width = Array.isArray(values) ? values.length : 0;
    const cells: string[] = [];
    for (let index = 1; index < width; index += 1) cells.push(cellText(values[index]));
    if (cells.some((value) => value.trim() !== "")) rows.push(cells);
  });
  return rows;
}

function cellText(value: CellValue): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("");
    }
    if ("result" in value) return cellText(value.result as CellValue);
    if ("text" in value && typeof value.text === "string") return value.text;
    return "";
  }
  return String(value);
}

function headerRow(
  rows: string[][],
  ...needles: string[]
): { index: number; header: string[] } | null {
  for (let index = 0; index < rows.length; index += 1) {
    const header = rows[index] ?? [];
    if (needles.every((needle) => col(header, needle) != null)) return { index, header };
  }
  return null;
}

function col(header: string[], needle: string): number | null {
  const found = header.findIndex((value) => norm(value).includes(needle));
  return found < 0 ? null : found;
}

function colIncludes(header: string[], ...needles: string[]): number | null {
  const found = header.findIndex((value) => {
    const label = norm(value);
    return needles.every((needle) => label.includes(needle));
  });
  return found < 0 ? null : found;
}

function exactCol(header: string[], needle: string): number | null {
  const found = header.findIndex((value) => norm(value) === needle);
  return found < 0 ? null : found;
}

function orderDateColumn(header: string[]): number | null {
  return (
    exactCol(header, "order date") ??
    column(header, (label) => label.includes("order date") && !label.includes("settlement"))
  );
}

function serviceFeeColumn(header: string[]): number | null {
  return column(
    header,
    (label) =>
      label.includes("service fee") &&
      !label.includes("%") &&
      !label.includes("payment") &&
      !label.includes("tax"),
  );
}

function paymentFeeColumn(header: string[]): number | null {
  return column(
    header,
    (label) =>
      label.includes("payment mechanism") && !label.includes("service") && !label.includes("tax"),
  );
}

function tcsColumns(header: string[]): number[] {
  const found: number[] = [];
  header.forEach((value, index) => {
    const label = norm(value);
    if (label.includes("applicable")) return;
    if (
      label.includes("tax collected at source") ||
      label.includes("tcs igst") ||
      label === "tcs"
    ) {
      found.push(index);
    }
  });
  return found;
}

function column(header: string[], accept: (label: string) => boolean): number | null {
  const found = header.findIndex((value) => accept(norm(value)));
  return found < 0 ? null : found;
}

function cell(row: string[], index: number | null): string {
  if (index == null) return "";
  return row[index] ?? "";
}

function sheetNamed(sheets: Map<string, string[][]>, ...needles: string[]): string[][] | null {
  for (const [name, rows] of sheets) {
    if (needles.every((needle) => name.includes(needle))) return rows;
  }
  return null;
}

function norm(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function countCell(input: string): number | null {
  const text = input.trim().replace(/,/g, "");
  if (!/^\d+(\.0+)?$/.test(text)) return null;
  return Number(text);
}
