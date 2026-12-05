import type { OwnerMetricsSeriesPoint, OwnerMetricValue } from "@rakazo/contracts";
import { addIsoDays } from "@rakazo/contracts";

export type BlockPlatform = "all" | "zomato" | "swiggy";

const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const decimals = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });

/** Paise to "₹1,23,456" with Indian grouping. Null stays a dash, never ₹0. */
export function formatRupees(paise: number | null | undefined): string {
  if (paise == null) return "—";
  const sign = paise < 0 ? "−" : "";
  return `${sign}₹${rupees.format(Math.abs(paise) / 100)}`;
}

export function formatNumber(value: number | null | undefined, unit: string): string {
  if (value == null) return "—";
  if (unit === "paise") return formatRupees(value);
  if (unit === "pct") return `${decimals.format(value)}%`;
  return decimals.format(value);
}

export function formatValue(value: OwnerMetricValue | null | undefined): string {
  if (value?.status !== "ok") return "—";
  return formatNumber(value.value, value.unit);
}

/** Number shown in a cell or exported to Excel: rupees for money, as-is otherwise. */
export function plainNumber(value: OwnerMetricValue | null | undefined): number | null {
  if (value?.status !== "ok" || value.value == null) return null;
  return value.unit === "paise" ? Math.round(value.value) / 100 : value.value;
}

export type LabelKind =
  | "missing"
  | "late"
  | "updating"
  | "not_available"
  | "zomato_only"
  | "swiggy_only"
  | "partial_week";

/**
 * Labels a value carries. A missing day is labelled; it is never shown as zero.
 * A day with nothing stored is Late while Swiggy's two-day lag still covers it
 * (data-health.ts swiggyFirstUnclosedDay: the day before today onward), and Missing after that.
 */
export function valueLabels(
  value: OwnerMetricValue | null | undefined,
  options: { onlyPlatform?: "zomato" | "swiggy"; partialWeek?: boolean; today?: string } = {},
): LabelKind[] {
  const labels: LabelKind[] = [];
  if (!value) return ["not_available"];
  const noDay = value.health === "missing" || value.health === "empty";
  if (value.status === "not_available") {
    if (noDay) {
      const days = value.missingDates;
      const lag =
        value.platform === "swiggy" &&
        options.today != null &&
        days.length > 0 &&
        days.every((day) => day >= addIsoDays(options.today ?? "", -1));
      labels.push(lag ? "late" : "missing");
    } else {
      labels.push("not_available");
    }
  }
  if (value.status === "updating" || value.updatingDates.length > 0) labels.push("updating");
  if (value.health === "late") labels.push("late");
  if (
    value.status !== "not_available" &&
    (value.health === "missing" || value.missingDates.length > 0)
  ) {
    labels.push("missing");
  }
  if (options.onlyPlatform === "zomato") labels.push("zomato_only");
  if (options.onlyPlatform === "swiggy") labels.push("swiggy_only");
  if (options.partialWeek) labels.push("partial_week");
  // A late day is also still updating; one quiet tag is enough.
  const unique = [...new Set(labels)];
  return unique.includes("late") ? unique.filter((kind) => kind !== "updating") : unique;
}

export type NamedPlatform = "zomato" | "swiggy";

export interface GapDetail {
  /** Which platform has the gap, when it is known. */
  platforms: NamedPlatform[];
  /** Days that are missing, when they are known. */
  dates: string[];
}

function hasGap(value: OwnerMetricValue | null | undefined): boolean {
  return (
    value != null &&
    (value.health === "missing" ||
      value.health === "late" ||
      value.health === "mixed" ||
      value.missingDates.length > 0)
  );
}

/**
 * Who and when for a Missing or Late tag. A per-platform value knows its own
 * platform; a combined value looks at the per-platform reads of the same window.
 */
export function gapDetail(
  value: OwnerMetricValue | null | undefined,
  options: {
    split?: Partial<Record<NamedPlatform, OwnerMetricValue | null | undefined>>;
    /** Day of a one-day bucket, used when the value does not list its missing days. */
    day?: string;
  } = {},
): GapDetail {
  if (!value) return { platforms: [], dates: [] };
  const dates =
    value.missingDates.length > 0 ? value.missingDates : options.day ? [options.day] : [];
  if (value.platform === "zomato" || value.platform === "swiggy") {
    return {
      platforms: [value.platform],
      dates: value.health === "missing" || value.missingDates.length ? dates : [],
    };
  }
  const platforms = (["zomato", "swiggy"] as const).filter((name) => hasGap(options.split?.[name]));
  return { platforms, dates: value.health === "missing" || value.missingDates.length ? dates : [] };
}

export interface PickedValue {
  value: OwnerMetricValue | null;
  /** Set when an All read only has one platform's figure for this key. */
  onlyPlatform?: "zomato" | "swiggy";
  /** Ratios on an All read come per platform; the row needs its split. */
  perPlatform?: OwnerMetricValue[];
}

/**
 * The figure for one key on the chosen platform. An All read returns one
 * combined row for summable keys and per-platform rows for ratios; ratios are
 * never added together here.
 */
export function pickValue(
  values: readonly OwnerMetricValue[],
  key: string,
  platform: BlockPlatform,
): PickedValue {
  const rows = values.filter((value) => value.key === key);
  const exact = rows.find((value) => value.platform === platform);
  if (exact) return { value: exact };
  if (platform !== "all") return { value: null };
  const perPlatform = rows.filter(
    (value) => value.platform === "zomato" || value.platform === "swiggy",
  );
  if (perPlatform.length === 1) {
    const only = perPlatform[0] ?? null;
    return {
      value: only,
      onlyPlatform: only?.platform === "swiggy" ? "swiggy" : "zomato",
    };
  }
  if (perPlatform.length > 1) return { value: null, perPlatform };
  return { value: null };
}

export function seriesValues(
  series: readonly OwnerMetricsSeriesPoint[],
  key: string,
  platform: BlockPlatform,
): Array<number | null> {
  return series.map((point) => {
    const picked = pickValue(point.values, key, platform).value;
    return picked && picked.status === "ok" ? picked.value : null;
  });
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "21 Nov" for an ISO civil date. */
export function shortDay(iso: string): string {
  const [, month, day] = iso.split("-").map(Number);
  return `${day ?? ""} ${SHORT_MONTHS[(month ?? 1) - 1] ?? ""}`;
}

/** Label for a series bucket: one day, or first to last day (exclusive end). */
export function periodLabel(point: Pick<OwnerMetricsSeriesPoint, "from" | "to">): string {
  const last = new Date(`${point.to}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() - 1);
  const through = last.toISOString().slice(0, 10);
  return through === point.from
    ? shortDay(point.from)
    : `${shortDay(point.from)}–${shortDay(through)}`;
}
