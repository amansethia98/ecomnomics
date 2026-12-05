import type {
  MoneyWentLine,
  OwnerMetricsResponse,
  OwnerMetricsSeriesPoint,
} from "@rakazo/contracts";

/** Everything the blocks test page draws. Shapes come straight from the numbers and payments reads. */
export interface BlocksData {
  restaurantName: string;
  today: string;
  /** Clock hour in India when the numbers were read; before a platform's morning run its latest day is Late. */
  hourIst?: number;
  outlets: Array<{ id: string; name: string }>;
  platforms: Array<"zomato" | "swiggy">;
  metrics: Pick<
    OwnerMetricsResponse,
    | "platform"
    | "from"
    | "to"
    | "grain"
    | "lagBanner"
    | "lastCompleteDay"
    | "values"
    | "series"
    | "compare"
    | "note"
  >;
  /** The same window read per platform, for tap-to-split and the platform filter. */
  split: Partial<
    Record<
      "zomato" | "swiggy",
      Pick<OwnerMetricsResponse, "values" | "series" | "compare"> & {
        series: OwnerMetricsSeriesPoint[] | null;
      }
    >
  >;
  /** The latest settled payout, whatever dates the filter shows. `to` is the exclusive end. */
  moneyWent: {
    platform?: "zomato" | "swiggy";
    from: string;
    to: string;
    basePaise: number | null;
    lines: MoneyWentLine[];
  } | null;
}
