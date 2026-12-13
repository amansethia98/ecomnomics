/**
 * The Charges page: how much of every ₹100 ordered Zomato and Swiggy keep, and whether that is
 * changing. It reads the same answer as Overview (one date picker, one timeline) plus every chart
 * day per app and every payout cycle touching the range with all its lines, so the cycle detail
 * needs no second call. Money is whole paise; dates are IST civil days (YYYY-MM-DD).
 */
import * as z from "zod";
import { OverviewDataSchema } from "./owner-overview.js";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." });
const App = z.enum(["zomato", "swiggy"]);

/** One app's day on the chart, summed over the picked outlets. */
export const ChargesDaySchema = z.object({
  app: App,
  date: IsoDate,
  kind: z.enum(["actual", "estimate"]),
  orderValuePaise: z.number(),
  chargesPaise: z.number(),
  commissionPaise: z.number(),
});
export type ChargesDay = z.infer<typeof ChargesDaySchema>;

/** One ad line of a cycle, by its type in the file. */
export const ChargesAdLineSchema = z.object({ label: z.string(), paise: z.number() });

/** A payout cycle with every line (all from its order rows and its cycle row). */
export const ChargesCycleSchema = z.object({
  /** Link form: "zomato-2026-11-23" (with "-2", "-3" for further outlets on the same cycle). */
  id: z.string(),
  app: App,
  outletName: z.string(),
  from: IsoDate,
  toInclusive: IsoDate,
  /** paid: has a bank amount · pending: not settled yet · settled_no_amount: settled, no amount in the file. */
  status: z.enum(["paid", "pending", "settled_no_amount"]),
  settlementDate: IsoDate.nullable(),
  orderValuePaise: z.number(),
  discountsPaise: z.number(),
  commissionPaise: z.number(),
  feesPaise: z.number(),
  taxesPaise: z.number(),
  tdsPaise: z.number(),
  tcsPaise: z.number(),
  chargesPaise: z.number(),
  gstCollectedPaise: z.number(),
  refundsPaise: z.number(),
  /** Ad charge for the cycle; null until the ad line arrives. */
  adsPaise: z.number().nullable(),
  adLines: z.array(ChargesAdLineSchema),
  /** Order rows' net payout minus ads. */
  netPayoutPaise: z.number(),
  paidPaise: z.number().nullable(),
  /** Pending only: what is still due (net payout before ads, less any ad line in). */
  duePaise: z.number().nullable(),
  /**
   * The file has no ad line for this cycle yet (a real ₹0 line is a line). Absent when it has one.
   * A pending cycle then shows "Not in file yet" for Due.
   */
  adLineMissing: z.boolean().optional(),
  /**
   * Only when adLineMissing: the ad charge worked out from daily ad spend × the earlier cycles'
   * ratio, or null when too few earlier cycles have an ad line (or the daily report shows no ad
   * spend). Net payout after this estimate is `netPayoutPaise - estimatedAdsPaise`.
   */
  estimatedAdsPaise: z.number().nullable().optional(),
  /** Last 4 characters of the bank reference only. */
  refLast4: z.string().nullable(),
  delivered: z.number(),
  cancelled: z.number(),
});
export type ChargesCycle = z.infer<typeof ChargesCycleSchema>;

/** A weekly cycle expected in the range whose payout file has not arrived. */
export const ChargesMissingCycleSchema = z.object({
  app: App,
  outletName: z.string(),
  from: IsoDate,
  toInclusive: IsoDate,
});
export type ChargesMissingCycle = z.infer<typeof ChargesMissingCycleSchema>;

export const ChargesBlockSchema = z.object({
  from: IsoDate,
  toInclusive: IsoDate,
  days: z.array(ChargesDaySchema),
  /** Newest first. */
  cycles: z.array(ChargesCycleSchema),
  notInYet: z.array(ChargesMissingCycleSchema),
});
export type ChargesBlock = z.infer<typeof ChargesBlockSchema>;

/** GET /api/v1/restaurants/:restaurantId/charges: Overview's answer plus charges. */
export const ChargesDataSchema = OverviewDataSchema.extend({ charges: ChargesBlockSchema });
export type ChargesData = z.infer<typeof ChargesDataSchema>;

/** The 409 code while live Charges is switched off for a restaurant (same switch as Payouts). */
export const CHARGES_LIVE_OFF_CODE = "charges_live_off";

/** "zomato-2026-11-23", the link form of a cycle (?cycle=). */
export function chargesCycleId(app: "zomato" | "swiggy", from: string, nth = 1): string {
  return nth > 1 ? app + "-" + from + "-" + nth : app + "-" + from;
}

/** Charges as a share of order value, or null when there is no order value. */
export function chargesPct(partPaise: number, orderValuePaise: number): number | null {
  if (orderValuePaise === 0) return null;
  return (partPaise / orderValuePaise) * 100;
}
