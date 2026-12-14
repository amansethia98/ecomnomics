import type { PnlCell, PnlColumn } from "@rakazo/contracts";
import { formatOwnerDateRange, PNL_PROFIT_NEEDS } from "@rakazo/contracts";
import { payoutRupees } from "../blocks/payout-estimate";

/**
 * What the P&L statement shows for each cell. The numbers and states come from the API's pnl
 * block; this file only turns them into words. No figure is worked out here.
 */

export type RowSign = "none" | "minus" | "plus";

export type StatementRowDef = {
  /** The pnl row this row reads. */
  key: string;
  label: string;
  /** The (i) text. */
  help: string;
  small?: string;
  sign: RowSign;
  indent?: boolean;
  /** A highlighted total row. */
  total?: boolean;
  /** Restaurant-wide rows: in By app one value spans the app columns; By outlet shows each outlet. */
  span?: boolean;
  /** A second line for the row's input, such as how to enter it. */
  id?: string;
};

export type StatementSectionDef = {
  key: string;
  title: string;
  /** Plain text beside the section title (not a link until the Your costs screen exists). */
  action?: string;
  rows: StatementRowDef[];
};

export const STATEMENT_SECTIONS: readonly StatementSectionDef[] = [
  {
    key: "sales",
    title: "Sales",
    rows: [
      {
        key: "order_value",
        label: "Order value",
        small: "what customers ordered, at menu prices",
        help: "What customers ordered, at menu prices, before any discount.",
        sign: "none",
      },
      {
        key: "discounts",
        label: "Less: discounts you paid",
        small: "offers you funded",
        help: "The part of the discounts that you paid for, taken from the payout files.",
        sign: "minus",
      },
      {
        key: "refunds",
        label: "Less: complaint refunds",
        small: "taken back for complaints",
        help: "Money taken back from your payout for customer complaints.",
        sign: "minus",
      },
      {
        key: "other",
        label: "Cancelled orders and other",
        small: "paid for cancelled orders, small adjustments",
        help: "What is left to make the lines add up: payouts for cancelled orders and small adjustments.",
        sign: "plus",
      },
      {
        key: "total_sales",
        label: "Total sales",
        small: "after discounts and refunds",
        help: "Money to your bank plus every app cost. What the app earned for you before its charges and ads.",
        sign: "none",
        total: true,
      },
      {
        key: "dine_in_sales",
        label: "Dine-in & takeaway sales",
        small: "your own entry, both apps together",
        help: "Sales you made outside Zomato and Swiggy. You enter them yourself. They count towards profit and are never mixed into an app's column.",
        sign: "none",
        id: "dine_in_sales_line",
      },
    ],
  },
  {
    key: "app-costs",
    title: "App costs",
    rows: [
      {
        key: "platform_charges",
        label: "Platform charges",
        help: "Commission, fees, tax on fees and TDS + TCS, taken by the app.",
        sign: "minus",
      },
      {
        key: "commission",
        label: "Commission",
        help: "The app's share of every order.",
        sign: "minus",
        indent: true,
      },
      {
        key: "fees",
        label: "Fees",
        help: "Other fees the app charges on orders.",
        sign: "minus",
        indent: true,
      },
      {
        key: "taxes",
        label: "Tax on fees",
        small: "GST on the apps' fees",
        help: "GST charged on the app's commission and fees.",
        sign: "minus",
        indent: true,
      },
      {
        key: "tds_tcs",
        label: "TDS + TCS",
        small: "tax held back, usually claimable",
        help: "Tax the app holds back from your payout. It is usually claimable later.",
        sign: "minus",
        indent: true,
      },
      {
        key: "ads",
        label: "Ads",
        small: "taken from your payout, with 18% GST",
        help: "What the app took from your payouts for ads, with GST.",
        sign: "minus",
      },
      {
        key: "money_to_bank",
        label: "Money to your bank",
        small: "before your own costs, so not profit",
        help: "What reaches your bank from the app. The same as Net Payout on the Payouts page. It is before your own costs, so it is not profit.",
        sign: "none",
        total: true,
      },
    ],
  },
  {
    key: "costs",
    title: "Your costs",
    action: "Add in Settings ›",
    rows: [
      {
        key: "food_packing",
        label: "Food & packing cost",
        small: "enter as % of sales, or ₹ a month",
        help: "What you spend on ingredients and packaging.",
        sign: "minus",
        span: true,
      },
      {
        key: "salaries",
        label: "Staff salaries",
        small: "enter as ₹ a month",
        help: "Monthly pay for your staff.",
        sign: "minus",
        span: true,
      },
      {
        key: "rent",
        label: "Rent",
        small: "enter as ₹ a month",
        help: "Monthly rent for the outlet.",
        sign: "minus",
        span: true,
      },
      {
        key: "utilities",
        label: "Electricity, gas & water",
        small: "enter as ₹ a month",
        help: "Monthly electricity, gas and water bills.",
        sign: "minus",
        span: true,
      },
      {
        key: "other_bills",
        label: "Other bills",
        small: "enter as internet, repairs, software · ₹ a month",
        help: "Anything else you pay every month: internet, repairs, software.",
        sign: "minus",
        span: true,
      },
      {
        key: "dine_in_sales",
        label: "Dine-in & takeaway sales",
        small: "enter as ₹ a month, or ₹0 if you have none",
        help: "Sales you make outside Zomato and Swiggy. Enter ₹0 if you have none, so profit can be worked out.",
        sign: "none",
        span: true,
        id: "dine_in_sales_input",
      },
      {
        key: "interest_tax",
        label: "Interest & income tax",
        small: "loan interest and income tax · ₹ a month, for Net profit only",
        help: "Interest on loans and the income tax you pay. Only Net profit needs it. Enter ₹0 if you have none.",
        sign: "minus",
        span: true,
      },
    ],
  },
  {
    key: "profit",
    title: "Profit",
    rows: [
      {
        key: "gross_profit",
        label: "Gross profit",
        small: "total sales minus food & packing",
        help: "Total sales, plus your dine-in and takeaway sales, minus food and packing. It needs dine-in and takeaway sales and food & packing cost.",
        sign: "none",
        total: true,
        span: true,
      },
      {
        key: "profit",
        label: "Profit before interest and tax",
        small: "money to your bank minus all your costs",
        help: "Money to your bank, plus your dine-in and takeaway sales, minus food and packing, salaries, rent, utilities and other bills. It needs all six entries. The Profit card shows this.",
        sign: "none",
        total: true,
        span: true,
      },
      {
        key: "net_profit",
        label: "Net profit",
        small: "after loan interest and income tax",
        help: "Profit before interest and tax, minus loan interest and income tax. It needs your costs plus interest & income tax.",
        sign: "none",
        total: true,
        span: true,
      },
    ],
  },
];

/**
 * Callout lines about an app's missing days, built from the answer. An app with no figures for the
 * range says its column and the totals show Not in yet; one that stops part way says after which day.
 */
export function appLagNotes(
  platforms: ReadonlyArray<{
    platform: string;
    name: string;
    lastDaily?: string | null;
    latestDaily?: string | null;
  }>,
  columns: readonly PnlColumn[],
  toInclusive: string,
  /** Apps whose data stops before the range's end while compare is on (no comparison). */
  lagging: ReadonlyArray<{ app: string; lastDay: string }> = [],
): string[] {
  const lines: string[] = [];
  for (const block of platforms) {
    const column = columns.find((item) => item.app === block.platform);
    const order = column?.rows.order_value;
    const lag = lagging.find((item) => item.app === block.platform);
    const last = block.lastDaily ?? block.latestDaily ?? null;
    if (order && order.state === "not-in-yet" && order.paise == null) {
      // One line: the missing figures, and (when compare is on) that there's no comparison.
      if (lag) {
        lines.push(
          block.name +
            "'s figures after " +
            dayText(lag.lastDay) +
            " haven't come in yet, so its column and the totals show Not in yet, and there's no comparison.",
        );
      } else {
        lines.push(
          block.name +
            "'s figures for these days haven't come in yet, so its column and the totals show Not in yet.",
        );
      }
      continue;
    }
    // One line per app, as for a column that is Not in yet.
    if (lag) {
      lines.push(
        block.name +
          "'s figures after " +
          dayText(lag.lastDay) +
          " haven't come in yet, so there's no comparison.",
      );
    } else if (last && last < toInclusive) {
      lines.push(block.name + "'s figures after " + dayText(last) + " haven't come in yet.");
    }
  }
  // A lagging app the loop didn't reach (not in platforms) keeps its own line.
  for (const lag of lagging) {
    if (!platforms.some((block) => block.platform === lag.app)) {
      lines.push(
        lag.app +
          " data is behind (last day " +
          dayText(lag.lastDay) +
          "), so there's no comparison",
      );
    }
  }
  return lines;
}

function dayText(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}

/** A rupee figure with the sign the row carries ("−₹290" for a deduction, "+₹9,666" for a plus). */
export function signedRupees(sign: RowSign, paise: number | null): string {
  if (paise == null) return "—";
  if (sign === "none") return payoutRupees(paise);
  const value = sign === "minus" ? -paise : paise;
  const text = payoutRupees(Math.abs(value));
  if (Math.round(Math.abs(value) / 100) === 0) return text;
  return (value < 0 ? "−" : "+") + text;
}

export type CellFace = {
  main: string;
  /** "" · nyi (Not in yet) · miss (Not added) · grey (Not complete, na) · neg (a loss). */
  tone: "" | "nyi" | "miss" | "grey" | "neg";
  /** A leading ≈ for an estimated figure. */
  approx: boolean;
  /** The small line under the value. */
  sub: string | null;
  /** The small "before" line, when last period is shown. */
  before: string | null;
  /** The full list behind a short line ("Needs 3 costs"), for the (i) beside it. */
  tip: string | null;
  /** A second small line, such as "1 cost starts inside these dates". */
  note?: string | null;
  state: PnlCell["state"];
};

/** What each profit entry is called on the page, in the statement's order. */
export const NEED_LABELS: Record<string, string> = {
  food_packing: "Food & packing cost",
  salaries: "Staff salaries",
  rent: "Rent",
  utilities: "Electricity, gas & water",
  other_bills: "Other bills",
  dine_in_sales: "Dine-in & takeaway sales",
  interest_tax: "Interest & income tax",
};

/** "1 cost starts inside these dates" / "2 costs start inside these dates". */
export function startsInsideText(count: number): string | null {
  if (count <= 0) return null;
  return `${count} ${count === 1 ? "cost starts" : "costs start"} inside these dates`;
}

/**
 * "Needs 3 costs" and the full list for its tooltip. With ofAll (the profit before interest and
 * tax line, which names its total) it reads "Needs 3 of your 6 costs". starts is the line for the
 * missing costs that begin inside the range.
 */
export function needsText(
  needs: readonly string[] | undefined,
  options: { startsInside?: readonly string[]; ofAll?: number } = {},
): { short: string; tip: string; starts: string | null } | null {
  const list = needs ?? [];
  if (list.length === 0) return null;
  const starting = (options.startsInside ?? []).filter((key) => list.includes(key)).length;
  // In the statement's order, whatever order the API lists them in.
  const order = Object.keys(NEED_LABELS);
  const names = [...list]
    .sort((x, y) => order.indexOf(x) - order.indexOf(y))
    .map((key) => NEED_LABELS[key] ?? key);
  return {
    short: options.ofAll
      ? `Needs ${list.length} of your ${options.ofAll} costs`
      : `Needs ${list.length} ${list.length === 1 ? "cost" : "costs"}`,
    tip: `Profit needs these in Settings: ${names.join(", ")}.`,
    starts: startsInsideText(starting),
  };
}

function appNames(cell: PnlCell): string | null {
  if (!cell.blockedBy || cell.blockedBy.length === 0) return null;
  const names = cell.blockedBy.map((app) => (app === "zomato" ? "Zomato" : "Swiggy"));
  return `${names.join(" and ")} not in yet`;
}

/**
 * The known part of a Not-in-yet total card: "Zomato ₹2,94,990 so far · Swiggy missing from
 * 22 Nov". Null unless the card is Not in yet and at least one app has its own figure.
 */
export function cardSoFarText(input: {
  cardKey: string;
  cell: PnlCell;
  columns: readonly PnlColumn[];
  platforms: ReadonlyArray<{
    platform: string;
    name: string;
    lastDaily?: string | null;
    latestDaily?: string | null;
    payoutEstimate?: { pendingDays?: string[] } | null;
  }>;
  toInclusive: string;
  rupees: (paise: number | null) => string;
}): string | null {
  if (input.cell.state !== "not-in-yet") return null;
  const apps = input.columns.filter((column) => column.app != null && !column.isTotal);
  if (apps.length < 2) return null;
  const known: string[] = [];
  const gaps: string[] = [];
  for (const column of apps) {
    const block = input.platforms.find((item) => item.platform === column.app);
    const name = block?.name ?? (column.app === "zomato" ? "Zomato" : "Swiggy");
    const cell = column.rows[input.cardKey];
    if (cell && (cell.state === "exact" || cell.state === "estimated") && cell.paise != null) {
      known.push(`${name} ${input.rupees(cell.paise)} so far`);
      continue;
    }
    const pending = block?.payoutEstimate?.pendingDays?.[0];
    const last = block?.lastDaily ?? block?.latestDaily ?? null;
    gaps.push(
      pending
        ? `${name} missing from ${dayText(pending)}`
        : last && last < input.toInclusive
          ? `${name} missing after ${dayText(last)}`
          : `${name} not in yet`,
    );
  }
  if (known.length === 0 || gaps.length === 0) return null;
  return [...known, ...gaps].join(" · ");
}

/** Words for one statement cell. */
export function cellFace(input: {
  cell: PnlCell;
  row: StatementRowDef;
  column: PnlColumn;
  rangeDays: number;
  showPrevious: boolean;
}): CellFace {
  const { cell, row, column } = input;
  const money = (paise: number | null) => signedRupees(row.sign, paise);
  const base = { approx: false, sub: null, before: null, tip: null, state: cell.state } as const;
  switch (cell.state) {
    case "na":
      return { ...base, main: "—", tone: "grey" };
    case "not-added":
      // An outlet's column counts only that outlet's own entries.
      return {
        ...base,
        main: column.outletId != null ? "Not added for this outlet" : "Not added",
        tone: "miss",
      };
    case "not-complete": {
      const needs = needsText(cell.needs, {
        startsInside: cell.startsInside,
        ofAll: row.key === "profit" ? PNL_PROFIT_NEEDS.length : undefined,
      });
      const sub = needs
        ? needs.short
        : (cell.reason ?? (cell.coveredFrom ? `From ${dayText(cell.coveredFrom)} only` : null));
      return {
        ...base,
        main: "Not complete",
        tone: "grey",
        sub,
        tip: needs?.tip ?? null,
        note: needs?.starts ?? null,
      };
    }
    case "not-in-yet": {
      const blocked = appNames(cell);
      const paid =
        cell.paise != null && cell.confirmedPaise != null && column.confirmedTo
          ? `${money(cell.confirmedPaise)} to ${dayText(column.confirmedTo)}`
          : null;
      return { ...base, main: "Not in yet", tone: "nyi", sub: blocked ?? paid };
    }
    default: {
      const paise = cell.paise;
      const lossy = row.sign === "none" && paise != null && paise < 0;
      let sub: string | null = null;
      if (row.key === "order_value") {
        const parts: string[] = [];
        if (!column.lagging && column.notes.length === 0) parts.push(`${input.rangeDays} days`);
        if (column.estimatedDays > 0) parts.push(`${column.estimatedDays} estimated`);
        sub = parts.length > 0 ? parts.join(" · ") : null;
      } else if (cell.per100 != null) {
        sub = `${cell.per100 < 0 ? "−" : ""}₹${Math.abs(cell.per100).toFixed(2)} per ₹100`;
      }
      const tip = row.key === "ads" ? adsSplit(cell, column) : null;
      const before =
        input.showPrevious && cell.previousPaise != null
          ? `before ${money(cell.previousPaise)}`
          : null;
      return {
        main: money(paise),
        tone: lossy ? "neg" : "",
        approx: cell.state === "estimated",
        tip,
        sub,
        before,
        state: cell.state,
      };
    }
  }
}

/**
 * The Ads cell's confirmed and estimated parts, for its (i): what the payout files already show,
 * and what is worked out (a cycle whose ad line isn't in yet as ad spend × ratio, later days from
 * the last paid weeks). Null when nothing is estimated.
 */
export function adsSplit(cell: PnlCell, column: PnlColumn): string | null {
  if (cell.state !== "estimated" || cell.paise == null || cell.confirmedPaise == null) return null;
  const estimated = cell.paise - cell.confirmedPaise;
  if (Math.round(estimated / 100) === 0) return null;
  const cycles = column.adsEstimated ?? [];
  const named = column.app == null && new Set(cycles.map((item) => item.app)).size > 1;
  const parts = cycles.map(
    (item) =>
      `${named ? `${item.app === "zomato" ? "Zomato" : "Swiggy"} ` : ""}${formatOwnerDateRange(item.from, item.to, "never")} as ad spend × ${ratioText(item.ratio)}`,
  );
  if (column.estimatedFrom && column.estimatedTo && column.estimatedDays > 0) {
    parts.push(
      `${formatOwnerDateRange(column.estimatedFrom, column.estimatedTo, "never")} from the last 4 paid weeks`,
    );
  }
  const firstCycle = cycles.map((item) => item.from).sort()[0] ?? null;
  const confirmedTo = firstCycle ? addDays(firstCycle, -1) : column.confirmedTo;
  const head =
    payoutRupees(cell.confirmedPaise) +
    " confirmed" +
    (confirmedTo ? ` to ${dayText(confirmedTo)}` : "") +
    ", plus ≈" +
    NBSP +
    payoutRupees(estimated) +
    " estimated";
  return parts.length > 0 ? `${head}: ${parts.join(", ")}.` : `${head}.`;
}

function ratioText(ratio: number): string {
  return String(Math.round(ratio * 100) / 100);
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** A no-break space, so "≈" never ends a line apart from its amount. */
const NBSP = "\u00a0";

function figureOf(cell: PnlCell | undefined): number | null {
  return cell && (cell.state === "exact" || cell.state === "estimated") ? cell.paise : null;
}

/**
 * The "In plain words" paragraph under the table, built from the figures shown. Every amount, app
 * and day in it comes from the answer.
 */
export function plainWords(input: {
  columns: readonly PnlColumn[];
  from: string;
  toInclusive: string;
  profit: PnlCell | null;
}): string | null {
  const apps = input.columns.filter((column) => column.app != null);
  if (apps.length === 0) return null;
  const total =
    input.columns.find((column) => column.isTotal) ?? (apps.length === 1 ? apps[0] : undefined);
  const lines: string[] = [];
  const range = formatOwnerDateRange(input.from, input.toInclusive, "never");
  const mark = (cell: PnlCell | undefined) => (cell?.state === "estimated" ? `≈${NBSP}` : "");
  const about = (cell: PnlCell | undefined) => (cell?.state === "estimated" ? "about " : "");
  const per = (cell: PnlCell | undefined) => Math.round(cell?.per100 ?? 0);
  const whole = total ? figureOf(total.rows.money_to_bank) : null;
  const allExact = apps.every(
    (column) =>
      column.estimatedDays === 0 &&
      Object.values(column.rows).every(
        (item) => item.state !== "estimated" && item.state !== "not-in-yet",
      ),
  );
  const appsName = apps.length > 1 ? "both apps" : (apps[0]?.name ?? "");
  if (total && whole != null) {
    const money = total.rows.money_to_bank;
    const order = total.rows.order_value;
    if (allExact) {
      lines.push(`On ${range}, every day is paid on ${appsName}, so nothing here is estimated.`);
    }
    if (figureOf(order) != null) {
      lines.push(
        `Customers ordered ${mark(order)}${payoutRupees(order?.paise ?? 0)}; after discounts, refunds, app charges and ads, ${mark(money)}${payoutRupees(whole)} reached your bank: ${about(money)}₹${per(money)} of every ₹100.`,
      );
    }
    const shown = apps.filter((column) => figureOf(column.rows.money_to_bank) != null);
    const sorted = [...shown].sort(
      (a, b) => (b.rows.money_to_bank?.per100 ?? 0) - (a.rows.money_to_bank?.per100 ?? 0),
    );
    const hi = sorted[0];
    const lo = sorted[1];
    if (hi && lo) {
      let line = `${hi.name} left you ₹${per(hi.rows.money_to_bank)} of every ₹100 and ${lo.name} ₹${per(lo.rows.money_to_bank)}`;
      const gap = (hi.rows.money_to_bank?.per100 ?? 0) - (lo.rows.money_to_bank?.per100 ?? 0);
      const dHi = hi.rows.discounts?.per100;
      const dLo = lo.rows.discounts?.per100;
      // "Mostly because" only when the discount gap is at least half of the gap in money.
      if (dHi != null && dLo != null && gap > 0 && dLo - dHi >= gap / 2) {
        line += `, mostly because your ${lo.name} discounts were ₹${Math.round(dLo)} of every ₹100 against ₹${Math.round(dHi)} on ${hi.name}`;
      }
      lines.push(`${line}.`);
    }
  } else {
    for (const column of apps) {
      const money = column.rows.money_to_bank;
      const order = column.rows.order_value;
      if (figureOf(money) == null || figureOf(order) == null) continue;
      lines.push(
        `On ${column.name}, ${about(money)}₹${per(money)} of every ₹100 customers ordered reached your bank before your own costs (${mark(money)}${payoutRupees(money?.paise ?? 0)} of ${mark(order)}${payoutRupees(order?.paise ?? 0)}).`,
      );
    }
    for (const column of apps) {
      if (figureOf(column.rows.money_to_bank) != null) continue;
      const when = column.confirmedTo ? `after ${dayText(column.confirmedTo)}` : "for these days";
      const rest = total
        ? ` and the ${apps.length > 1 ? "both-apps " : ""}total are`
        : apps.length > 1
          ? " is"
          : " is";
      lines.push(`${column.name}'s payouts ${when} are not in, so its figure${rest} not ready.`);
    }
  }
  const profit = input.profit;
  if (profit?.state === "not-complete") {
    const count = profit.needs?.length ?? 0;
    lines.push(
      count >= 6
        ? "Your profit needs your own costs, which are not added yet."
        : `Your profit needs ${count} more ${count === 1 ? "entry" : "entries"} in Settings.`,
    );
  } else if (profit && figureOf(profit) != null) {
    const paise = profit.paise ?? 0;
    lines.push(
      paise < 0
        ? `After your own costs, that is a loss of ${mark(profit)}${payoutRupees(-paise)} before interest and tax.`
        : `After your own costs, ${mark(profit)}${payoutRupees(paise)} is left before interest and tax.`,
    );
  }
  return lines.length > 0 ? lines.join(" ") : null;
}

/**
 * The paid-view callout line: every day of the range is in a payout file for every shown app, so
 * nothing is estimated. Null when that isn't true.
 */
export function paidViewNote(
  columns: readonly PnlColumn[],
  from: string,
  toInclusive: string,
): string | null {
  const apps = columns.filter((column) => column.app != null);
  if (apps.length === 0) return null;
  const paid = apps.every(
    (column) =>
      column.estimatedDays === 0 &&
      column.confirmedFrom != null &&
      column.confirmedTo != null &&
      column.confirmedFrom <= from &&
      column.confirmedTo >= toInclusive &&
      Object.values(column.rows).every(
        (item) => item.state !== "estimated" && item.state !== "not-in-yet",
      ),
  );
  if (!paid) return null;
  const who = apps.length > 1 ? "both apps" : (apps[0]?.name ?? "");
  return `Every day from ${formatOwnerDateRange(from, toInclusive, "never")} is in a payout file for ${who}, so every figure is exact.`;
}

/**
 * The Check line under the table, for every column that has every figure (PLAN §5 item 3):
 * "Zomato: total sales … − app costs … = …; Swiggy: …; Both apps: …. This is the same …".
 * Columns without a figure (Not in yet, "—" in an app column) are left out.
 */
export function checkLine(columns: readonly PnlColumn[]): string | null {
  const parts: string[] = [];
  for (const column of columns) {
    const sales = column.rows.total_sales;
    const costs = column.rows.app_costs;
    const money = column.rows.money_to_bank;
    if (!sales || !costs || !money) continue;
    const ready = [sales, costs, money].every(
      (cell) => (cell.state === "exact" || cell.state === "estimated") && cell.paise != null,
    );
    if (!ready) continue;
    const mark = [sales, costs, money].some((cell) => cell.state === "estimated") ? `≈${NBSP}` : "";
    const text = (cell: PnlCell) => mark + payoutRupees(cell.paise);
    parts.push(
      column.name +
        ": total sales " +
        text(sales) +
        " − app costs " +
        text(costs) +
        " = " +
        text(money),
    );
  }
  if (parts.length === 0) return null;
  return (
    parts.join("; ") +
    ". This is the same as Net Payout on the Payouts page. Money to your bank is not profit: food, staff and rent still come out of it."
  );
}
