import { useLingui } from "@lingui/react/macro";
import type {
  CompareCell,
  CompareData,
  CompareMenuScore,
  CompareMetricDef,
  CompareOutletRow,
  CompareOutletsExtraKey,
  OwnerDatePreset,
} from "@rakazo/contracts";
import {
  addIsoDays,
  COMPARE_APPS_EXTRA_DEFS,
  COMPARE_APPS_FIXED_DEFS,
  COMPARE_MENU_DEFS,
  COMPARE_OUTLETS_EXTRA_KEYS,
  COMPARE_PER100_DEFS,
  formatOwnerDateRange,
} from "@rakazo/contracts";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChipsRow } from "../blocks/chips-row";
import type { AppDataSpan } from "../blocks/data-callout";
import { DataCallout } from "../blocks/data-callout";
import { useReportFilters } from "../blocks/filter-carry";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerFilters } from "../blocks/owner-filters";
import { OwnerPageHeader } from "../blocks/page-header";
import { InfoTooltip } from "../overview/info-tooltip";
import { OVERVIEW_PRESET_LABELS } from "../overview/overview-model";
import type { OverviewPlatformFilter } from "../overview/overview-scope";
import { appsFromPlatforms } from "../overview/overview-scope";
import type {
  OverviewLiveQuery,
  OverviewLiveState,
  OverviewSidebarLinks,
} from "../overview/overview-screen";
import { OverviewSidebar } from "../overview/overview-screen";
import type { CompareFixtureOptions } from "./compare-fixture";
import { compareFixture } from "./compare-fixture";
import {
  formatAbsentLabel,
  formatCompareChangePill,
  formatCompareValue,
  formatPer100ChangePill,
  formatWasLine,
} from "./compare-format";
import type { CompareView } from "./compare-metrics-prefs";
import {
  COMPARE_APPS_EXTRA_GROUPS,
  COMPARE_OUTLETS_EXTRA_GROUPS,
  loadCompareExtras,
  resetCompareExtras,
  saveCompareExtras,
} from "./compare-metrics-prefs";

export type CompareLiveQuery = OverviewLiveQuery;
export type CompareInitial = Partial<CompareLiveQuery> & { view?: CompareView };

const APP_NAME = { zomato: "Zomato", swiggy: "Swiggy" } as const;
const FIXTURE_RESTAURANT_ID = "fixture";

const APPS_DEF_BY_KEY = new Map<string, CompareMetricDef>(
  [...COMPARE_APPS_FIXED_DEFS, ...COMPARE_APPS_EXTRA_DEFS].map((def) => [def.key, def]),
);

const OUTLETS_LABEL: Record<string, string> = {
  discount_per_order: "Discount per order",
  new_customer_orders: "New-customer orders",
  complaints: "Complaints",
  repeat_customer_orders: "Repeat customer orders",
  lapsed_dormant_orders: "Lapsed / dormant customer orders",
  impressions: "Impressions",
  menu_opens: "Menu opens",
  cart_builds: "Cart builds",
  rated_orders: "Rated orders",
  poor_rated_orders: "Poor-rated orders",
  late_10_min: "Late by 10+ min",
  ads_orders: "Orders from Ads",
  ads_sales: "Sales from Ads",
  lunch_orders: "Lunch orders",
  dinner_orders: "Dinner orders",
  cancelled_by_you: "Cancelled by you",
};

const ONE_APP_SIDE: Partial<Record<string, "Zomato only" | "Swiggy only">> = {
  rating: "Zomato only",
  lunch_orders: "Zomato only",
  dinner_orders: "Zomato only",
  cancelled_by_you: "Swiggy only",
};

type OutletSortKey = "sales" | "orders" | "aov" | "prep_time" | "rating" | CompareOutletsExtraKey;

/**
 * Fixed Outlets table columns.
 * Prep + Rating + 3 extras + Apps (≤534px) fits the ~534px scroll viewport beside the
 * sticky outlet at 768, so one settled end scroll shows Prep through full Apps.
 * Full table with 3 extras fits a 918px card at 1280 with no sideways scroll.
 * Sales fits ₹ + 7-digit + restated dot on CI fonts; Prep/extra keep "Zomato · Swiggy"
 * on one line; Rating fits "avg of daily" under the value.
 * 8px metric padding keeps ≥8px between neighbouring headers. More than 3 extras use a
 * wider extra column so total-row dual values (incl. "per app total") stay in-cell with
 * ~12px between neighbouring values — sized for e.g. "₹1,47,400 · ₹1,25,000" and
 * "1,94,600 · 1,41,300" (card may scroll; do not clip with overflow:hidden).
 */
const OUTLETS_COLS = {
  outlet: 104,
  sales: 118,
  orders: 52,
  aov: 72,
  prep: 98,
  rating: 74,
  /** With 8px pad: fits "Zomato · Swiggy" and 3-extra dual values; Prep→Apps stays ≤534. */
  extra: 98,
  /**
   * Many extras: padL 8 + 7-digit dual ₹ ("₹1,47,400 · ₹1,25,000") + spare so
   * right-aligned neighbours keep ~12px. Sized for CI fonts (wider than local Figtree).
   */
  extraWide: 200,
  /** Short Zomato/Swiggy pills when extras are on; wider when "Swiggy to …" may show. */
  apps: 68,
  appsWide: 110,
} as const;

function outletsAppsColWidth(extraCount: number): number {
  return extraCount > 0 ? OUTLETS_COLS.apps : OUTLETS_COLS.appsWide;
}

function outletsExtraColWidth(extraCount: number): number {
  return extraCount > 3 ? OUTLETS_COLS.extraWide : OUTLETS_COLS.extra;
}

function outletsTableMinWidth(extraCount: number): number {
  return (
    OUTLETS_COLS.outlet +
    OUTLETS_COLS.sales +
    OUTLETS_COLS.orders +
    OUTLETS_COLS.aov +
    OUTLETS_COLS.prep +
    OUTLETS_COLS.rating +
    outletsAppsColWidth(extraCount) +
    extraCount * outletsExtraColWidth(extraCount)
  );
}

/** Scroll offsets where a non-sticky column’s left edge lines up with the sticky outlet. */
function outletsScrollSnapPoints(extraCount: number): number[] {
  const extraW = outletsExtraColWidth(extraCount);
  const widths = [
    OUTLETS_COLS.sales,
    OUTLETS_COLS.orders,
    OUTLETS_COLS.aov,
    OUTLETS_COLS.prep,
    OUTLETS_COLS.rating,
    ...Array.from({ length: extraCount }, () => extraW),
    outletsAppsColWidth(extraCount),
  ];
  const snaps = [0];
  let acc = 0;
  for (const width of widths) {
    acc += width;
    snaps.push(acc);
  }
  return snaps;
}

/**
 * Pad so max scroll lands on a column-edge snap. Then the end position shows Apps in full
 * without leaving a value half-hidden under the sticky outlet column.
 */
function outletsScrollEndPad(naturalMax: number, snaps: number[]): number {
  if (naturalMax <= 1) return 0;
  const ceilSnap = snaps.find((point) => point >= naturalMax - 0.5) ?? snaps[snaps.length - 1]!;
  return Math.max(0, Math.ceil(ceilSnap - naturalMax));
}

function nearestScrollSnap(scrollLeft: number, max: number, snaps: number[]): number {
  const candidates = [...snaps.filter((point) => point <= max + 0.5), max];
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const point of candidates) {
    const dist = Math.abs(point - scrollLeft);
    if (dist < bestDist || (dist === bestDist && point > best)) {
      bestDist = dist;
      best = point;
    }
  }
  return best;
}

function readViewParam(): CompareView | null {
  if (typeof window === "undefined") return null;
  const value = new URLSearchParams(window.location.search).get("view");
  return value === "apps" || value === "outlets" ? value : null;
}

function writeViewParam(view: CompareView) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("view", view);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

function dayLabel(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}

function rangeLabelAlways(from: string, to: string): string {
  return formatOwnerDateRange(from, to, "always");
}

/** City under the outlet name; fall back to area only when city is empty. */
function outletPlace(row: Pick<CompareOutletRow, "city" | "area">): string | null {
  const city = row.city?.trim();
  if (city) return city;
  const area = row.area?.trim();
  return area || null;
}

/**
 * Earlier-period chip text from the loaded Compare response only.
 * Live payloads: compare on with dates → compareLabel; compare on with no earlier
 * period → compareFrom null and no compareLabel; compare off → compareFrom set and
 * no compareLabel. Never fall back to a client-invented previous range.
 */
function earlierPeriodChipLabel(data: CompareData): string | null {
  if (data.compareLabel) return data.compareLabel.replace(/^vs\s/, "");
  if (data.compareFrom == null) return "No earlier data to compare";
  return null;
}

/** Approved outlets subtitle: "<preset> · <range with year> · tap an outlet…". */
function outletsSubtitle(
  preset: OwnerDatePreset,
  rangeFrom: string,
  rangeToInclusive: string,
): string {
  const presetLabel =
    preset === "last_7"
      ? "Last 7 days"
      : preset === "custom"
        ? "Custom"
        : OVERVIEW_PRESET_LABELS[preset];
  return `${presetLabel} · ${rangeLabelAlways(rangeFrom, rangeToInclusive)} · tap an outlet to see every tab for it`;
}

/** Collapse consecutive ISO days into "9 Dec" / "9 – 11 Dec" runs for the missing-days line. */
function formatCollapsedDays(days: readonly string[]): string {
  if (days.length === 0) return "";
  const sorted = [...days].sort();
  const runs: Array<{ from: string; to: string }> = [];
  for (const day of sorted) {
    const last = runs.at(-1);
    if (last && addIsoDays(last.to, 1) === day) {
      last.to = day;
      continue;
    }
    runs.push({ from: day, to: day });
  }
  return runs
    .map((run) =>
      run.from === run.to ? dayLabel(run.from) : formatOwnerDateRange(run.from, run.to, "never"),
    )
    .join(", ");
}

function RestatedDot({ label }: { label: string }) {
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      rootRef.current?.querySelector("button")?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <span className="cmp-restated-wrap" ref={rootRef}>
      <button
        type="button"
        className="cmp-restated"
        aria-label={label}
        aria-describedby={open ? tipId : undefined}
        aria-expanded={open}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((value) => !value);
        }}
      />
      {open ? (
        <span id={tipId} role="tooltip" className="cmp-restated-tip">
          {label}
        </span>
      ) : null}
    </span>
  );
}

function CellFace({
  cell,
  unit,
  higherIsBetter,
  app,
  per100,
  narrow,
  showChange = true,
  unitUnder,
}: {
  cell: CompareCell;
  unit: CompareMetricDef["unit"] | "per100";
  higherIsBetter: boolean | null;
  app: "zomato" | "swiggy";
  per100?: boolean;
  narrow?: boolean;
  /** Apps view keeps change % and "was"; Outlets mocks show the value only. */
  showChange?: boolean;
  /** Outlets table units under the value (e.g. "minutes", "avg of daily"). */
  unitUnder?: string;
}) {
  if (cell.absent === "not_in_yet" && !per100) {
    return <span className="cmp-absent">{formatAbsentLabel(cell.absent, app)}</span>;
  }
  if (cell.absent === "not_given") {
    return <span className="cmp-absent">{formatAbsentLabel(cell.absent, app)}</span>;
  }
  if (cell.absent === "awaiting_payout") {
    return <span className="cmp-absent">Not in yet · arrives after {APP_NAME[app]} pays</span>;
  }
  if (cell.absent === "no_orders" || (cell.value == null && cell.absent)) {
    return (
      <span className="cmp-dash" title="no orders in this period">
        —
      </span>
    );
  }
  if (cell.value == null) {
    return <span className="cmp-dash">—</span>;
  }
  const pill = showChange
    ? per100
      ? formatPer100ChangePill(cell, higherIsBetter)
      : formatCompareChangePill(cell, higherIsBetter)
    : null;
  const was = showChange ? formatWasLine(cell.previous, unit === "per100" ? "per100" : unit) : null;
  const restatedLabel = cell.restatedHint ?? "Updated: Sales was restated";
  return (
    <div className={`cmp-cell${narrow ? " cmp-cell-stack" : ""}`}>
      <div className="cmp-v">
        <b>
          {formatCompareValue(cell.value, unit === "per100" ? "per100" : unit)}
          {cell.restated ? <RestatedDot label={restatedLabel} /> : null}
        </b>
        {pill ? <span className={`cmp-chg ${pill.tone}`}>{pill.text}</span> : null}
      </div>
      {was ? <div className="cmp-was">{was}</div> : null}
      {unitUnder ? <div className="cmp-unit">{unitUnder}</div> : null}
    </div>
  );
}

function OutletAppChips({ chips }: { chips: CompareOutletRow["appChips"] }) {
  const stack = chips.some((chip) => Boolean(chip.until));
  return (
    <span className={`cmp-apps${stack ? " stack" : ""}`}>
      {chips.map((chip) => (
        <span
          key={chip.app}
          className={"cmp-mini " + (chip.app === "zomato" ? "z" : "s") + (chip.muted ? " off" : "")}
        >
          {APP_NAME[chip.app]}
          {chip.until ? ` to ${dayLabel(chip.until)}` : ""}
        </span>
      ))}
    </span>
  );
}

function PlatformPill({ app }: { app: "zomato" | "swiggy" }) {
  return (
    <span className={`cmp-app ${app === "zomato" ? "z" : "s"}`}>
      <i>{app === "zomato" ? "Z" : "S"}</i>
      {APP_NAME[app]}
    </span>
  );
}

function AddMetricPanel({
  view,
  selected,
  onToggle,
  onReset,
  onDone,
}: {
  view: CompareView;
  selected: readonly string[];
  onToggle: (key: string) => void;
  onReset: () => void;
  onDone: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollLock = useRef<{ x: number; y: number } | null>(null);
  const groups = view === "apps" ? COMPARE_APPS_EXTRA_GROUPS : COMPARE_OUTLETS_EXTRA_GROUPS;
  const lead =
    view === "apps"
      ? "Sales, orders, avg order value, discount per order, new-customer orders, prep time and complaints are always shown."
      : "Sales, orders, avg order value, prep time, rating and apps are always shown.";
  const selectedSet = new Set(selected);

  useLayoutEffect(() => {
    scrollLock.current = { x: window.scrollX, y: window.scrollY };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeWithoutJump();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const closeWithoutJump = () => {
    const locked = scrollLock.current ?? { x: window.scrollX, y: window.scrollY };
    onDone();
    const restore = () => window.scrollTo(locked.x, locked.y);
    restore();
    requestAnimationFrame(restore);
    setTimeout(restore, 0);
  };

  return (
    <div className="cmp-dd" data-testid="cmp-add-panel" ref={panelRef}>
      <h3>Add metrics to compare</h3>
      <p className="cmp-lead">{lead}</p>
      <div className="cmp-dd-cols">
        {groups.map((group) => (
          <div key={group.title} className="cmp-dd-col">
            <div className="cmp-grp">{group.title}</div>
            {group.keys.map((key) => {
              const def = APPS_DEF_BY_KEY.get(key);
              const label =
                view === "apps" ? (def?.label ?? key) : (OUTLETS_LABEL[key] ?? def?.label ?? key);
              const side = ONE_APP_SIDE[key];
              const on = selectedSet.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  className={`cmp-opt${on ? " on" : ""}`}
                  data-metric={key}
                  aria-pressed={on}
                  onClick={() => onToggle(key)}
                >
                  <span className="cmp-bx" aria-hidden>
                    {on ? "✓" : ""}
                  </span>
                  <span className="cmp-nm">{label}</span>
                  {side ? <small>{side}</small> : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="cmp-dd-foot">
        <button type="button" className="cmp-reset" onClick={onReset}>
          Reset to default
        </button>
        <button type="button" className="cmp-done" onClick={closeWithoutJump}>
          Done
        </button>
      </div>
    </div>
  );
}

function appsSubtitle(
  data: CompareData,
  block: CompareData["appsBlock"],
  platformFilter: OverviewPlatformFilter = "all",
): string {
  const scope = data.outletLabel;
  const range = rangeLabelAlways(block.rangeFrom, block.rangeToInclusive);
  // One-app filter: never say "same days for both apps".
  if (platformFilter !== "all") {
    return `${range} · ${APP_NAME[platformFilter]} only · ${scope}`;
  }
  if (block.kind === "one_app" && block.notInYet) {
    const missing = APP_NAME[block.notInYet.app];
    const present = missing === "Swiggy" ? "Zomato" : "Swiggy";
    return `${range} · ${present} only · ${missing} not in yet · ${scope}`;
  }
  if (block.kind === "partial" && block.missingDays.length > 0) {
    const total =
      block.sharedDays.length + block.missingDays.length ||
      Math.round((Date.parse(block.rangeToInclusive) - Date.parse(block.rangeFrom)) / 86_400_000) +
        1;
    const missing = formatCollapsedDays(block.missingDays);
    return `Same days for both apps · ${block.sharedDays.length} of ${total} days (${missing} missing) · ${scope}`;
  }
  if (block.kind === "empty") {
    return `${range} · ${scope}`;
  }
  return `Same days for both apps · ${range} · ${scope}`;
}

/**
 * Compare callout extras (handoff §6). Written as single short facts so noteBullets does not
 * split one sentence across bullets. DataCallout still adds the merged daily-reports line.
 */
function compareNotes(data: CompareData, view: CompareView, addedMetricCount = 0): string[] {
  const block = data.appsBlock;
  const rangeText = formatOwnerDateRange(block.rangeFrom, block.rangeToInclusive, "never");
  if (view === "apps") {
    const notes: string[] = [];
    if (block.kind === "one_app" && block.notInYet) {
      notes.push(
        `${APP_NAME[block.notInYet.app]} has no days in ${rangeText} so its column says Not in yet and is never counted as ₹0`,
      );
    }
    notes.push(
      "Zomato and Swiggy count sales a little differently so compare the direction more than the exact ₹",
    );
    notes.push(
      "Averages and prep time come from each app's own orders and are never added across apps",
    );
    if (data.payoutWeekLabel) {
      notes.push(`Per ₹100 uses the latest week both apps have paid: ${data.payoutWeekLabel}`);
    }
    if (block.partialCompare && block.matchedDayCount != null) {
      notes.push(`Changes compare ${block.matchedDayCount} days only`);
    } else if (data.compareFrom && data.compareToInclusive) {
      const compareText = formatOwnerDateRange(data.compareFrom, data.compareToInclusive, "never");
      if (block.kind === "one_app" && block.notInYet) {
        notes.push(
          `Changes compare with ${compareText} and ${APP_NAME[block.notInYet.app]} has no change because it has no days now`,
        );
      } else {
        notes.push(`Changes compare with ${compareText}`);
      }
    }
    // Daily-reports line comes from DataCallout → keep extras at most 5 so total is 4–6.
    return notes.slice(0, 5);
  }
  const notes: string[] = [];
  if (block.kind === "one_app" && block.notInYet) {
    notes.push(
      `${APP_NAME[block.notInYet.app]} has no days in ${rangeText} so outlet numbers are ${block.notInYet.app === "swiggy" ? "Zomato" : "Swiggy"} only for now`,
    );
  }
  notes.push("Sales and orders are added across outlets");
  if (addedMetricCount > 0) {
    notes.push(
      "Added columns add each app across outlets on its own — Zomato and Swiggy are never added together",
    );
  }
  notes.push("Prep time and rating are shown per outlet");
  notes.push("Rating is the average of Zomato's daily rating");
  return notes.slice(0, 5);
}

function MenuHealthCard({ data }: { data: CompareData }) {
  const menu = data.menu;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [menuOverflows, setMenuOverflows] = useState(false);

  useEffect(() => {
    const wrap = scrollRef.current;
    if (!wrap) {
      setMenuOverflows(false);
      return;
    }
    const measure = () => {
      setMenuOverflows(wrap.scrollWidth > wrap.clientWidth + 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [menu]);

  if (!menu) return null;
  if (menu.kind === "connect") {
    return (
      <section className="card cmp-card" data-card="menu" data-testid="cmp-menu">
        <div className="cmp-ch">
          <div>
            <h2>
              Menu health <span className="cmp-badge">Swiggy only</span>
            </h2>
          </div>
        </div>
        <p className="cmp-empty-line">Swiggy hasn&apos;t sent menu scores yet. Connect Swiggy.</p>
      </section>
    );
  }
  if (menu.kind === "empty") {
    return (
      <section className="card cmp-card" data-card="menu" data-testid="cmp-menu">
        <div className="cmp-ch">
          <div>
            <h2>
              Menu health <span className="cmp-badge">Swiggy only</span>
            </h2>
          </div>
        </div>
        <p className="cmp-empty-line">Swiggy hasn&apos;t sent menu scores yet</p>
      </section>
    );
  }
  const multi = menu.outlets.length > 1;
  const first = menu.outlets[0];
  const sameMenuDay = !multi || menu.outlets.every((outlet) => outlet.day === first?.day);
  const subtitle = first
    ? sameMenuDay
      ? `Swiggy's latest scores · ${dayLabel(first.day)} · out of 100 · ${
          multi ? `${menu.outlets.length} outlets` : (data.outletLabel ?? first.outletName)
        }`
      : `Swiggy's latest scores · out of 100 · ${menu.outlets.length} outlets`
    : null;

  const scoreFace = (score: CompareMenuScore) => {
    const def = COMPARE_MENU_DEFS.find((item) => item.key === score.key);
    const isPct = def?.unit === "pct";
    if (score.notGiven || score.value == null) {
      const last =
        score.was != null && score.wasDay
          ? `${isPct ? `${Math.round(score.was)}%` : Math.round(score.was)} on ${dayLabel(score.wasDay)}`
          : null;
      return (
        <>
          <b className="nv">Not given</b>
          {last ? <small>{last}</small> : null}
        </>
      );
    }
    const text = isPct ? `${Math.round(score.value)}%` : String(Math.round(score.value));
    const was = score.same
      ? isPct
        ? "of items, same"
        : "same"
      : score.was != null
        ? `was ${isPct ? `${Math.round(score.was)}%` : Math.round(score.was)}`
        : null;
    return (
      <>
        <b>{text}</b>
        {was ? <small>{was}</small> : null}
      </>
    );
  };

  const barWidth = (score: CompareMenuScore) => {
    if (score.notGiven || score.value == null) return 0;
    return Math.max(0, Math.min(100, score.value));
  };

  if (multi) {
    return (
      <section className="card cmp-card" data-card="menu" data-testid="cmp-menu">
        <div className="cmp-ch">
          <div>
            <h2>
              Menu health <span className="cmp-badge">Swiggy only</span>{" "}
              <InfoTooltip label="Menu health">Swiggy menu health scores out of 100.</InfoTooltip>
            </h2>
            {subtitle ? <div className="cmp-sub">{subtitle}</div> : null}
          </div>
        </div>
        <div
          ref={scrollRef}
          className={`cmp-menu-scroll${menuOverflows ? " cmp-scroll-hint" : ""}`}
          data-overflow={menuOverflows ? "true" : "false"}
        >
          {menuOverflows ? (
            <p className="cmp-scroll-note">Swipe sideways for more outlets</p>
          ) : null}
          <table className="cmp-menu-table">
            <thead>
              <tr>
                <th>Score</th>
                {menu.outlets.map((outlet) => (
                  <th key={outlet.outletId}>
                    <div className="cmp-menu-outlet">
                      <span className="cmp-menu-outlet-name">{outlet.outletName}</span>
                      {!sameMenuDay ? (
                        <span className="cmp-menu-outlet-day">{dayLabel(outlet.day)}</span>
                      ) : null}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPARE_MENU_DEFS.map((def) => (
                <tr key={def.key}>
                  <td className="cmp-lab">{def.label}</td>
                  {menu.outlets.map((outlet) => {
                    const score = outlet.scores.find((item) => item.key === def.key);
                    return (
                      <td key={outlet.outletId}>
                        {score ? <div className="cmp-bv">{scoreFace(score)}</div> : "—"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {menu.footnote ? <div className="cmp-foot">{menu.footnote}</div> : null}
      </section>
    );
  }

  const scores = first?.scores ?? [];
  return (
    <section className="card cmp-card" data-card="menu" data-testid="cmp-menu">
      <div className="cmp-ch">
        <div>
          <h2>
            Menu health <span className="cmp-badge">Swiggy only</span>{" "}
            <InfoTooltip label="Menu health">Swiggy menu health scores out of 100.</InfoTooltip>
          </h2>
          {subtitle ? <div className="cmp-sub">{subtitle}</div> : null}
        </div>
      </div>
      <div className="cmp-bars">
        {COMPARE_MENU_DEFS.map((def) => {
          const score = scores.find((item) => item.key === def.key);
          if (!score) return null;
          const width = barWidth(score);
          return (
            <div key={def.key} className="cmp-bar-row">
              <div className="cmp-bl">{def.label}</div>
              <div className="cmp-track">
                {width > 0 ? <div className="cmp-fill" style={{ width: `${width}%` }} /> : null}
              </div>
              <div className={`cmp-bv${score.notGiven ? " nv" : ""}`}>{scoreFace(score)}</div>
            </div>
          );
        })}
      </div>
      {menu.footnote ? <div className="cmp-foot">{menu.footnote}</div> : null}
    </section>
  );
}

function AppsCard({
  data,
  extras,
  addOpen,
  onAddOpen,
  onExtras,
  restaurantId,
  narrow,
  onBothApps,
  platformFilter,
  onShowBothApps,
}: {
  data: CompareData;
  extras: readonly string[];
  addOpen: boolean;
  onAddOpen: (open: boolean) => void;
  onExtras: (keys: string[]) => void;
  restaurantId: string;
  narrow: boolean;
  onBothApps: (from: string, to: string) => void;
  platformFilter: OverviewPlatformFilter;
  onShowBothApps: () => void;
}) {
  const block = data.appsBlock;
  const connectedApps = data.platforms.map((item) => item.platform);
  const bothConnected = connectedApps.length >= 2;
  const columnApps =
    platformFilter === "all"
      ? block.apps.length >= 2
        ? block.apps
        : bothConnected
          ? (["zomato", "swiggy"] as const).filter((app) => connectedApps.includes(app))
          : block.apps
      : ([platformFilter] as Array<"zomato" | "swiggy">);
  const showApps = columnApps.filter((app) =>
    platformFilter === "all" ? true : app === platformFilter,
  );
  const fixedKeys = COMPARE_APPS_FIXED_DEFS.map((def) => def.key);
  const shownKeys = [...fixedKeys, ...extras.filter((key) => !fixedKeys.includes(key as never))];
  const rows = shownKeys
    .map((key) => block.dayRows.find((row) => row.key === key))
    .filter(Boolean) as typeof block.dayRows;
  const notInYetApp = block.notInYet?.app;
  const rowspan = notInYetApp && showApps.includes(notInYetApp) ? rows.length : 0;
  const per100Z = block.per100.zomato;
  const per100S = block.per100.swiggy;
  const addBtnRef = useRef<HTMLButtonElement>(null);

  const closeAdd = () => {
    onAddOpen(false);
    requestAnimationFrame(() => {
      addBtnRef.current?.focus({ preventScroll: true });
    });
  };

  return (
    <section className="card cmp-card" data-card="apps" data-testid="cmp-apps">
      <div className="cmp-ch">
        <div>
          <h2>
            Zomato vs Swiggy{" "}
            <InfoTooltip label="Zomato vs Swiggy">
              Same days for both apps where both report.
            </InfoTooltip>
          </h2>
          <div className="cmp-sub">{appsSubtitle(data, block, platformFilter)}</div>
        </div>
        {bothConnected ? (
          <div className="cmp-addw">
            <button
              ref={addBtnRef}
              type="button"
              className={`cmp-addbtn${addOpen ? " on" : ""}`}
              data-testid="cmp-add-metric"
              aria-expanded={addOpen}
              onClick={() => (addOpen ? closeAdd() : onAddOpen(true))}
            >
              + Add metric{extras.length > 0 ? ` · ${extras.length}` : ""} {addOpen ? "▴" : "▾"}
            </button>
          </div>
        ) : null}
      </div>

      {platformFilter !== "all" ? (
        <div className="cmp-warn cmp-warn-soft">
          Showing {APP_NAME[platformFilter]} only ·{" "}
          <button type="button" className="cmp-link" onClick={onShowBothApps}>
            Show both apps ›
          </button>
        </div>
      ) : null}

      {addOpen ? (
        <AddMetricPanel
          view="apps"
          selected={extras}
          onToggle={(key) => {
            const next = extras.includes(key)
              ? extras.filter((item) => item !== key)
              : [...extras, key];
            onExtras(next);
          }}
          onReset={() => {
            resetCompareExtras(restaurantId, "apps");
            onExtras([]);
          }}
          onDone={closeAdd}
        />
      ) : null}

      {block.kind === "one_app" && block.notInYet && platformFilter === "all" ? (
        <div className="cmp-warn" data-testid="cmp-not-in-warn">
          {APP_NAME[block.notInYet.app]} hasn&apos;t sent any days in{" "}
          {formatOwnerDateRange(block.rangeFrom, block.rangeToInclusive, "never")} yet.{" "}
          {block.notInYet.bothAppsFrom && block.notInYet.bothAppsToInclusive ? (
            <button
              type="button"
              className="cmp-link"
              onClick={() =>
                onBothApps(block.notInYet!.bothAppsFrom!, block.notInYet!.bothAppsToInclusive!)
              }
            >
              Compare both apps on{" "}
              {formatOwnerDateRange(
                block.notInYet.bothAppsFrom,
                block.notInYet.bothAppsToInclusive,
                "never",
              )}{" "}
              ›
            </button>
          ) : null}
        </div>
      ) : null}

      {block.kind === "partial" && block.missingDays.length > 0 ? (
        <div className="cmp-warn">
          {APP_NAME[block.missingApp ?? "swiggy"]} didn&apos;t send{" "}
          {formatCollapsedDays(block.missingDays)}, so both apps leave{" "}
          {block.missingDays.length === 1 ? "that day" : "those days"} out
        </div>
      ) : null}

      {block.kind === "empty" ? (
        <p className="cmp-empty-line">
          No orders between {dayLabel(block.rangeFrom)} and {dayLabel(block.rangeToInclusive)}.
        </p>
      ) : !bothConnected ? (
        <p className="cmp-empty-line">Connect Swiggy to compare apps</p>
      ) : (
        <div className="cmp-table-wrap">
          <table className="cmp-table" data-testid="cmp-apps-table">
            <colgroup>
              <col style={{ width: showApps.length > 2 ? "31%" : "40%" }} />
              {showApps.map((app) => (
                <col key={app} style={{ width: showApps.length > 2 ? "23%" : "30%" }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th>Item</th>
                {showApps.map((app) => (
                  <th key={app}>
                    <PlatformPill app={app} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const def = APPS_DEF_BY_KEY.get(row.key);
                return (
                  <tr key={row.key} data-row={row.key}>
                    <td className="cmp-lab">
                      {def?.label ?? row.key}
                      {def ? (
                        <span className="cmp-i-inline">
                          <InfoTooltip label={def.label}>{def.info}</InfoTooltip>
                        </span>
                      ) : null}
                      {!narrow && def?.hint ? <small>{def.hint}</small> : null}
                    </td>
                    {showApps.map((app) => {
                      if (notInYetApp === app && rowspan > 0 && index === 0 && block.notInYet) {
                        return (
                          <td key={app} className="cmp-miss" rowSpan={rowspan} data-miss={app}>
                            <div className="cmp-mb">
                              <b>Not in yet</b>
                              <span>
                                No {APP_NAME[app]} days in{" "}
                                {formatOwnerDateRange(
                                  block.rangeFrom,
                                  block.rangeToInclusive,
                                  "never",
                                )}
                                . Its reports stop at{" "}
                                {block.notInYet.lastDay ? dayLabel(block.notInYet.lastDay) : "—"}.
                              </span>
                            </div>
                          </td>
                        );
                      }
                      if (notInYetApp === app && rowspan > 0 && index > 0) return null;
                      const cell = app === "zomato" ? row.zomato : row.swiggy;
                      return (
                        <td key={app}>
                          <CellFace
                            cell={cell}
                            unit={row.unit}
                            higherIsBetter={row.higherIsBetter}
                            app={app}
                            narrow={narrow}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              <tr className="cmp-sec">
                <td colSpan={1 + showApps.length}>
                  PER ₹100 OF SALES · LATEST WEEK BOTH APPS PAID{" "}
                  <span className="cmp-badge pw">payout weeks</span>
                </td>
              </tr>
              <tr className="cmp-wk">
                <td className="cmp-lab">Week</td>
                {showApps.map((app) => {
                  const week = app === "zomato" ? per100Z : per100S;
                  if (!week || week.absent) {
                    return (
                      <td key={app}>
                        <span className="cmp-absent">
                          Not in yet · arrives after {APP_NAME[app]} pays
                        </span>
                      </td>
                    );
                  }
                  return (
                    <td key={app}>
                      <b>{formatOwnerDateRange(week.from, week.toInclusive, "never")}</b>
                      {week.paidOn ? (
                        <div className="cmp-was">paid {dayLabel(week.paidOn)}</div>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
              {COMPARE_PER100_DEFS.map((def) => (
                <tr key={def.key} className={def.bold ? "cmp-paid" : undefined} data-row={def.key}>
                  <td className="cmp-lab">
                    {def.label}
                    {!narrow && def.hint ? <small>{def.hint}</small> : null}
                  </td>
                  {showApps.map((app) => {
                    const week = app === "zomato" ? per100Z : per100S;
                    const cell = week?.cells[def.key];
                    if (!week || week.absent || !cell) {
                      return (
                        <td key={app}>
                          <span className="cmp-absent">Not in yet</span>
                        </td>
                      );
                    }
                    return (
                      <td key={app}>
                        <CellFace
                          cell={cell}
                          unit="per100"
                          higherIsBetter={def.higherIsBetter}
                          app={app}
                          per100
                          narrow={narrow}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {block.kind !== "empty" && bothConnected ? (
        <div className="cmp-foot">
          {data.compareFrom && data.compareToInclusive
            ? `"was" = ${formatOwnerDateRange(data.compareFrom, data.compareToInclusive, "never")} for the day rows, and the week before for the per ₹100 rows. `
            : null}
          Apps pay a week at a time, so these weeks are older than the days above.
          {block.partialCompare && block.matchedDayCount != null
            ? ` Changes compare ${block.matchedDayCount} days only.`
            : null}
        </div>
      ) : null}
    </section>
  );
}

function outletSortValue(row: CompareOutletRow, key: OutletSortKey): number {
  if (key === "sales") return row.sales.value ?? -1;
  if (key === "orders") return row.orders.value ?? -1;
  if (key === "aov") return row.aov.value ?? -1;
  if (key === "prep_time") return row.prepTime.zomato.value ?? -1;
  if (key === "rating") return row.rating.value ?? -1;
  const extra = row.extras[key];
  return extra?.zomato.value ?? extra?.swiggy.value ?? -1;
}

function OutletsCard({
  data,
  extras,
  addOpen,
  onAddOpen,
  onExtras,
  restaurantId,
  narrow,
  preset,
  onPickOutlet,
}: {
  data: CompareData;
  extras: readonly string[];
  addOpen: boolean;
  onAddOpen: (open: boolean) => void;
  onExtras: (keys: string[]) => void;
  restaurantId: string;
  narrow: boolean;
  preset: OwnerDatePreset;
  onPickOutlet: (id: string) => void;
}) {
  const block = data.outletsBlock;
  const multi = block.rows.length >= 2;
  const [sortKey, setSortKey] = useState<OutletSortKey>("sales");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [showAll, setShowAll] = useState(false);
  const [page, setPage] = useState(0);
  const [tableOverflows, setTableOverflows] = useState(false);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);

  const outletIdsKey = useMemo(() => block.rows.map((row) => row.id).join("\0"), [block.rows]);

  // Selection change (not sort) returns to page 1 so a later page cannot go blank.
  useEffect(() => {
    setPage(0);
  }, [outletIdsKey]);

  const sorted = useMemo(() => {
    const rows = [...block.rows];
    rows.sort((a, b) => {
      const av = outletSortValue(a, sortKey);
      const bv = outletSortValue(b, sortKey);
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return rows;
  }, [block.rows, sortKey, sortDir]);

  // Empty lists must not divide by zero; pageSize stays ≥1 for clamp math.
  const pageSize = sorted.length >= 10 ? 25 : Math.max(sorted.length, 1);
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize) || 1);
  const safePage = Math.min(page, pageCount - 1);
  const phoneLimit = 5;
  let visible = sorted;
  if (narrow) {
    visible = showAll || sorted.length <= phoneLimit ? sorted : sorted.slice(0, phoneLimit);
  } else if (sorted.length >= 10) {
    if (!showAll) visible = sorted.slice(0, 10);
    else {
      const start = safePage * pageSize;
      visible = sorted.slice(start, start + pageSize);
    }
  }

  const toggleSort = (key: OutletSortKey) => {
    if (!multi) return;
    if (sortKey === key) setSortDir((dir) => (dir === "desc" ? "asc" : "desc"));
    else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const sortMark = (key: OutletSortKey) =>
    multi && sortKey === key ? (sortDir === "desc" ? " ▼" : " ▲") : multi ? "" : "";

  const extraCols = extras.filter((key) =>
    (COMPARE_OUTLETS_EXTRA_KEYS as readonly string[]).includes(key),
  ) as CompareOutletsExtraKey[];

  const maxSales = Math.max(...sorted.map((row) => row.sales.value ?? 0), 1);
  const barRows = sorted.slice(0, 10);

  useLayoutEffect(() => {
    const wrap = tableWrapRef.current;
    if (!wrap) {
      setTableOverflows(false);
      return;
    }
    const table = wrap.querySelector("table");
    const snaps = outletsScrollSnapPoints(extraCols.length);
    const measure = () => {
      if (table instanceof HTMLElement) {
        table.style.paddingRight = "0px";
        const naturalMax = Math.max(0, wrap.scrollWidth - wrap.clientWidth);
        const pad = outletsScrollEndPad(naturalMax, snaps);
        table.style.paddingRight = pad > 0 ? `${pad}px` : "0px";
      }
      setTableOverflows(wrap.scrollWidth > wrap.clientWidth + 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => {
      observer.disconnect();
      if (table instanceof HTMLElement) table.style.paddingRight = "";
    };
  }, [extraCols.length, visible.length, narrow]);

  // Snap to column edges (and the padded end) so values are never half-hidden under
  // the sticky outlet column, while still allowing a full scroll to Apps.
  useEffect(() => {
    const wrap = tableWrapRef.current;
    if (!wrap || narrow) return;
    const snaps = outletsScrollSnapPoints(extraCols.length);
    const snapToColumn = () => {
      const max = wrap.scrollWidth - wrap.clientWidth;
      if (max <= 1) return;
      const best = nearestScrollSnap(wrap.scrollLeft, max, snaps);
      if (Math.abs(wrap.scrollLeft - best) > 1) {
        wrap.scrollLeft = best;
      }
    };
    let settleTimer = 0;
    const onScroll = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(snapToColumn, 80);
    };
    wrap.addEventListener("scroll", onScroll, { passive: true });
    wrap.addEventListener("scrollend", snapToColumn);
    return () => {
      window.clearTimeout(settleTimer);
      wrap.removeEventListener("scroll", onScroll);
      wrap.removeEventListener("scrollend", snapToColumn);
    };
  }, [extraCols.length, narrow, tableOverflows]);

  const closeAdd = () => {
    onAddOpen(false);
    requestAnimationFrame(() => {
      addBtnRef.current?.focus({ preventScroll: true });
    });
  };

  const prepFace = (row: CompareOutletRow) => {
    const z = row.prepTime.zomato.value;
    const s = row.prepTime.swiggy;
    const sText =
      s.absent || s.value == null
        ? "—"
        : formatCompareValue(s.value, "minutes").replace(" min", "");
    const zText = z == null ? "—" : z.toFixed(1);
    return `${zText} · ${sText}`;
  };

  return (
    <section className="card cmp-card" data-card="outlets" data-testid="cmp-outlets">
      <div className="cmp-ch">
        <div>
          <h2>
            Your outlets side by side{" "}
            <InfoTooltip label="Your outlets side by side">
              Sales and orders add both apps over like-for-like days.
            </InfoTooltip>
          </h2>
          <div className="cmp-sub">
            {outletsSubtitle(preset, block.rangeFrom, block.rangeToInclusive)}
          </div>
        </div>
        <div className="cmp-addw">
          <button
            ref={addBtnRef}
            type="button"
            className={`cmp-addbtn${addOpen ? " on" : ""}`}
            data-testid="cmp-add-metric"
            aria-expanded={addOpen}
            onClick={() => (addOpen ? closeAdd() : onAddOpen(true))}
          >
            + Add metric{extras.length > 0 ? ` · ${extras.length}` : ""} {addOpen ? "▴" : "▾"}
          </button>
        </div>
      </div>

      {addOpen ? (
        <AddMetricPanel
          view="outlets"
          selected={extras}
          onToggle={(key) => {
            const next = extras.includes(key)
              ? extras.filter((item) => item !== key)
              : [...extras, key];
            onExtras(next);
          }}
          onReset={() => {
            resetCompareExtras(restaurantId, "outlets");
            onExtras([]);
          }}
          onDone={closeAdd}
        />
      ) : null}

      {sorted.length >= 10 ? (
        <div className="cmp-sales-bars" data-testid="cmp-sales-bars">
          <h3 className="cmp-bars-title">Sales by outlet</h3>
          {barRows.map((row) => {
            const sales = row.sales.value ?? 0;
            const pct = Math.round((sales / maxSales) * 100);
            return (
              <div key={row.id} className="cmp-bar-row">
                <div className="cmp-bl" title={row.name}>
                  {row.name}
                </div>
                <div className="cmp-track">
                  <div className="cmp-fill" style={{ width: `${pct}%` }} />
                </div>
                <div className="cmp-bv">
                  <b>{formatCompareValue(sales, "paise")}</b>
                </div>
              </div>
            );
          })}
          {sorted.length > 10 ? <p className="cmp-more">+ {sorted.length - 10} more</p> : null}
        </div>
      ) : null}

      {narrow && multi ? (
        <div className="cmp-sort-phone">
          <label>
            Sort:{" "}
            <select
              value={sortKey}
              onChange={(event) => {
                setSortKey(event.target.value as OutletSortKey);
                setSortDir("desc");
              }}
            >
              <option value="sales">Sales</option>
              <option value="orders">Orders</option>
              <option value="aov">Avg order</option>
            </select>
          </label>
        </div>
      ) : null}

      {narrow ? (
        <div className="cmp-outlet-blocks">
          {visible.map((row) => {
            const place = outletPlace(row);
            return (
              <button
                key={row.id}
                type="button"
                className="cmp-oblock"
                onClick={() => onPickOutlet(row.id)}
              >
                <div className="cmp-oname">
                  <b>
                    <i
                      className="cmp-odot"
                      style={{ background: row.color || "var(--owner-accent)" }}
                    />
                    {row.name}
                  </b>
                  {place ? <small>{place}</small> : null}
                  {row.tag ? <span className="cmp-tagm">{row.tag}</span> : null}
                </div>
                <div className="cmp-oblock-grid">
                  <div>
                    <span className="cmp-oblock-lab">Sales</span>
                    <CellFace
                      cell={row.sales}
                      unit="paise"
                      higherIsBetter
                      app="zomato"
                      narrow
                      showChange={false}
                    />
                  </div>
                  <div>
                    <span className="cmp-oblock-lab">Orders</span>
                    <CellFace
                      cell={row.orders}
                      unit="count"
                      higherIsBetter
                      app="zomato"
                      narrow
                      showChange={false}
                    />
                  </div>
                  <div>
                    <span className="cmp-oblock-lab">Avg order value</span>
                    <CellFace
                      cell={row.aov}
                      unit="paise"
                      higherIsBetter
                      app="zomato"
                      narrow
                      showChange={false}
                    />
                  </div>
                  <div>
                    <span className="cmp-oblock-lab">
                      Prep time<small>Zomato · Swiggy</small>
                    </span>
                    <div className="cmp-oblock-val">
                      <b>{prepFace(row)}</b>
                      <span className="cmp-unit">minutes</span>
                    </div>
                  </div>
                  <div>
                    <span className="cmp-oblock-lab">
                      Rating<small>Zomato, avg of daily</small>
                    </span>
                    <CellFace
                      cell={row.rating}
                      unit="rating"
                      higherIsBetter
                      app="zomato"
                      narrow
                      showChange={false}
                    />
                  </div>
                  {extraCols.map((key) => {
                    const pair = row.extras[key];
                    const def = APPS_DEF_BY_KEY.get(key);
                    const unit = def?.unit ?? "count";
                    const z = pair?.zomato;
                    const s = pair?.swiggy;
                    const zText = z ? (z.absent ? "—" : formatCompareValue(z.value, unit)) : "—";
                    const sText = s ? (s.absent ? "—" : formatCompareValue(s.value, unit)) : "—";
                    return (
                      <div key={key}>
                        <span className="cmp-oblock-lab">
                          {OUTLETS_LABEL[key] ?? key}
                          <small>Zomato · Swiggy</small>
                        </span>
                        <b>
                          {zText} · {sText}
                        </b>
                      </div>
                    );
                  })}
                  <div>
                    <span className="cmp-oblock-lab">Apps</span>
                    <OutletAppChips chips={row.appChips} />
                  </div>
                </div>
              </button>
            );
          })}
          {!showAll && sorted.length > phoneLimit ? (
            <button type="button" className="cmp-show-all" onClick={() => setShowAll(true)}>
              Show all ({sorted.length})
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <div
            ref={tableWrapRef}
            className={`cmp-table-wrap cmp-outlets-scroll${tableOverflows ? " cmp-scroll-hint" : ""}`}
          >
            <table
              className="cmp-table cmp-ogrid"
              data-testid="cmp-outlets-table"
              style={{
                // Fixed widths so early columns can scroll fully under the sticky outlet
                // column. Sales fits ₹ + 7-digit + restated dot; Prep/extras keep sublabels
                // on one line.
                minWidth: outletsTableMinWidth(extraCols.length),
              }}
            >
              <colgroup>
                <col style={{ width: OUTLETS_COLS.outlet }} />
                <col style={{ width: OUTLETS_COLS.sales }} />
                <col style={{ width: OUTLETS_COLS.orders }} />
                <col style={{ width: OUTLETS_COLS.aov }} />
                <col style={{ width: OUTLETS_COLS.prep }} />
                <col style={{ width: OUTLETS_COLS.rating }} />
                {extraCols.map((key) => (
                  <col key={key} style={{ width: outletsExtraColWidth(extraCols.length) }} />
                ))}
                <col style={{ width: outletsAppsColWidth(extraCols.length) }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Outlet</th>
                  <th>
                    <button type="button" className="cmp-th" onClick={() => toggleSort("sales")}>
                      Sales{sortMark("sales")}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="cmp-th" onClick={() => toggleSort("orders")}>
                      Orders{sortMark("orders")}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="cmp-th" onClick={() => toggleSort("aov")}>
                      Avg order{sortMark("aov")}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className="cmp-th"
                      onClick={() => toggleSort("prep_time")}
                    >
                      Prep time<span className="cmp-th2">Zomato · Swiggy</span>
                      {sortMark("prep_time")}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="cmp-th" onClick={() => toggleSort("rating")}>
                      Rating<span className="cmp-th2">Zomato</span>
                      {sortMark("rating")}
                    </button>
                  </th>
                  {extraCols.map((key) => (
                    <th key={key}>
                      <button type="button" className="cmp-th" onClick={() => toggleSort(key)}>
                        {OUTLETS_LABEL[key] ?? key}
                        <span className="cmp-th2">Zomato · Swiggy</span>
                        {sortMark(key)}
                      </button>
                    </th>
                  ))}
                  <th>Apps</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const place = outletPlace(row);
                  return (
                    <tr key={row.id}>
                      <td>
                        <button
                          type="button"
                          className="cmp-oname cmp-rowhit"
                          onClick={() => onPickOutlet(row.id)}
                        >
                          <b>
                            <i
                              className="cmp-odot"
                              style={{ background: row.color || "var(--owner-accent)" }}
                            />
                            <span className="cmp-oname-text" title={row.name}>
                              {row.name}
                            </span>
                          </b>
                          {place ? <small title={place}>{place}</small> : null}
                          {row.tag ? (
                            <span className="cmp-tagm" title={row.tag}>
                              {row.tag}
                            </span>
                          ) : null}
                        </button>
                      </td>
                      <td>
                        <CellFace
                          cell={row.sales}
                          unit="paise"
                          higherIsBetter
                          app="zomato"
                          narrow={false}
                          showChange={false}
                        />
                      </td>
                      <td className="cmp-num">{formatCompareValue(row.orders.value, "count")}</td>
                      <td className="cmp-num">{formatCompareValue(row.aov.value, "paise")}</td>
                      <td className="cmp-num">
                        <div className="cmp-cell">
                          <b>{prepFace(row)}</b>
                          <div className="cmp-unit">minutes</div>
                        </div>
                      </td>
                      <td className="cmp-num">
                        <CellFace
                          cell={row.rating}
                          unit="rating"
                          higherIsBetter
                          app="zomato"
                          narrow={false}
                          showChange={false}
                          unitUnder="avg of daily"
                        />
                      </td>
                      {extraCols.map((key) => {
                        const pair = row.extras[key];
                        const def = APPS_DEF_BY_KEY.get(key);
                        const unit = def?.unit ?? "count";
                        const z = pair?.zomato;
                        const s = pair?.swiggy;
                        const zText = !z || z.absent ? "—" : formatCompareValue(z.value, unit);
                        const sText = !s || s.absent ? "—" : formatCompareValue(s.value, unit);
                        return (
                          <td key={key} className="cmp-num">
                            {zText} · {sText}
                          </td>
                        );
                      })}
                      <td>
                        <OutletAppChips chips={row.appChips} />
                      </td>
                    </tr>
                  );
                })}
                {block.total ? (
                  <tr className="cmp-tot">
                    <td>All {block.rows.length} outlets</td>
                    <td className="cmp-num">
                      {formatCompareValue(block.total.sales.value, "paise")}
                    </td>
                    <td className="cmp-num">
                      {formatCompareValue(block.total.orders.value, "count")}
                    </td>
                    <td className="cmp-num">
                      {formatCompareValue(block.total.aov.value, "paise")}
                    </td>
                    <td className="cmp-num">per outlet</td>
                    <td className="cmp-num">per outlet</td>
                    {extraCols.map((key) => {
                      const pair = block.total?.extras[key];
                      const def = APPS_DEF_BY_KEY.get(key);
                      const unit = def?.unit ?? "count";
                      const z = pair?.zomato;
                      const s = pair?.swiggy;
                      const zText =
                        !z || z.absent || z.value == null ? "—" : formatCompareValue(z.value, unit);
                      const sText =
                        !s || s.absent || s.value == null ? "—" : formatCompareValue(s.value, unit);
                      return (
                        <td key={key} className="cmp-num">
                          <div className="cmp-cell">
                            <b>
                              {zText} · {sText}
                            </b>
                            <div className="cmp-unit">per app total</div>
                          </div>
                        </td>
                      );
                    })}
                    <td />
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          {tableOverflows ? (
            <p className="cmp-scroll-note" data-testid="cmp-outlets-scroll-hint">
              Scroll sideways inside this card to see every column ›
            </p>
          ) : null}
          {!showAll && sorted.length >= 10 ? (
            <button type="button" className="cmp-show-all" onClick={() => setShowAll(true)}>
              Show all ({sorted.length})
            </button>
          ) : null}
          {showAll && sorted.length > pageSize ? (
            <div className="cmp-pager" data-testid="cmp-outlets-pager">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage(Math.max(0, safePage - 1))}
              >
                Previous
              </button>
              <span>
                Page {safePage + 1} of {pageCount}
              </span>
              <button
                type="button"
                disabled={(safePage + 1) * pageSize >= sorted.length}
                onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))}
              >
                Next
              </button>
            </div>
          ) : null}
        </>
      )}

      {block.rows.length === 1 ? (
        <div className="cmp-one" data-testid="cmp-one-outlet">
          <span>You have 1 outlet. Add another in Settings to compare outlets here.</span>
          <a className="cmp-link" href="#settings-outlets">
            Add an outlet ›
          </a>
        </div>
      ) : null}
    </section>
  );
}

function CompareSkeleton({ view }: { view: CompareView }) {
  const rows = view === "apps" ? 13 : 3;
  return (
    <section className="card cmp-card" data-testid="cmp-skeleton" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="cmp-skel" />
      ))}
    </section>
  );
}

export function CompareScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
  initial,
  restaurantId = FIXTURE_RESTAURANT_ID,
  loading,
}: {
  data: CompareData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live?: OverviewLiveState;
  initial?: CompareInitial;
  restaurantId?: string;
  loading?: boolean;
}) {
  const { t } = useLingui();
  const urlView = readViewParam();
  const [preset, setPreset] = useState<OwnerDatePreset>(initial?.preset ?? "last_7");
  const [custom, setCustom] = useState<{ from: string; toInclusive: string } | undefined>(
    initial?.custom,
  );
  const [compare, setCompare] = useState<"on" | "off">(initial?.compare ?? compareDefault);
  const [platform, setPlatform] = useState<OverviewPlatformFilter>(initial?.platform ?? "all");
  useReportFilters({ preset, custom, platform, compare });
  const [outletIds, setOutletIds] = useState<string[] | null>(initial?.outletIds ?? null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [outletPickerOpen, setOutletPickerOpen] = useState(false);
  const [view, setView] = useState<CompareView>(() => initial?.view ?? urlView ?? data.defaultView);
  const [addOpen, setAddOpen] = useState(false);
  const [extras, setExtras] = useState<string[]>(() =>
    loadCompareExtras(restaurantId, initial?.view ?? urlView ?? data.defaultView),
  );
  const narrowQuery = "(max-width: 700px)";
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && Boolean(window.matchMedia?.(narrowQuery).matches),
  );

  useEffect(() => {
    const media = window.matchMedia?.(narrowQuery);
    if (!media) return;
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const switchView = (next: CompareView) => {
    setView(next);
    writeViewParam(next);
    setAddOpen(false);
    setExtras(loadCompareExtras(restaurantId, next));
  };

  const persistExtras = (keys: string[]) => {
    setExtras(keys);
    saveCompareExtras(restaurantId, view, keys);
  };

  const apps = useMemo(() => appsFromPlatforms(data.platforms), [data.platforms]);
  const compareChipLabel = earlierPeriodChipLabel(data);
  const onQuery = live?.onQuery;
  useEffect(() => {
    if (!onQuery) return;
    if (preset === "custom" && !custom) return;
    if (outletIds !== null && outletIds.length === 0) return;
    onQuery({
      preset,
      custom: preset === "custom" ? custom : undefined,
      compare,
      platform,
      outletIds,
      grain: "day",
    });
  }, [onQuery, preset, custom, compare, platform, outletIds]);

  const onOpenFilters = useCallback((open: boolean) => {
    setFiltersOpen(open);
    if (open) setOutletPickerOpen(false);
  }, []);

  // Connected apps (platforms), not the filtered `apps` list — so Zomato-only filter keeps Apps.
  const showAppsSwitch = data.platforms.length >= 2;
  const effectiveView: CompareView = !showAppsSwitch && view === "apps" ? "outlets" : view;

  const notes = compareNotes(data, effectiveView, extras.length).slice(0, 6);
  const subtitle = narrow
    ? t`Apps and outlets side by side`
    : t`Zomato and Swiggy side by side, and your outlets`;

  const pickOutlet = (id: string) => {
    setOutletIds([id]);
  };

  return (
    <div
      className="owner-dash ecomnomics cmp-page"
      data-theme="light"
      data-testid="owner-compare"
      data-view={effectiveView}
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Compare" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader title={t`Compare`} subtitle={subtitle}>
              <OutletPicker
                outlets={data.outlets}
                selectedIds={outletIds}
                onChange={setOutletIds}
                open={outletPickerOpen}
                onOpenChange={(open) => {
                  setOutletPickerOpen(open);
                  if (open) setFiltersOpen(false);
                }}
              />
              <OwnerFilters
                id="compare-filters"
                asOf={data.asOf}
                showPlatform={data.platforms.length > 1}
                open={filtersOpen}
                onOpenChange={onOpenFilters}
                preset={preset}
                custom={custom}
                compare={compare}
                platform={platform}
                onPreset={setPreset}
                onCustom={(next) => {
                  setCustom(next);
                  setPreset("custom");
                }}
                onCompare={setCompare}
                onPlatform={setPlatform}
              />
            </OwnerPageHeader>

            <ChipsRow
              apps={apps}
              fallbackDaily={data.lastUpdatedLabel}
              presetLabel={OVERVIEW_PRESET_LABELS[preset]}
              rangeLabel={rangeLabelAlways(data.rangeFrom, data.rangeToInclusive)}
              compareLabel={compareChipLabel}
              platformLabel={platform === "all" ? null : `${APP_NAME[platform]} only`}
            />

            <DataCallout
              apps={apps as AppDataSpan[]}
              showPayoutWeek={false}
              notes={notes}
              reserveLines={6}
            />

            {live?.error ? (
              <div className="cmp-warn" role="alert">
                Couldn&apos;t refresh ·{" "}
                <button type="button" className="cmp-link" onClick={live.onRetry}>
                  Try again
                </button>
              </div>
            ) : null}

            {showAppsSwitch ? (
              <div className="seg cmp-seg" data-testid="cmp-view">
                <button
                  type="button"
                  className={effectiveView === "outlets" ? "on" : undefined}
                  aria-pressed={effectiveView === "outlets"}
                  onClick={() => switchView("outlets")}
                >
                  Outlets<small>{data.outletsBlock.rows.length}</small>
                </button>
                <button
                  type="button"
                  className={effectiveView === "apps" ? "on" : undefined}
                  aria-pressed={effectiveView === "apps"}
                  onClick={() => switchView("apps")}
                >
                  Apps<small>{data.platforms.length}</small>
                </button>
              </div>
            ) : null}

            {loading ? (
              <CompareSkeleton view={effectiveView} />
            ) : effectiveView === "apps" ? (
              <AppsCard
                data={data}
                extras={extras}
                addOpen={addOpen}
                onAddOpen={setAddOpen}
                onExtras={persistExtras}
                restaurantId={restaurantId}
                narrow={narrow}
                platformFilter={platform}
                onShowBothApps={() => setPlatform("all")}
                onBothApps={(from, to) => {
                  setCustom({ from, toInclusive: to });
                  setPreset("custom");
                }}
              />
            ) : (
              <OutletsCard
                data={data}
                extras={extras}
                addOpen={addOpen}
                onAddOpen={setAddOpen}
                onExtras={persistExtras}
                restaurantId={restaurantId}
                narrow={narrow}
                preset={preset}
                onPickOutlet={pickOutlet}
              />
            )}

            <MenuHealthCard data={data} />
          </div>
        </main>
      </div>
    </div>
  );
}

function readPlatformParam(): OverviewPlatformFilter | undefined {
  if (typeof window === "undefined") return undefined;
  const value = new URLSearchParams(window.location.search).get("platform");
  return value === "zomato" || value === "swiggy" ? value : undefined;
}

export function CompareFixtureScreen({
  fixture,
  compareDefault = "on",
  sidebarLinks,
  restaurantId = FIXTURE_RESTAURANT_ID,
  initial,
}: {
  fixture?: CompareFixtureOptions;
  compareDefault?: "on" | "off";
  sidebarLinks?: OverviewSidebarLinks;
  restaurantId?: string;
  initial?: CompareInitial;
}) {
  const data = useMemo(() => compareFixture(fixture), [fixture]);
  return (
    <CompareScreen
      data={data}
      showSidebar
      sidebarLinks={sidebarLinks}
      compareDefault={compareDefault}
      restaurantId={restaurantId}
      initial={{
        view: readViewParam() ?? data.defaultView,
        platform: readPlatformParam(),
        ...initial,
      }}
    />
  );
}
