/**
 * Stage 2C money check: expected vs paid, a clear status, where the money
 * went, a next-payout estimate, and a reconcile-or-reason result for the
 * last 12 weeks. Backend contract only — no screens.
 *
 * Expected is the file net after adjustments (`netPayoutPaise - adjustmentPaise`).
 * Paid is the bank figure only. Delta is paid minus expected.
 * Complaints use the locked line-C amount, never "Other order level deductions".
 * Never return a full bank reference — `utrLast4` is four characters or null.
 */
import { addIsoDays } from "./metric-dates.js";
import { formatRupees } from "./ops/format.js";
import { swiggyChannelCategory } from "./payout-rules.js";
import { utrLast4 } from "./utr-last4.js";

export const MONEY_CHECK_STATUSES = [
  "matched",
  "short_paid",
  "overpaid",
  "pending_settlement",
  "cannot_tell",
] as const;

export type MoneyCheckStatus = (typeof MONEY_CHECK_STATUSES)[number];

/** Look back this many weeks when listing cycles and reasons. */
export const MONEY_CHECK_WEEKS = 12;

/** A next-payout estimate needs at least this many bank-settled cycles. */
export const MIN_SETTLED_CYCLES_FOR_ESTIMATE = 2;

/** Newest settled paid amounts averaged for the estimate. */
export const ESTIMATE_LOOKBACK_CYCLES = 4;

export type MoneyWentId =
  | "commission"
  | "fees"
  | "taxes"
  | "tds"
  | "tcs"
  | "ads"
  | "discounts"
  | "gst"
  | "complaints"
  | "adjustments";

export interface MoneyWentLine {
  id: MoneyWentId;
  label: string;
  paise: number | null;
}

export interface MoneyCheckInput {
  expectedPaise: number | null;
  paidAmountPaise: number | null;
  from: string;
  to: string;
  orderCount: number | null;
  settlementStatus?: string | null;
  pendingFields?: readonly string[];
  today?: string;
}

export interface MoneyCheckResult {
  expectedPaise: number | null;
  paidPaise: number | null;
  /** Paid minus expected. Null when either figure is missing. */
  deltaPaise: number | null;
  status: MoneyCheckStatus;
  /** Plain-English reason. Null only when status is `matched`. */
  reason: string | null;
}

export interface NextPayoutEstimate {
  isEstimate: true;
  paise: number;
  nextDate: string;
  settledCyclesUsed: number;
}

export interface MoneyCheckWeekRow {
  kind: "cycle" | "missing";
  id: string | null;
  outletId: string | null;
  platform: "zomato" | "swiggy";
  from: string;
  to: string;
  expectedPaise: number | null;
  paidPaise: number | null;
  deltaPaise: number | null;
  status: MoneyCheckStatus;
  reason: string | null;
}

export interface MoneyCheckWeeks {
  from: string;
  to: string;
  rows: MoneyCheckWeekRow[];
  /** True when every row is `matched`, or when the range has no rows yet. */
  allReconciled: boolean;
  /** Set when there are no stored payouts in the range. */
  emptyReason: string | null;
}

export interface SwiggyCategoryRow {
  category: string;
  orders: number;
  grossSalesPaise: number | null;
  netPayoutPaise: number | null;
}

export interface MoneyCheckSummary {
  nextPayout: NextPayoutEstimate | null;
  matchedCount: number;
  shortPaidCount: number;
  overpaidCount: number;
  pendingSettlementCount: number;
  cannotTellCount: number;
}

export function checkMoney(input: MoneyCheckInput): MoneyCheckResult {
  const expectedPaise = input.expectedPaise;
  const paidPaise = input.paidAmountPaise;
  const deltaPaise = expectedPaise != null && paidPaise != null ? paidPaise - expectedPaise : null;
  const base = { expectedPaise, paidPaise, deltaPaise };

  if (input.today && input.to > input.today) {
    return {
      ...base,
      deltaPaise: null,
      status: "pending_settlement",
      reason: "This payout window is still open.",
    };
  }
  if (isPendingSettlement(input.settlementStatus) && paidPaise == null) {
    return {
      ...base,
      status: "pending_settlement",
      reason: "This payout has not settled yet.",
    };
  }
  if (hasPendingMoneyFields(input.pendingFields)) {
    return {
      ...base,
      status: "cannot_tell",
      reason: "A payout column is still waiting to be stored.",
    };
  }
  if (input.orderCount === 0 && expectedPaise == null && paidPaise == null) {
    return {
      ...base,
      status: "cannot_tell",
      reason: "This cycle has no orders and no payout figures yet.",
    };
  }
  if (expectedPaise == null && paidPaise == null) {
    return {
      ...base,
      status: "cannot_tell",
      reason: "The payout file is not in yet.",
    };
  }
  if (expectedPaise == null) {
    return {
      ...base,
      status: "cannot_tell",
      reason: "The file's expected net is missing, so paid cannot be checked.",
    };
  }
  if (paidPaise == null) {
    return {
      ...base,
      status: "cannot_tell",
      reason: "The bank or settled figure is not in yet.",
    };
  }
  if (deltaPaise === 0) {
    return { ...base, deltaPaise: 0, status: "matched", reason: null };
  }
  if (deltaPaise != null && deltaPaise < 0) {
    return {
      ...base,
      status: "short_paid",
      reason: `Paid is ${formatRupees(-deltaPaise)} less than expected.`,
    };
  }
  return {
    ...base,
    status: "overpaid",
    reason: `Paid is ${formatRupees(deltaPaise ?? 0)} more than expected.`,
  };
}

export function whereMoneyWent(input: {
  commissionPaise: number | null;
  feesPaise: number | null;
  taxesPaise: number | null;
  tdsPaise: number | null;
  tcsPaise: number | null;
  adsPaise: number | null;
  discountsPaise: number | null;
  gstPaise: number | null;
  gstKind?: "collected" | "deduction";
  /** Locked line-C complaints and cancellation amount. Never the wider D line. */
  complaintsPaise: number | null;
  /** Non-ads adjustments, including "Other order level deductions". */
  adjustmentPaise: number | null;
}): MoneyWentLine[] {
  return [
    { id: "commission", label: "Commission", paise: input.commissionPaise },
    { id: "fees", label: "Fees", paise: input.feesPaise },
    { id: "taxes", label: "Taxes", paise: input.taxesPaise },
    { id: "tds", label: "TDS", paise: input.tdsPaise },
    { id: "tcs", label: "TCS", paise: input.tcsPaise },
    { id: "ads", label: "Ads", paise: input.adsPaise },
    { id: "discounts", label: "Discounts", paise: input.discountsPaise },
    { id: "gst", label: gstLineLabel(input.gstKind), paise: input.gstPaise },
    {
      id: "complaints",
      label: "Complaints and cancellations",
      paise: input.complaintsPaise,
    },
    { id: "adjustments", label: "Other adjustments", paise: input.adjustmentPaise },
  ];
}

export function nextPayoutEstimate(input: {
  today: string;
  settledPaidPaise: readonly number[];
}): NextPayoutEstimate | null {
  if (input.settledPaidPaise.length < MIN_SETTLED_CYCLES_FOR_ESTIMATE) return null;
  const used = input.settledPaidPaise.slice(0, ESTIMATE_LOOKBACK_CYCLES);
  const paise = Math.round(used.reduce((total, value) => total + value, 0) / used.length);
  return {
    isEstimate: true,
    paise,
    nextDate: nextThursday(input.today),
    settledCyclesUsed: used.length,
  };
}

export function moneyCheckWindow(today: string): { from: string; to: string } {
  return { from: addIsoDays(today, -(MONEY_CHECK_WEEKS * 7)), to: addIsoDays(today, 1) };
}

export function moneyCheckWeeks(input: {
  today: string;
  payouts: ReadonlyArray<{
    id: string;
    outletId: string;
    platform: "zomato" | "swiggy";
    from: string;
    to: string;
    expectedPaise: number | null;
    paidPaise: number | null;
    deltaPaise: number | null;
    status: MoneyCheckStatus;
    reason: string | null;
  }>;
}): MoneyCheckWeeks {
  const window = moneyCheckWindow(input.today);
  const cycles = input.payouts.filter(
    (payout) => payout.from < window.to && payout.to > window.from,
  );
  const rows: MoneyCheckWeekRow[] = [
    ...cycles.map((payout) => ({
      kind: "cycle" as const,
      id: payout.id,
      outletId: payout.outletId,
      platform: payout.platform,
      from: payout.from,
      to: payout.to,
      expectedPaise: payout.expectedPaise,
      paidPaise: payout.paidPaise,
      deltaPaise: payout.deltaPaise,
      status: payout.status,
      reason: payout.reason,
    })),
    ...missingCycleWindows(cycles, window.from, window.to, input.today),
  ].sort(
    (left, right) =>
      right.from.localeCompare(left.from) ||
      left.platform.localeCompare(right.platform) ||
      (left.id ?? "").localeCompare(right.id ?? ""),
  );
  if (rows.length === 0) {
    return {
      from: window.from,
      to: window.to,
      rows: [],
      allReconciled: true,
      emptyReason: "No stored payouts in this range yet.",
    };
  }
  return {
    from: window.from,
    to: window.to,
    rows,
    allReconciled: rows.every((row) => row.status === "matched"),
    emptyReason: null,
  };
}

export function swiggyCategoriesFromOrders(
  orders: ReadonlyArray<{
    category?: string | null;
    grossSalesPaise?: number | null;
    netPayoutPaise?: number | null;
  }>,
): SwiggyCategoryRow[] {
  const grouped = new Map<string, SwiggyCategoryRow>();
  for (const order of orders) {
    const category = swiggyChannelCategory(order.category ?? "");
    if (!category) continue;
    const current = grouped.get(category) ?? {
      category,
      orders: 0,
      grossSalesPaise: null,
      netPayoutPaise: null,
    };
    current.orders += 1;
    current.grossSalesPaise = addNullable(current.grossSalesPaise, order.grossSalesPaise);
    current.netPayoutPaise = addNullable(current.netPayoutPaise, order.netPayoutPaise);
    grouped.set(category, current);
  }
  return [...grouped.values()].sort((left, right) => left.category.localeCompare(right.category));
}

export function moneyCheckSummary(
  payouts: ReadonlyArray<{ status: MoneyCheckStatus }>,
  nextPayout: NextPayoutEstimate | null,
): MoneyCheckSummary {
  const count = (status: MoneyCheckStatus) =>
    payouts.filter((payout) => payout.status === status).length;
  return {
    nextPayout,
    matchedCount: count("matched"),
    shortPaidCount: count("short_paid"),
    overpaidCount: count("overpaid"),
    pendingSettlementCount: count("pending_settlement"),
    cannotTellCount: count("cannot_tell"),
  };
}

export function payoutUtrLast4(value: string | null | undefined): string | null {
  if (value == null || value.trim() === "") return null;
  return utrLast4(value);
}

/** Non-ads adjustment total. Line-D "Other order level deductions" belong here, not on complaints. */
export function otherAdjustmentPaise(
  adjustments: ReadonlyArray<{ label: string; amountPaise: number }>,
): number | null {
  const rows = adjustments.filter((row) => !isAdsLabel(row.label));
  if (rows.length === 0) return null;
  return rows.reduce((total, row) => total + row.amountPaise, 0);
}

export function adsPaiseFrom(
  cycleAdsPaise: number | null,
  adjustments: ReadonlyArray<{ label: string; amountPaise: number }>,
): number | null {
  const fromRows = summedAmounts(adjustments.filter((row) => isAdsLabel(row.label)));
  if (fromRows == null) return cycleAdsPaise;
  if (cycleAdsPaise == null) return fromRows;
  return cycleAdsPaise > fromRows ? cycleAdsPaise : fromRows;
}

function isPendingSettlement(status: string | null | undefined): boolean {
  if (status == null || status.trim() === "") return false;
  const text = status.trim().toLowerCase();
  if (text === "settled" || text === "paid" || text === "success") return false;
  return text === "pending" || text === "unsettled" || text === "processing";
}

function hasPendingMoneyFields(fields: readonly string[] | undefined): boolean {
  return (fields ?? []).some((field) =>
    /net_payout|paid_amount|expected/.test(field.toLowerCase().replace(/\s+/g, "_")),
  );
}

function gstLineLabel(kind: "collected" | "deduction" | undefined): string {
  if (kind === "deduction") return "− GST";
  if (kind === "collected") return "GST collected";
  return "GST";
}

function nextThursday(today: string): string {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const days = weekday === 4 ? 7 : (4 - weekday + 7) % 7;
  return addIsoDays(today, days);
}

function isAdsLabel(label: string): boolean {
  return /\b(ads?|advertis\w*|cpc|sponsored|hyperboost|marketing)\b|top picks|co-branded/i.test(
    label,
  );
}

function summedAmounts(rows: ReadonlyArray<{ amountPaise: number }>): number | null {
  if (rows.length === 0) return null;
  return rows.reduce((total, row) => total + row.amountPaise, 0);
}

function addNullable(current: number | null, value: number | null | undefined): number | null {
  if (value == null) return current;
  return (current ?? 0) + value;
}

function isoSpan(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

function missingCycleWindows(
  payouts: ReadonlyArray<{
    outletId: string;
    platform: "zomato" | "swiggy";
    from: string;
    to: string;
  }>,
  windowFrom: string,
  windowTo: string,
  today: string,
): MoneyCheckWeekRow[] {
  const groups = new Map<string, Array<(typeof payouts)[number]>>();
  for (const payout of payouts) {
    const key = `${payout.outletId}|${payout.platform}`;
    const list = groups.get(key);
    if (list) list.push(payout);
    else groups.set(key, [payout]);
  }
  const missing: MoneyCheckWeekRow[] = [];
  for (const group of groups.values()) {
    const rows = [...group].sort((left, right) => left.from.localeCompare(right.from));
    const last = rows[rows.length - 1];
    const previous = rows[rows.length - 2];
    if (!last) continue;
    const cadence = previous ? isoSpan(previous.to, last.to) : isoSpan(last.from, last.to);
    if (cadence <= 0) continue;
    const starts = new Set(rows.map((row) => row.from));
    const pushGap = (from: string, to: string) => {
      if (from < windowFrom || from >= windowTo || from >= today) return;
      if (starts.has(from)) return;
      missing.push({
        kind: "missing",
        id: null,
        outletId: last.outletId,
        platform: last.platform,
        from,
        to,
        expectedPaise: null,
        paidPaise: null,
        deltaPaise: null,
        status: "cannot_tell",
        reason: "The payout file is not in yet.",
      });
    };
    for (let index = 0; index < rows.length - 1; index += 1) {
      const current = rows[index];
      const next = rows[index + 1];
      if (!current || !next) continue;
      let from = current.to;
      while (from < next.from && from < windowTo) {
        const to = addIsoDays(from, cadence);
        pushGap(from, to);
        if (to <= from) break;
        from = to;
      }
    }
    let from = last.to;
    while (from < today && from < windowTo) {
      const to = addIsoDays(from, cadence);
      pushGap(from, to);
      if (to <= from) break;
      from = to;
    }
  }
  return missing;
}
