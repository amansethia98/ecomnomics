import type {
  MoneyWentLine,
  OwnerMetricsResponse,
  OwnerMetricsSeriesPoint,
} from "@rakazo/contracts";

/** Everything the blocks test page draws. Shapes come straight from the numbers and payments reads. */
export interface BlocksData {
  restaurantName: string;
  today: string;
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
  moneyWent: { cycleLabel: string; basePaise: number | null; lines: MoneyWentLine[] } | null;
}

declare global {
  interface Window {
    /** Local look tests can hand the page a snapshot; it is never fetched or stored. */
    __OWNER_BLOCKS_DATA__?: BlocksData;
  }
}
