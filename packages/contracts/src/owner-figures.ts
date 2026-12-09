/**
 * Every labelled money / count figure on the owner pages (Overview, Topline, Payouts), with the
 * source it is worked out from. A label names its source, so the same label never shows two
 * different numbers: daily-report figures end "(daily report)", payout-file figures end
 * "(payout)" (or already say "Payout"), and a figure that mixes both says "(daily report + payout)".
 * Every page takes its labels and (i) text from here.
 */

export type FigureSource = "daily_report" | "payout_file" | "mixed";
export type FigurePage = "overview" | "topline" | "payouts";

export type OwnerFigure = {
  label: string;
  source: FigureSource;
  /** Pages that show it, for the label table. */
  pages: readonly FigurePage[];
  /** The (i) text: what it is, where it comes from, and why it can differ from its look-alike. */
  info: string;
};

const FROM_PAYOUT = "From the apps' payout files.";

export const OWNER_FIGURES = {
  sales: {
    label: "Sales (daily report)",
    source: "daily_report",
    pages: ["overview"],
    info: "Sales on delivered orders, Zomato and Swiggy added together, before the apps' charges. From the apps' daily reports, so it is exact up to the latest report. Order Value (payout) comes from the payout files instead, so the two can differ.",
  },
  orders: {
    label: "Total Orders (daily report)",
    source: "daily_report",
    pages: ["overview", "topline"],
    info: "Delivered orders only. From the apps' daily reports.",
  },
  avg_sale: {
    label: "Avg Sale per Order (daily report)",
    source: "daily_report",
    pages: ["overview"],
    info: "Sales (daily report) divided by delivered orders. Topline's Avg Order Value divides Gross Order Value instead, so the two differ.",
  },
  gov: {
    label: "Gross Order Value (daily report)",
    source: "daily_report",
    pages: ["topline"],
    info: "An estimate from the daily reports: net sales plus discounts, for delivered orders. Order Value (payout) is the exact figure from the payout files, which arrive about a week later.",
  },
  aov_gov: {
    label: "Avg Order Value (daily report)",
    source: "daily_report",
    pages: ["topline"],
    info: "Gross Order Value (daily report) divided by delivered orders. Overview's Avg Sale per Order divides Sales instead, so the two differ.",
  },
  discounts_daily: {
    label: "Discounts (daily report)",
    source: "daily_report",
    pages: ["overview"],
    info: "Discounts you funded in this period. From the apps' daily reports, so it is exact up to the latest report. Discounts (payout) is what the payout files settled, counted by payout week, so the two can differ.",
  },
  ad_spend_daily: {
    label: "Zomato Ad Spend (daily report)",
    source: "daily_report",
    pages: ["overview"],
    info: "What Zomato says you spent on ads each day, from its daily report. Swiggy doesn't report daily ad spend. Ads Charged (payout) is the ad charge the payout files took, counted by payout week, so the two can differ.",
  },
  ad_spend_mixed: {
    label: "Ad Spend (daily report + payout)",
    source: "mixed",
    pages: ["overview"],
    info: "Zomato's daily ad spend (daily report) plus Swiggy's ad charge from its payout files, because Swiggy has no daily ad spend. Ads Charged (payout) counts the payout files' ad charge only, so the two can differ.",
  },
  ads_payout: {
    label: "Ads Charged (payout)",
    source: "payout_file",
    pages: ["overview", "payouts"],
    info: "The ad charge the apps took in their payout files, counted by payout week and spread evenly over its days. Ad Spend (daily report) counts the day each ad ran, so the two can differ.",
  },
  order_value: {
    label: "Order Value (payout)",
    source: "payout_file",
    pages: ["payouts"],
    info: "What your orders were worth in the apps' payout files: delivered and cancelled orders, before discounts and the apps' charges. It comes from the payout file, so it can differ from Sales (daily report) on Overview.",
  },
  discounts_payout: {
    label: "Discounts (payout)",
    source: "payout_file",
    pages: ["payouts"],
    info: "Discounts you funded, as settled in the payout files, counted by payout week. Discounts (daily report) on Overview comes from the daily reports, so the two can differ.",
  },
  platform_charges: {
    label: "Platform Charges (payout)",
    source: "payout_file",
    pages: ["overview", "payouts"],
    info: "Commission, fees, tax on fees, TDS and TCS taken by the apps. " + FROM_PAYOUT,
  },
  refunds: {
    label: "Complaint Refunds (payout)",
    source: "payout_file",
    pages: ["overview", "payouts"],
    info: "Money taken back for complaints on delivered orders. " + FROM_PAYOUT,
  },
  cancelled_payout: {
    label: "Cancelled Order Payout",
    source: "payout_file",
    pages: ["overview"],
    info: "What the apps still paid you for orders that were cancelled. " + FROM_PAYOUT,
  },
  net_payout: {
    label: "Net Payout",
    source: "payout_file",
    pages: ["overview", "payouts"],
    info:
      "What the apps pay you for orders in these dates, after discounts, their charges and ads. Not profit. " +
      FROM_PAYOUT,
  },
  payout_pct: {
    label: "Payout %",
    source: "payout_file",
    pages: ["overview", "payouts"],
    info: "Net Payout as a share of Order Value (payout). Not profit. " + FROM_PAYOUT,
  },
  total_deductions: {
    label: "Total Deductions (payout)",
    source: "payout_file",
    pages: ["payouts"],
    info:
      "Everything between Order Value and Net Payout: discounts, platform charges, ads and refunds, less what the apps still paid for cancelled orders. " +
      FROM_PAYOUT,
  },
  other: {
    label: "Cancelled Payout & Other",
    source: "payout_file",
    pages: ["payouts"],
    info:
      "Cancelled-order payout and other small items: whatever balances the list, so it adds up to Net Payout exactly. " +
      FROM_PAYOUT,
  },
  max_order: {
    label: "Max Order Value (payout)",
    source: "payout_file",
    pages: ["topline"],
    info: "The biggest single delivered order in this range. " + FROM_PAYOUT,
  },
  min_order: {
    label: "Min Order Value (payout)",
    source: "payout_file",
    pages: ["topline"],
    info: "The smallest single delivered order in this range. " + FROM_PAYOUT,
  },
  median_order: {
    label: "Median Order Value (payout)",
    source: "payout_file",
    pages: ["topline"],
    info:
      "The middle delivered order in this range: half the orders were bigger, half smaller. " +
      FROM_PAYOUT,
  },
  packaging: {
    label: "Total Packaging (payout)",
    source: "payout_file",
    pages: ["topline"],
    info: "Packaging charges on delivered orders in this range. " + FROM_PAYOUT,
  },
  packaging_pct: {
    label: "Packaging % of Item Total (payout)",
    source: "payout_file",
    pages: ["topline"],
    info:
      "Packaging charges as a share of the item total (the order value before packaging) on delivered orders. " +
      FROM_PAYOUT,
  },
} as const satisfies Record<string, OwnerFigure>;

export type OwnerFigureKey = keyof typeof OWNER_FIGURES;

export function figureLabel(key: OwnerFigureKey): string {
  return OWNER_FIGURES[key].label;
}

export function figureInfo(key: OwnerFigureKey): string {
  return OWNER_FIGURES[key].info;
}

/** The (i) text for a label, for a row that only knows its label. */
export function figureInfoByLabel(label: string): string | undefined {
  return Object.values(OWNER_FIGURES).find((figure) => figure.label === label)?.info;
}

/** Rows a Swiggy ad-budget change moves: only these carry the ~10% note. */
export function isAdAffected(key: string): boolean {
  return (
    key === "net_payout" ||
    key === "payout_pct" ||
    key === "total_deductions" ||
    key === "ads" ||
    key === "ad_spend"
  );
}

/** A paise amount as it is shown: whole rupees. */
export function shownPaise(paise: number): number {
  return Math.round(paise / 100) * 100;
}

/**
 * Both apps' figure: the sum of each app's shown (whole-rupee) figure, so Both always equals
 * Zomato + Swiggy as the owner reads them. Null parts count as nothing.
 */
export function sumShown(parts: ReadonlyArray<number | null | undefined>): number {
  return parts.reduce<number>((total, part) => total + (part == null ? 0 : shownPaise(part)), 0);
}
