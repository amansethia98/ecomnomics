import type {
  AccountingBlock,
  AccountingCardKey,
  AccountingCell,
  AccountingColumn,
  AccountingData,
  AccountingPayment,
} from "@rakazo/contracts";
import { formatOwnerDateRange } from "@rakazo/contracts";
import { payoutRupees } from "../blocks/payout-estimate";
import type { CellFace, StatementRowDef, StatementSectionDef } from "../pnl/pnl-model";

/** The GST and tax statement: the rows, top to bottom. Every value is worded in accountingFace. */
export const ACCOUNTING_SECTIONS: readonly StatementSectionDef[] = [
  {
    key: "food",
    title: "GST on your food sales · 5%",
    rows: [
      {
        key: "food_sales",
        label: "Food sales after discounts",
        small: "what the 5% GST is worked out on",
        help: "What customers paid for the food, after discounts, before GST. The 5% GST is worked out on this.",
        sign: "none",
      },
      {
        key: "gst_collected",
        label: "GST customers paid",
        small: "added to their bill",
        help: "The 5% GST added to customers' bills on your app orders.",
        sign: "none",
      },
      {
        key: "gst_paid_95",
        label: "Paid by the app for you",
        small: "the app pays it to the government (section 9(5))",
        help: "Under section 9(5) the app pays the GST on food orders to the government for you. You don't pay this part yourself.",
        sign: "none",
        indent: true,
      },
      {
        key: "gst_left",
        label: "GST left with you",
        small: "came to you in your payout",
        help: "GST customers paid that the app did not pay for you. It came to you in your payout. Ask your accountant how to file it.",
        sign: "none",
        total: true,
      },
    ],
  },
  {
    key: "charged",
    title: "GST the apps charged you · 18%",
    rows: [
      {
        key: "gst_fees",
        label: "On commission and fees",
        small: "added to the apps' fees",
        help: "The 18% GST the apps add to their commission and fees.",
        sign: "none",
        indent: true,
      },
      {
        key: "gst_ads",
        label: "On ads",
        small: "worked out: the ad charge includes 18% GST",
        help: "The ad charge includes 18% GST, so the GST in it is the charge × 18 ÷ 118. If your accountant says it has no GST in it, set that in Settings › Your costs.",
        sign: "none",
        indent: true,
      },
      {
        key: "gst_charged",
        label: "Total GST charged to you",
        small: "ask your accountant if you can claim it",
        help: "GST on fees plus GST on ads. Your accountant can tell you if you can claim it.",
        sign: "none",
        total: true,
      },
    ],
  },
  {
    key: "held",
    title: "Tax held back from your payout",
    rows: [
      {
        key: "tds",
        label: "TDS",
        small: "income tax, section 194-O",
        help: "Income tax the app held back from your payout (section 194-O). You can claim it in your income tax return.",
        sign: "none",
        indent: true,
      },
      {
        key: "tcs",
        label: "TCS",
        small: "GST, section 52",
        help: "GST the app collected at source from your payout (section 52). You can claim it in your GST return.",
        sign: "none",
        indent: true,
      },
      {
        key: "tax_held",
        label: "Total tax held back",
        small: "you can claim it in your tax returns",
        help: "TDS plus TCS.",
        sign: "none",
        total: true,
      },
    ],
  },
  {
    key: "bank",
    title: "Money to your bank",
    action: "See P&L ›",
    rows: [
      {
        key: "money_to_bank",
        label: "Money to your bank",
        small: "after every app charge and ad · same as P&L",
        help: "What reaches your bank from the apps for these order days. The same as Net Payout on Payouts and Money to Your Bank on P&L.",
        sign: "none",
        total: true,
      },
    ],
  },
];

export const ACCOUNTING_CARD_LABEL: Record<AccountingCardKey, string> = {
  gst_collected: "GST From Customers",
  gst_left: "GST Left With You",
  gst_charged: "GST Apps Charged You",
  tax_held: "Tax Held Back",
};

export const ACCOUNTING_CARD_HELP: Record<AccountingCardKey, string> = {
  gst_collected: "The 5% GST customers paid on your app orders.",
  gst_left:
    "GST customers paid that the app did not pay to the government for you. It came to you in your payout.",
  gst_charged: "The 18% GST the apps charged you on their fees and ads.",
  tax_held:
    "TDS and TCS the apps held back from your payout. You can claim them in your tax returns.",
};

const NA: AccountingCell = {
  state: "na",
  paise: null,
  confirmedPaise: null,
  per100: null,
  previousPaise: null,
};

export function shortDay(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}

function pctText(value: number | null | undefined): string | null {
  if (value == null) return null;
  return `${value.toFixed(2)}%`;
}

/** The earliest day any shown app's payout files stop at: a Both figure is exact only to there. */
export function bothExactTo(columns: readonly AccountingColumn[]): string | null {
  const days = columns
    .filter((column) => column.app != null && column.confirmedTo)
    .map((column) => column.confirmedTo as string)
    .sort();
  return days[0] ?? null;
}

function appName(app: string): string {
  return app === "zomato" ? "Zomato" : "Swiggy";
}

function blockedText(cell: AccountingCell, what = "not in yet"): string | null {
  const apps = cell.blockedBy ?? [];
  if (apps.length === 0) return null;
  return `${apps.map(appName).join(" and ")} ${what}`;
}

/** The small line for a shown figure (exact or ≈). */
function figureLine(
  row: StatementRowDef,
  cell: AccountingCell,
  column: AccountingColumn,
  columns: readonly AccountingColumn[],
): string | null {
  switch (row.key) {
    case "food_sales": {
      if (column.app == null) {
        const apps = columns.filter((item) => item.app != null);
        if (apps.length < 2) return `${column.coveredDays} days`;
        return `${apps.map((item) => `${item.name} ${item.coveredDays}`).join(" · ")} days`;
      }
      return column.estimatedDays > 0
        ? `${column.coveredDays} days · ${column.estimatedDays} ≈`
        : `${column.coveredDays} days, all in payout files`;
    }
    case "gst_collected":
    case "tds": {
      const pct = pctText(cell.ratePct);
      return pct ? `${pct} of food sales` : null;
    }
    case "gst_paid_95":
    case "gst_left": {
      const pct = pctText(cell.ratePct);
      return pct ? `${pct} of the GST` : null;
    }
    case "gst_fees": {
      if (cell.state === "estimated" && cell.confirmedPaise != null) {
        const to = column.app == null ? bothExactTo(columns) : column.confirmedTo;
        if (to) return `${payoutRupees(cell.confirmedPaise)} exact to ${shortDay(to)}`;
      }
      const pct = pctText(cell.ratePct);
      return pct && cell.basePaise != null
        ? `${pct} of ${payoutRupees(cell.basePaise)} fees`
        : null;
    }
    case "gst_ads":
      if (cell.reason) return cell.reason;
      return cell.basePaise != null ? `from ${payoutRupees(cell.basePaise)} of ads` : null;
    case "gst_charged":
      return "on fees and ads";
    case "money_to_bank":
      return cell.ratePct != null ? `₹${cell.ratePct.toFixed(2)} of every ₹100 ordered` : null;
    default:
      return null;
  }
}

/**
 * A Both figure that is Not in yet still shows what the apps that are in add up to ("₹2,94,990 so
 * far"), the same way Payouts words an app that is not in yet. Null when no app is in yet.
 */
function bothSoFar(
  row: StatementRowDef,
  cell: AccountingCell,
  columns: readonly AccountingColumn[],
): number | null {
  const blocked = cell.blockedBy ?? [];
  const shown = columns.filter((item) => item.app != null && !blocked.includes(item.app));
  if (shown.length === 0) return null;
  const parts = shown.map((item) => item.rows[row.key]?.paise);
  if (parts.some((value) => value == null)) return null;
  return parts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

/**
 * How one statement cell reads. Every state is worded here: exact, ≈ (estimated), Not in yet (the
 * exact amount so far under it), Not complete (the covered days under it), Not available.
 */
export function accountingFace(input: {
  cell: AccountingCell | undefined;
  row: StatementRowDef;
  column: AccountingColumn;
  columns: readonly AccountingColumn[];
}): CellFace {
  const cell = input.cell ?? NA;
  const { row, column, columns } = input;
  const base = { before: null, tip: null, note: null, state: cell.state };
  if (cell.state === "na") {
    return {
      ...base,
      main: "Not available",
      tone: "grey",
      approx: false,
      sub: column.app == null ? blockedText(cell, "GST cell blank") : "GST cell blank in the file",
    };
  }
  if (cell.state === "not-in-yet") {
    let sub: string | null = null;
    if (column.app != null) {
      if (cell.confirmedPaise != null && column.confirmedTo)
        sub = `${payoutRupees(cell.confirmedPaise)} to ${shortDay(column.confirmedTo)}`;
      else if (column.coveredDays === 0) sub = "No payout file yet";
    } else {
      const soFar = bothSoFar(row, cell, columns);
      sub = [soFar != null ? payoutRupees(soFar) + " so far" : null, blockedText(cell)]
        .filter(Boolean)
        .join(" · ");
    }
    return { ...base, main: "Not in yet", tone: "nyi", approx: false, sub };
  }
  if (cell.state === "not-complete") {
    const from = cell.coveredFrom ?? column.coveredFrom;
    const to = column.coveredTo;
    const sub =
      cell.paise != null && from && to
        ? `${payoutRupees(cell.paise)} for ${formatOwnerDateRange(from, to, "never").replace(" – ", "–")}`
        : column.app == null
          ? blockedText(cell, "not complete")
          : null;
    return { ...base, main: "Not complete", tone: "grey", approx: false, sub };
  }
  const negative = (cell.paise ?? 0) < 0;
  return {
    ...base,
    main: payoutRupees(cell.paise),
    tone: negative ? "neg" : "",
    approx: cell.state === "estimated",
    sub: figureLine(row, cell, column, columns),
  };
}

/** A card: its main line and the small line under it. */
export function cardFace(cell: AccountingCell): {
  main: string;
  nyi: boolean;
  second: { kind: "estimate" | "tag" | "plain"; text: string } | null;
} {
  if (cell.state === "not-in-yet")
    return {
      main: "Not in yet",
      nyi: true,
      second:
        cell.paise != null
          ? { kind: "estimate", text: `Estimated ≈\u00a0${payoutRupees(cell.paise)}` }
          : null,
    };
  if (cell.state === "not-complete")
    return {
      main: "Not complete",
      nyi: true,
      second:
        cell.paise != null ? { kind: "plain", text: `${payoutRupees(cell.paise)} so far` } : null,
    };
  if (cell.state === "na") return { main: "Not available", nyi: true, second: null };
  return {
    main: payoutRupees(cell.paise),
    nyi: false,
    second: cell.state === "estimated" ? { kind: "tag", text: "≈ Estimated" } : null,
  };
}

const ROW_WORDS: Record<string, string> = {
  gst_paid_95: "GST paid for you",
  gst_left: "GST left with you",
  gst_fees: "fees",
  gst_ads: "ads",
  gst_charged: "GST charged",
  tds: "TDS",
  tcs: "TCS",
  tax_held: "tax held back",
  money_to_bank: "money to your bank",
  food_sales: "food sales",
  gst_collected: "GST from customers",
};

/** Callout lines: how complete each app's figures are, in plain words. */
export function coverageNotes(block: AccountingBlock): string[] {
  const lines: string[] = [];
  const range = formatOwnerDateRange(block.from, block.toInclusive, "never");
  for (const column of block.columns) {
    if (column.app == null) continue;
    const name = column.name;
    if (column.coveredDays === 0) {
      lines.push(`${name}: no payout file covers ${range} yet, so its figures read Not in yet.`);
      continue;
    }
    if (column.notComplete && column.coveredFrom && column.coveredTo) {
      const covered = formatOwnerDateRange(column.coveredFrom, column.coveredTo, "never");
      const why =
        column.coveredFrom > block.from
          ? `its first payout file starts on ${shortDay(column.coveredFrom)}`
          : `it has no data after ${shortDay(column.coveredTo)}`;
      lines.push(
        `${name}: ${why}, so its figures read Not complete. The amount for ${covered} is under each one.`,
      );
      continue;
    }
    if (column.estimatedDays === 0) {
      lines.push(`${name}: every day of ${range} is in a payout file, so its figures are exact.`);
    } else if (column.confirmedTo && column.estimatedFrom && column.estimatedTo) {
      const nyi = Object.entries(column.rows)
        .filter(([, cell]) => cell.state === "not-in-yet")
        .map(([key]) => ROW_WORDS[key] ?? key);
      const tail =
        nyi.length > 0
          ? ` Its ${listWords(nyi)} can't be estimated well yet, so they read Not in yet.`
          : "";
      lines.push(
        `${name}: exact to ${shortDay(column.confirmedTo)}; ${formatOwnerDateRange(column.estimatedFrom, column.estimatedTo, "never")} is estimated from the last 4 paid weeks.${tail}`,
      );
    }
    if (column.gstUnknown) {
      lines.push(
        `${name}: some orders have a blank GST cell in the payout file, so the GST paid for you and the GST left with you read Not available.`,
      );
    }
    if (column.adsNoGst) {
      lines.push(`${name}: your setting says the ad charge has no GST in it, so GST on ads is ₹0.`);
    }
  }
  return lines;
}

function listWords(items: readonly string[]): string {
  const unique = [...new Set(items)];
  if (unique.length <= 1) return unique.join("");
  return `${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
}

/** "Check:" Zomato's GST customers paid = paid for you + left with you; totals are their parts. */
export function checkLine(columns: readonly AccountingColumn[]): string | null {
  const lines: string[] = [];
  for (const column of columns) {
    if (column.app == null) continue;
    const collected = column.rows.gst_collected;
    const paid = column.rows.gst_paid_95;
    const left = column.rows.gst_left;
    if (!collected || !paid || !left) continue;
    const shown = (cell: AccountingCell) => cell.state === "exact" || cell.state === "estimated";
    if (!shown(collected) || !shown(paid) || !shown(left)) continue;
    lines.push(
      `${column.name}: GST customers paid ${payoutRupees(collected.paise)} = paid by ${column.name} ${payoutRupees(paid.paise)} + left with you ${payoutRupees(left.paise)}.`,
    );
    break;
  }
  lines.push(
    "Every total on this page is its parts added up. Money to your bank is the same as Net Payout on Payouts and P&L.",
  );
  return lines.join(" ");
}

/** "In plain words:" one short paragraph from the shown figures. */
export function plainWords(block: AccountingBlock, rangeName: string): string | null {
  const total = block.columns.find((column) => column.key === block.totalColumn);
  if (!total) return null;
  const parts: string[] = [];
  const collected = total.rows.gst_collected;
  const amount = (cell: AccountingCell | undefined) =>
    cell && (cell.state === "exact" || cell.state === "estimated")
      ? `${cell.state === "estimated" ? "≈ " : ""}${payoutRupees(cell.paise)}`
      : null;
  const collectedText = amount(collected);
  if (collectedText)
    parts.push(`In ${rangeName}, customers paid ${collectedText} of GST on your app orders.`);
  for (const column of block.columns) {
    if (column.app == null) continue;
    const paid = amount(column.rows.gst_paid_95);
    const left = amount(column.rows.gst_left);
    const all = amount(column.rows.gst_collected);
    if (paid && left && all) {
      parts.push(
        `${column.name} paid ${paid} of its ${all} to the government for you, and ${left} came to you in your payout.`,
      );
    } else if (column.rows.gst_paid_95?.state === "not-in-yet" && column.confirmedTo) {
      parts.push(
        `${column.name}'s share isn't final yet, because its payouts stop at ${shortDay(column.confirmedTo)}.`,
      );
    } else if (column.rows.gst_paid_95?.state === "na") {
      parts.push(
        `${column.name}'s share isn't known, because some GST cells are blank in its file.`,
      );
    }
  }
  const charged = amount(total.rows.gst_charged);
  const held = amount(total.rows.tax_held);
  if (charged || held) {
    // Both apps' totals are shown: one sentence for the apps together.
    if (charged) parts.push(`The apps also charged you ${charged} of GST on their fees and ads.`);
    if (held) parts.push(`They held back ${held} of tax that you can claim.`);
  } else {
    // A total is Not in yet: say what each app with a shown figure charged and held back.
    for (const column of block.columns) {
      if (column.app == null) continue;
      const own = amount(column.rows.gst_charged);
      const kept = amount(column.rows.tax_held);
      if (own && kept) {
        parts.push(
          `${column.name} also charged you ${own} of GST on its fees and ads, and held back ${kept} of tax that you can claim.`,
        );
      } else if (own) {
        parts.push(`${column.name} also charged you ${own} of GST on its fees and ads.`);
      } else if (kept) {
        parts.push(`${column.name} held back ${kept} of tax that you can claim.`);
      }
    }
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

export const BANK_CHECK_TEXT = {
  matches: "✓ Matches the orders",
  "no-amount": "Paid amount not in file",
} as const;

/** The Check cell of a bank payment. A gap reads "+₹10,355 not explained" in amber. */
export function bankCheck(payment: AccountingPayment): {
  text: string;
  tone: "ok" | "amber" | "dim";
} {
  if (payment.check === "matches") return { text: BANK_CHECK_TEXT.matches, tone: "ok" };
  if (payment.check === "no-amount") return { text: BANK_CHECK_TEXT["no-amount"], tone: "dim" };
  const gap = payment.gapPaise ?? 0;
  const sign = gap > 0 ? "+" : "−";
  return {
    text: `${sign}${payoutRupees(Math.abs(gap))} not explained`,
    tone: "amber",
  };
}

/**
 * An app with no payment in these dates, whose payout files stop before the range ends:
 * the "Swiggy payouts stop at 21 Nov…" note, on screen and in the CSV.
 */
export function bankStops(block: AccountingBlock): { app: string; ordersTo: string }[] {
  return (block.payoutStops ?? []).filter(
    (stop) =>
      stop.ordersTo < block.toInclusive &&
      !block.payments.some((payment) => payment.app === stop.app),
  );
}

export function bankStopNote(block: AccountingBlock): string | null {
  const stops = bankStops(block);
  if (stops.length === 0) return null;
  return stops
    .map(
      (stop) =>
        `${stop.app === "zomato" ? "Zomato" : "Swiggy"} payouts stop at ${shortDay(stop.ordersTo)}, so its newer payments aren't in this list yet.`,
    )
    .join(" ");
}

/** "Zomato ₹2,84,209 in 4 payments (1 worked out) · Swiggy …" */
export function bankSummary(
  block: AccountingBlock,
): { app: string; paise: number; text: string }[] {
  return block.paymentTotals.map((item) => ({
    app: appName(item.app),
    paise: item.paise,
    text: `in ${item.count} payment${item.count === 1 ? "" : "s"}${item.workedOut > 0 ? ` (${item.workedOut} worked out)` : ""}`,
  }));
}

function csvCell(value: string | number | null): string {
  if (value == null) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A shown figure as a plain number of rupees for Excel; words for the other states. */
function csvValue(face: CellFace, cell: AccountingCell | undefined): string | number {
  if (face.state === "exact" || face.state === "estimated") {
    return Math.round((cell?.paise ?? 0) / 100);
  }
  return face.main;
}

/**
 * The CSV is the screen: the same rows, columns and values (as plain rupees), each with its small
 * line, then the bank payments. Nothing is worked out again here.
 */
export function accountingCsv(input: {
  data: AccountingData;
  columns: readonly AccountingColumn[];
  restaurant: string;
  rangeLabel: string;
}): string {
  const { data, columns } = input;
  const block = data.accounting;
  const lines: (string | number | null)[][] = [];
  lines.push(["Accounting Summary", input.restaurant]);
  lines.push(["Dates", input.rangeLabel]);
  lines.push(["Made on", block.madeOn]);
  for (const gstin of block.gstins) {
    lines.push([
      `GSTIN ${gstin.name}`,
      gstin.gstin ?? "Not added",
      gstin.source === "restaurant" ? "restaurant's GSTIN" : null,
    ]);
  }
  lines.push([]);
  lines.push([
    "Item",
    ...columns.flatMap((column) => [`${column.name} (₹)`, `${column.name} note`]),
  ]);
  for (const section of ACCOUNTING_SECTIONS) {
    lines.push([section.title]);
    for (const row of section.rows) {
      lines.push([
        row.label,
        ...columns.flatMap((column) => {
          const cell = column.rows[row.key];
          const face = accountingFace({ cell, row, column, columns });
          const note = [face.approx ? "Estimated" : null, face.sub].filter(Boolean).join(" · ");
          return [csvValue(face, cell), note || null];
        }),
      ]);
    }
  }
  lines.push([]);
  lines.push(["Money paid into your bank (by the day it arrived)"]);
  const stopNote = bankStopNote(block);
  if (stopNote) lines.push([stopNote]);
  lines.push(["Paid on", "App", "Outlet", "For orders of", "Amount (₹)", "Check"]);
  for (const payment of block.payments) {
    lines.push([
      payment.paidOn,
      appName(payment.app),
      payment.outletName,
      formatOwnerDateRange(payment.from, payment.toInclusive, "always"),
      Math.round(payment.shownPaise / 100),
      payment.paidPaise == null
        ? `${BANK_CHECK_TEXT["no-amount"]} (worked out from the orders)`
        : bankCheck(payment).text,
    ]);
  }
  return `${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
