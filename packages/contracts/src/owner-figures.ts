/**
 * Every labelled money / count figure on the owner pages (Overview, Topline, Payouts), with the
 * source it is worked out from. A label names its source, so the same label never shows two
 * different numbers: daily-report figures end "(daily report)", payout-file figures end
 * "(payout)" (or already say "Payout"), and a figure that mixes both says "(daily report + payout)".
 * Every page takes its labels and (i) text from here.
 */

export type FigureSource = "daily_report" | "payout_file" | "mixed";
export type FigurePage = "overview" | "topline" | "payouts" | "charges" | "refunds" | "discounts";

export type OwnerFigure = {
  label: string;
  source: FigureSource;
  /** Pages that show it, for the label table. */
  pages: readonly FigurePage[];
  /** The (i) text: what it is, where it comes from, and why it can differ from its look-alike. */
  info: string;
  /** The face on the Charges and Refunds pages, where every figure's source is plain from the panel. */
  short?: string;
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
    short: "Total Orders",
    source: "daily_report",
    pages: ["overview", "topline", "refunds"],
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
    short: "Platform Charges",
    source: "payout_file",
    pages: ["overview", "payouts", "charges"],
    info:
      "Commission, fees, tax on fees, TDS and TCS the apps took. Not discounts, not ads, not the GST you collected from customers. " +
      FROM_PAYOUT,
  },
  charges_pct: {
    label: "Platform Charges % (payout)",
    short: "Platform Charges %",
    source: "payout_file",
    pages: ["charges"],
    info: "Platform Charges divided by Order Value. 23.3% means the apps kept about ₹23.30 of every ₹100 ordered.",
  },
  commission: {
    label: "Commission (payout)",
    short: "Commission",
    source: "payout_file",
    pages: ["charges"],
    info: "The app's main cut for each order. " + FROM_PAYOUT,
  },
  commission_pct: {
    label: "Commission % (payout)",
    short: "Commission %",
    source: "payout_file",
    pages: ["charges"],
    info: "Commission divided by Order Value: the app's main cut out of every ₹100 ordered.",
  },
  fees: {
    label: "Fees (payout)",
    short: "Fees",
    source: "payout_file",
    pages: ["charges"],
    info: "Other fees on top of commission. The payout files give one fees line, so it can't be split (payment gateway, long distance and so on).",
  },
  tax_on_fees: {
    label: "Tax on Fees (payout)",
    short: "Tax on Fees",
    source: "payout_file",
    pages: ["charges"],
    info: "GST the apps charge on their own fees. It is not GST on your sales.",
  },
  tds_tcs: {
    label: "TDS + TCS (payout)",
    short: "TDS + TCS",
    source: "payout_file",
    pages: ["charges"],
    info: "Tax the app holds back for the government. It counts as a charge here, but it is claimable.",
  },
  paid_due: {
    label: "Paid / due (payout)",
    short: "Paid / due",
    source: "payout_file",
    pages: ["charges"],
    info: "The bank amount. One payment can cover an earlier week, see Payouts for the difference.",
  },
  refunds: {
    label: "Complaint Refunds (payout)",
    short: "Refund Amount",
    source: "payout_file",
    pages: ["overview", "payouts", "refunds"],
    info: "Money taken back for complaints on delivered orders. " + FROM_PAYOUT,
  },
  refund_pct: {
    label: "Refund % of Order Value (payout)",
    short: "Refund % of Order Value",
    source: "payout_file",
    pages: ["refunds"],
    info: "Refund Amount divided by Order Value (payout), the same Order Value as Charges.",
  },
  cancelled_still_paid: {
    label: "Cancelled Orders Still Paid (payout)",
    short: "Cancelled Orders Still Paid",
    source: "payout_file",
    pages: ["refunds"],
    info: "How many cancelled orders the app still paid you for. Not the same as how many orders were cancelled. A count is never estimated: it shows once every day in the range is settled.",
  },
  complaints: {
    label: "Complaints (daily report)",
    short: "Complaints",
    source: "daily_report",
    pages: ["refunds"],
    info: "Orders a customer complained about, from the apps' daily reports. Zomato and Swiggy added together.",
  },
  complaints_pct: {
    label: "Complaints % of Orders (daily report)",
    short: "Complaints % of Orders",
    source: "daily_report",
    pages: ["refunds"],
    info: "Complaints divided by delivered orders on the same days. Rebuilt from the sums, never averaged.",
  },
  refunded_complaints: {
    label: "Refunded Complaints (daily report)",
    short: "Refunded Complaints",
    source: "daily_report",
    pages: ["refunds"],
    info: "Complaints where the app refunded the customer, from the daily reports. It is not the same as the money you were charged (Refund Amount, from the payout files). A Zomato day with no refund split has no figure and is left out of this total.",
  },
  prep_time: {
    label: "Prep Time (daily report)",
    short: "Prep time",
    source: "daily_report",
    pages: ["refunds"],
    info: "Average minutes from order to food ready, rebuilt from each day's prep minutes times its orders.",
  },
  ready_on_time: {
    label: "Ready on Time (daily report)",
    short: "Ready on time",
    source: "daily_report",
    pages: ["refunds"],
    info: "Orders where food was ready when the app expected it, as a share of delivered orders.",
  },
  late_10: {
    label: "Late by 10+ Min (daily report)",
    short: "Late by 10+ min",
    source: "daily_report",
    pages: ["refunds"],
    info: "Orders ready 10 or more minutes after the app expected, and their share of delivered orders.",
  },
  poor_rated: {
    label: "Poor-rated Orders (daily report)",
    short: "Poor-rated orders",
    source: "daily_report",
    pages: ["refunds"],
    info: "Orders the customer rated poorly, out of the orders that got a rating. Few orders get a rating, so both counts are shown.",
  },
  rating: {
    label: "Rating (daily report)",
    short: "Rating",
    source: "daily_report",
    pages: ["refunds"],
    info: "Zomato: the average of the daily ratings, rebuilt from their sum and days. Swiggy's rating isn't fetched yet.",
  },
  bad_orders: {
    label: "Bad Orders (daily report)",
    short: "Bad orders",
    source: "daily_report",
    pages: ["refunds"],
    info: "Orders Zomato's daily report marks as bad orders.",
  },
  offline_time: {
    label: "Offline Time (daily report)",
    short: "Offline time",
    source: "daily_report",
    pages: ["refunds"],
    info: "Hours the outlet was offline on Zomato, from its daily report.",
  },
  bolt_late_5: {
    label: "Bolt Orders Late by 5+ Min (daily report)",
    short: "Bolt orders late by 5+ min",
    source: "daily_report",
    pages: ["refunds"],
    info: "Swiggy Bolt (fast delivery) orders ready 5 or more minutes late, out of all Bolt orders.",
  },
  rejected_by_you: {
    label: "Rejected by You (daily report)",
    short: "Rejected by you",
    source: "daily_report",
    pages: ["refunds"],
    info: "Zomato orders you rejected, as a share of delivered orders.",
  },
  cancelled_by_you: {
    label: "Cancelled by You (daily report)",
    short: "Cancelled by you",
    source: "daily_report",
    pages: ["refunds"],
    info: "Swiggy orders you cancelled, as a share of delivered orders.",
  },
  cancelled_payout: {
    label: "Cancelled Order Payout",
    source: "payout_file",
    pages: ["overview", "refunds"],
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
  total_discounts: {
    label: "Total Discounts (daily report)",
    short: "Total Discounts",
    source: "daily_report",
    pages: ["discounts"],
    info: "Discounts you gave on delivered orders, as each app reports them in its daily report. Zomato and Swiggy added together.",
  },
  discount_per100: {
    label: "Discounts per ₹100 of Order Value (daily report)",
    short: "Discounts per ₹100 of order value",
    source: "daily_report",
    pages: ["discounts"],
    info: "Discounts divided by the order value before any discount, times 100. Zomato's order value is its sales plus its discount; Swiggy's is its own order value figure. Built from the totals, never averaged.",
  },
  discount_orders: {
    label: "Orders with a Discount (daily report)",
    short: "Orders with a Discount",
    source: "daily_report",
    pages: ["discounts"],
    info: "Orders that had any discount, divided by all delivered orders.",
  },
  discount_avg: {
    label: "Avg Discount / Order (daily report)",
    short: "Avg Discount / Order",
    source: "daily_report",
    pages: ["discounts"],
    info: "Discounts divided by all delivered orders, including orders with no discount.",
  },
  discount_sales: {
    label: "Sales, after discounts (daily report)",
    short: "Sales, after discounts",
    source: "daily_report",
    pages: ["discounts"],
    info: "Sales on delivered orders after the discount.",
  },
  offer_order_sales: {
    label: "Offer Order Sales (daily report)",
    short: "Offer Order Sales",
    source: "daily_report",
    pages: ["discounts"],
    info: "Value of the orders that had an offer, before the discount. Zomato only.",
  },
  discount_of_offer_sales: {
    label: "Discount of Offer-Order Sales (daily report)",
    short: "Discount of offer-order sales",
    source: "daily_report",
    pages: ["discounts"],
    info: "Discounts divided by Offer Order Sales. Zomato only.",
  },
  discount_order_value: {
    label: "Order Value, before discounts (daily report)",
    short: "Order value, before discounts",
    source: "daily_report",
    pages: ["discounts"],
    info: "What customers' food cost before any discount (Swiggy's own figure).",
  },
  discount_of_order_value: {
    label: "Discount of Order Value (daily report)",
    short: "Discount of order value",
    source: "daily_report",
    pages: ["discounts"],
    info: "Discounts divided by the order value before discounts, as a share. Swiggy only.",
  },
  discount_per100_payout: {
    label: "Discounts per ₹100 of Order Value (payout)",
    short: "Per ₹100 of order value (payout files)",
    source: "payout_file",
    pages: ["discounts"],
    info: "Discount in the payout files divided by the order value in the same files, times 100. Settled days are exact; later days are estimated from the last 4 settled payout weeks when that is reliable, and stop 21 days after the last payout. It differs a little from Discounts per ₹100 of Order Value (daily report).",
  },
  offer_breakdown: {
    label: "Where the Discounts Go (payout)",
    short: "Where the discounts go",
    source: "payout_file",
    pages: ["discounts"],
    info: "What the app took off your payout as discounts, from its payout files. Offers = the app's offer discount. Other = a second restaurant discount column in the file.",
  },
} as const satisfies Record<string, OwnerFigure>;

export type OwnerFigureKey = keyof typeof OWNER_FIGURES;

export function figureLabel(key: OwnerFigureKey): string {
  return OWNER_FIGURES[key].label;
}

export function figureInfo(key: OwnerFigureKey): string {
  return OWNER_FIGURES[key].info;
}

/** The Charges page face: the short label when the figure has one. */
export function figureShort(key: OwnerFigureKey): string {
  const figure: OwnerFigure = OWNER_FIGURES[key];
  return figure.short ?? figure.label;
}

/** The (i) text for a label, for a row that only knows its label. */
export function figureInfoByLabel(label: string): string | undefined {
  return Object.values(OWNER_FIGURES).find((figure) => figure.label === label)?.info;
}

/** Rows a Swiggy ad-budget change moves: only these carry the ~10% note. */
export function isAdAffected(key: string): boolean {
  return key === "net_payout" || key === "payout_pct" || key === "total_deductions";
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
