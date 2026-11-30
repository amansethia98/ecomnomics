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

/** Newest settled paid amounts averaged for the estimate, per stream. */
export const ESTIMATE_LOOKBACK_CYCLES = 4;

/** Paid and expected within this many paise count as matched. */
export const MATCH_TOLERANCE_PAISE = 100;

/** Fallback cycle length when a stream has no pair of dates to measure. */
export const DEFAULT_PAYOUT_CADENCE_DAYS = 7;

/**
 * Typical bank settlement lag after a cycle's exclusive `to`, used when
 * no stored settlement date is available to measure the lag.
 */
export const DEFAULT_SETTLEMENT_LAG_DAYS = 2;

/**
 * Closed cycles whose file is not yet due stay `pending_settlement` until
 * this many days after `to` (or until a known settlement date), whichever
 * is later. Older missing files become `cannot_tell`.
 */
export const SETTLEMENT_GRACE_DAYS = 4;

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
  | "adjustments"
  | "unallocated";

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
  /** Known bank settlement date for this cycle, when stored. */
  settlementDate?: string | null;
  /** Outstanding unsettled amount still sitting on the cycle, when known. */
  unsettledPaise?: number | null;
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

export interface NextPayoutStream {
  outletId: string;
  platform: "zomato" | "swiggy";
  paise: number;
  nextDate: string;
  settledCyclesUsed: number;
  cadenceDays: number;
}

export interface NextPayoutEstimate {
  isEstimate: true;
  paise: number;
  nextDate: string;
  settledCyclesUsed: number;
  /** One entry per qualifying (platform, outlet) stream. `paise` above is their sum. */
  streams: NextPayoutStream[];
}

export interface StoredCycleAnchor {
  outletId: string;
  platform: "zomato" | "swiggy";
  from: string;
  to?: string;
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

/** Exclusive cycle `to` plus settlement lag, or a known settlement date. */
export function expectedSettlementDate(
  to: string,
  lagDays: number = DEFAULT_SETTLEMENT_LAG_DAYS,
  settlementDate?: string | null,
): string {
  if (settlementDate) return settlementDate;
  return addIsoDays(to, lagDays);
}

/** True when a closed cycle is still inside its settlement grace window. */
export function isInsideSettlementGrace(input: {
  to: string;
  today?: string;
  settlementDate?: string | null;
  lagDays?: number;
}): boolean {
  if (!input.today || input.to > input.today) return false;
  const graceFromTo = addIsoDays(input.to, SETTLEMENT_GRACE_DAYS);
  const due =
    input.settlementDate && input.settlementDate > graceFromTo ? input.settlementDate : graceFromTo;
  return input.today < due;
}

const SETTLEMENT_GRACE_REASON =
  "This payout usually settles in a few days. The file is not in yet.";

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
  if (isPendingSettlement(input.settlementStatus) || (input.unsettledPaise ?? 0) > 0) {
    return {
      ...base,
      deltaPaise: null,
      status: "pending_settlement",
      reason: "This payout has not settled yet.",
    };
  }
  if (paidPaise == null && isInsideSettlementGrace(input) && input.orderCount !== 0) {
    return {
      ...base,
      status: "pending_settlement",
      reason: SETTLEMENT_GRACE_REASON,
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
  if (expectedPaise < 0 && paidPaise === 0) {
    return {
      ...base,
      status: "cannot_tell",
      reason:
        "The expected net is a charge (negative), so a ₹0 payment cannot be checked as overpaid.",
    };
  }
  if (deltaPaise != null && Math.abs(deltaPaise) <= MATCH_TOLERANCE_PAISE) {
    return {
      ...base,
      status: "matched",
      reason: deltaPaise === 0 ? null : "Matched within ₹1 rounding difference.",
    };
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
  grossSalesPaise?: number | null;
  expectedPaise?: number | null;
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
    {
      id: "unallocated",
      label: "Unallocated",
      paise: unallocatedPaise(input),
    },
  ];
}

export function nextPayoutEstimate(input: {
  today: string;
  cycles: ReadonlyArray<{
    outletId: string;
    platform: "zomato" | "swiggy";
    from: string;
    to: string;
    paidAmountPaise: number | null;
    settlementDate?: string | null;
  }>;
}): NextPayoutEstimate | null {
  const groups = new Map<string, Array<(typeof input.cycles)[number]>>();
  for (const cycle of input.cycles) {
    if (cycle.to > input.today) continue;
    const key = `${cycle.outletId}|${cycle.platform}`;
    const list = groups.get(key);
    if (list) list.push(cycle);
    else groups.set(key, [cycle]);
  }
  const streams: NextPayoutStream[] = [];
  for (const group of groups.values()) {
    const closed = [...group].sort(
      (left, right) => right.to.localeCompare(left.to) || right.from.localeCompare(left.from),
    );
    const paid = closed.filter(
      (cycle) => cycle.paidAmountPaise != null && cycle.paidAmountPaise > 0,
    );
    if (paid.length < MIN_SETTLED_CYCLES_FOR_ESTIMATE) continue;
    const used = paid.slice(0, ESTIMATE_LOOKBACK_CYCLES);
    const newestPaid = used[0];
    const newestClosed = closed[0];
    if (!newestPaid || newestPaid.paidAmountPaise == null || !newestClosed) continue;
    const paise = Math.round(
      used.reduce((total, row) => total + (row.paidAmountPaise ?? 0), 0) / used.length,
    );
    const previousClosed = closed[1];
    const measured = previousClosed
      ? isoSpan(previousClosed.to, newestClosed.to)
      : isoSpan(newestClosed.from, newestClosed.to);
    const cadenceDays = measured > 0 ? measured : DEFAULT_PAYOUT_CADENCE_DAYS;
    const lags = closed
      .map((cycle) => (cycle.settlementDate ? isoSpan(cycle.to, cycle.settlementDate) : null))
      .filter((lag): lag is number => lag != null && lag >= 0);
    const measuredLag = lags.slice().sort((left, right) => left - right)[
      Math.floor((lags.length - 1) / 2)
    ];
    const lagDays = measuredLag ?? DEFAULT_SETTLEMENT_LAG_DAYS;
    let nextDate = expectedSettlementDate(newestClosed.to, lagDays, newestClosed.settlementDate);
    while (nextDate < input.today) {
      const stepped = addIsoDays(nextDate, cadenceDays);
      if (stepped <= nextDate) break;
      nextDate = stepped;
    }
    streams.push({
      outletId: newestPaid.outletId,
      platform: newestPaid.platform,
      paise,
      nextDate,
      settledCyclesUsed: used.length,
      cadenceDays,
    });
  }
  if (streams.length === 0) return null;
  const soonest = [...streams].sort((left, right) =>
    left.nextDate.localeCompare(right.nextDate),
  )[0];
  return {
    isEstimate: true,
    paise: streams.reduce((total, stream) => total + stream.paise, 0),
    nextDate: soonest?.nextDate ?? addIsoDays(input.today, DEFAULT_PAYOUT_CADENCE_DAYS),
    settledCyclesUsed: streams.reduce((total, stream) => total + stream.settledCyclesUsed, 0),
    streams,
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
  earliestStored?: ReadonlyArray<StoredCycleAnchor>;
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
    ...missingCycleWindows(
      input.payouts,
      window.from,
      window.to,
      input.today,
      input.earliestStored ?? [],
    ),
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

function unallocatedPaise(input: {
  commissionPaise: number | null;
  feesPaise: number | null;
  taxesPaise: number | null;
  tdsPaise: number | null;
  tcsPaise: number | null;
  adsPaise: number | null;
  discountsPaise: number | null;
  gstPaise: number | null;
  gstKind?: "collected" | "deduction";
  complaintsPaise: number | null;
  adjustmentPaise: number | null;
  grossSalesPaise?: number | null;
  expectedPaise?: number | null;
}): number | null {
  if (input.grossSalesPaise == null || input.expectedPaise == null) return null;
  const deducted = [
    input.discountsPaise,
    input.commissionPaise,
    input.feesPaise,
    input.taxesPaise,
    input.tdsPaise,
    input.tcsPaise,
    input.adsPaise,
    input.complaintsPaise,
    input.gstKind === "deduction" ? input.gstPaise : null,
  ].reduce<number>((total, value) => total + (value ?? 0), 0);
  // Expected is already net minus every adjustment row, so other adjustments
  // are subtracted here (not added). Ads belong only in adsPaise, never again
  // in adjustmentPaise, so they are counted once.
  const walk = input.grossSalesPaise - deducted - (input.adjustmentPaise ?? 0);
  return input.expectedPaise - walk;
}

/** Exclusive-adjacent (`to === next.from`) or a 1-day inclusive seam (`to + 1 day === next.from`). */
function isAdjacentPeriod(previousTo: string, nextFrom: string): boolean {
  return nextFrom <= previousTo || nextFrom === addIsoDays(previousTo, 1);
}

function gapOverlapsCycle(
  from: string,
  to: string,
  cycles: ReadonlyArray<{ from: string; to: string }>,
): boolean {
  return cycles.some((cycle) => from < cycle.to && to > cycle.from);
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
  earliestStored: ReadonlyArray<StoredCycleAnchor>,
): MoneyCheckWeekRow[] {
  const groups = new Map<string, Array<(typeof payouts)[number]>>();
  for (const payout of payouts) {
    const key = `${payout.outletId}|${payout.platform}`;
    const list = groups.get(key);
    if (list) list.push(payout);
    else groups.set(key, [payout]);
  }
  for (const anchor of earliestStored) {
    const key = `${anchor.outletId}|${anchor.platform}`;
    if (!groups.has(key)) groups.set(key, []);
  }
  const anchors = new Map<string, StoredCycleAnchor>();
  for (const payout of payouts) {
    const key = `${payout.outletId}|${payout.platform}`;
    const current = anchors.get(key);
    if (!current || payout.from < current.from) {
      anchors.set(key, {
        outletId: payout.outletId,
        platform: payout.platform,
        from: payout.from,
        to: payout.to,
      });
    }
  }
  for (const anchor of earliestStored) {
    const key = `${anchor.outletId}|${anchor.platform}`;
    const current = anchors.get(key);
    if (!current || anchor.from < current.from) anchors.set(key, anchor);
  }

  const missing: MoneyCheckWeekRow[] = [];
  for (const [key, group] of groups) {
    const rows = [...group].sort((left, right) => left.from.localeCompare(right.from));
    const anchor = anchors.get(key);
    const last = rows[rows.length - 1];
    const previous = rows[rows.length - 2];
    if (!anchor) continue;
    const measured = previous
      ? isoSpan(previous.to, last!.to)
      : last
        ? isoSpan(last.from, last.to)
        : isoSpan(anchor.from, anchor.to ?? addIsoDays(anchor.from, DEFAULT_PAYOUT_CADENCE_DAYS));
    const cadence = measured > 0 ? measured : DEFAULT_PAYOUT_CADENCE_DAYS;
    const outletId = last?.outletId ?? anchor.outletId;
    const platform = last?.platform ?? anchor.platform;

    const pushGap = (from: string, to: string, status: MoneyCheckStatus, reason: string) => {
      if (to <= from) return;
      if (from >= windowTo || to <= windowFrom) return;
      if (gapOverlapsCycle(from, to, rows)) return;
      const clippedFrom = from < windowFrom ? windowFrom : from;
      const clippedTo = to > windowTo ? windowTo : to;
      if (clippedTo <= clippedFrom) return;
      missing.push({
        kind: "missing",
        id: null,
        outletId,
        platform,
        from: clippedFrom,
        to: clippedTo,
        expectedPaise: null,
        paidPaise: null,
        deltaPaise: null,
        status,
        reason,
      });
    };

    const reasonFor = (_from: string, to: string): { status: MoneyCheckStatus; reason: string } => {
      if (to > today) {
        return { status: "pending_settlement", reason: "This payout window is still open." };
      }
      if (isInsideSettlementGrace({ to, today })) {
        return { status: "pending_settlement", reason: SETTLEMENT_GRACE_REASON };
      }
      return { status: "cannot_tell", reason: "The payout file is not in yet." };
    };

    const walkGaps = (start: string, end: string) => {
      if (isAdjacentPeriod(start, end) || end <= start) return;
      let from = start;
      while (from < end) {
        const rawTo = addIsoDays(from, cadence);
        const to = rawTo < end ? rawTo : end;
        if (isAdjacentPeriod(from, end) && to === end && addIsoDays(from, 1) >= end) break;
        const { status, reason } = reasonFor(from, to);
        if (from < today || (from < windowTo && to > today)) pushGap(from, to, status, reason);
        if (to <= from) break;
        from = to;
      }
    };

    const coverageStart = anchor.from < windowFrom ? windowFrom : anchor.from;
    const first = rows[0];
    if (!first) {
      walkGaps(coverageStart, today < windowTo ? windowTo : addIsoDays(today, cadence));
      continue;
    }
    if (!isAdjacentPeriod(coverageStart, first.from) && coverageStart < first.from) {
      // Align leading gaps to the stream cadence starting at the actual earliest cycle.
      let cursor = anchor.from;
      while (addIsoDays(cursor, cadence) <= coverageStart) {
        const next = addIsoDays(cursor, cadence);
        if (next <= cursor) break;
        cursor = next;
      }
      walkGaps(cursor.localeCompare(coverageStart) < 0 ? coverageStart : cursor, first.from);
    }
    for (let index = 0; index < rows.length - 1; index += 1) {
      const current = rows[index];
      const next = rows[index + 1];
      if (!current || !next) continue;
      if (isAdjacentPeriod(current.to, next.from)) continue;
      walkGaps(current.to, next.from);
    }
    const trailingFrom = last?.to ?? coverageStart;
    if (trailingFrom < today || trailingFrom < windowTo) {
      walkGaps(trailingFrom, today < windowTo ? addIsoDays(today, cadence) : windowTo);
    }
  }
  return missing;
}
