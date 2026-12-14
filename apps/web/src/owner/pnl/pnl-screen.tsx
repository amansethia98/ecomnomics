import { useLingui } from "@lingui/react/macro";
import type { OwnerDatePreset, PnlCell, PnlData } from "@rakazo/contracts";
import { comparisonRange, formatOwnerDateRange, PNL_PROFIT_NEEDS } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChipsRow } from "../blocks/chips-row";
import { DataCallout } from "../blocks/data-callout";
import { useReportFilters } from "../blocks/filter-carry";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerFilters } from "../blocks/owner-filters";
import { OwnerPageHeader } from "../blocks/page-header";
import {
  adChargeNotes,
  PayoutSecondLine,
  payoutFace,
  payoutRupees,
} from "../blocks/payout-estimate";
import { loadsPreviewPage } from "../blocks/preview-link";
import { InfoTooltip } from "../overview/info-tooltip";
import { platformOnlyLabel } from "../overview/overview-labels";
import {
  changeArrow,
  changePct,
  formatChangePct,
  lastUpdatedLabel,
  OVERVIEW_PRESET_LABELS,
  roundedChangePct,
} from "../overview/overview-model";
import type { OverviewPlatformFilter } from "../overview/overview-scope";
import { appsFromPlatforms } from "../overview/overview-scope";
import type {
  OverviewLiveQuery,
  OverviewLiveState,
  OverviewSidebarLinks,
} from "../overview/overview-screen";
import { OverviewSidebar } from "../overview/overview-screen";
import type { PnlFixtureOptions, PnlFixtureQuery } from "./pnl-fixture";
import { pnlFixture } from "./pnl-fixture";
import {
  appLagNotes,
  cardSoFarText,
  checkLine,
  needsText,
  paidViewNote,
  plainWords,
  STATEMENT_SECTIONS,
} from "./pnl-model";
import "./pnl.css";
import { StatementTable } from "./statement-table";

export type PnlLiveQuery = OverviewLiveQuery;
export type PnlInitial = Partial<PnlLiveQuery> & { view?: "app" | "outlet" };

const CARD_LABEL = {
  total_sales: "Total Sales",
  app_costs: "App Costs",
  money_to_bank: "Money to Your Bank",
  profit: "Profit",
} as const;

const CARD_HELP = {
  total_sales:
    "What the apps earned for you: money to your bank plus every app cost. After discounts and refunds.",
  app_costs:
    "What Zomato and Swiggy took: platform charges (commission, fees, tax on fees, TDS + TCS) and ads.",
  money_to_bank:
    "What reaches your bank from the apps. The same as Net Payout on the Payouts page. It is before your own costs, so it is not profit.",
  profit:
    "Profit before interest and tax: money to your bank, plus your dine-in and takeaway sales, minus your costs. It needs all six entries, and it is for both apps together.",
} as const;

function CardView({
  cardKey,
  cell,
  compareOn,
  lagging,
  costsLink,
  soFar,
}: {
  cardKey: keyof typeof CARD_LABEL;
  cell: PnlCell;
  /** Not in yet: the apps' known part, "Zomato ₹X so far · Swiggy missing from 22 Nov". */
  soFar?: string | null;
  compareOn: boolean;
  lagging: boolean;
  /** Settings > Your costs, for "Add your costs ›". */
  costsLink?: string;
}) {
  const label = CARD_LABEL[cardKey];
  const costs = cardKey === "app_costs";
  const shown = cell.state === "exact" || cell.state === "estimated";
  // The P&L has no earlier-period line for profit.
  const pct =
    cardKey === "profit" || !shown
      ? null
      : changePct(cell.matchedPaise ?? null, cell.previousPaise);
  const rawText = formatChangePct(pct);
  const text = rawText === "0%" ? "0.0%" : rawText;
  const rounded = pct == null ? null : roundedChangePct(pct);
  const good = costs ? (rounded ?? 0) < 0 : (rounded ?? 0) > 0;
  const tone = rounded == null || rounded === 0 ? "flat" : good ? "up" : "dn";
  let main: string;
  let second: Parameters<typeof PayoutSecondLine>[0]["face"]["second"] = null;
  let extra: string | null = null;
  let starts: string | null = null;
  const needs = needsText(cell.needs, {
    startsInside: cell.startsInside,
    // The Profit card is profit before interest and tax, which names its total.
    ofAll: cardKey === "profit" ? PNL_PROFIT_NEEDS.length : undefined,
  });
  if (cell.state === "not-complete") {
    main = "Not complete";
    extra = needs?.short ?? cell.reason ?? null;
    starts = needs?.starts ?? null;
  } else if (cell.state === "na") {
    main = "—";
    extra = cell.reason ?? null;
  } else if (cell.state === "not-in-yet") {
    main = "Not in yet";
    if (soFar) second = { kind: "estimate", text: soFar };
    else if (cell.paise != null)
      // A no-break space keeps "≈" on the line of its amount at 320.
      second = { kind: "estimate", text: `Estimated ≈\u00a0${payoutRupees(cell.paise)}` };
  } else {
    main = payoutRupees(cell.paise);
    if (cell.state === "estimated") second = { kind: "tag", text: "≈ Estimated" };
  }
  const face = payoutFace(undefined, null, "paise");
  const changeLine =
    shown && compareOn && cardKey !== "profit" && text ? (
      <span title={`${text} vs last period`}>
        <span className={tone}>
          {changeArrow(pct)} {text}
        </span>{" "}
        vs prev
      </span>
    ) : shown && compareOn && cardKey !== "profit" && lagging ? (
      <span>No comparison</span>
    ) : null;
  const nyi = main === "Not in yet" || main === "Not complete" || main === "—";
  return (
    <div className="card" data-card={cardKey} data-state={cell.state}>
      <div className="t" title={label}>
        {label}
      </div>
      <div className={nyi ? "v nyi" : "v"}>{main}</div>
      {extra ? (
        <div className="ch pnl-extra">
          <span>{extra}</span>
          {cell.state === "not-complete" ? (
            costsLink ? (
              <Link className="pnl-add" to={costsLink} reloadDocument={loadsPreviewPage(costsLink)}>
                Add your costs ›
              </Link>
            ) : (
              <span className="pnl-add">Add your costs ›</span>
            )
          ) : null}
          {starts ? <span className="pnl-starts">{starts}</span> : null}
        </div>
      ) : (
        <PayoutSecondLine face={{ ...face, second }} className="ch">
          {changeLine}
        </PayoutSecondLine>
      )}
      <InfoTooltip label={label}>
        {cell.state === "not-complete" && needs
          ? `${CARD_HELP[cardKey]} ${needs.tip}`
          : CARD_HELP[cardKey]}
      </InfoTooltip>
    </div>
  );
}

/**
 * Slides between heights over about 200ms, as the data callout above it does, so the paid-days line
 * coming or going moves the cards smoothly together with the callout instead of jumping.
 */
function SlideBox({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const lastHeight = useRef<number | null>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const next = node.getBoundingClientRect().height;
    const prev = lastHeight.current;
    lastHeight.current = next;
    if (prev == null || Math.abs(prev - next) < 0.5) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (typeof node.animate !== "function") return;
    for (const running of node.getAnimations()) running.cancel();
    node.animate([{ height: `${prev}px` }, { height: `${next}px` }], {
      duration: 200,
      easing: "ease-out",
    });
  });
  return (
    <div ref={ref} className="pnl-slide">
      {children}
    </div>
  );
}

export function PnlScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
  initial,
  costsLink,
}: {
  /** Settings > Your costs: where "Add your costs ›" and "Add in Settings ›" go. */
  costsLink?: string;
  data: PnlData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live?: OverviewLiveState;
  initial?: PnlInitial;
}) {
  const { t } = useLingui();
  const [preset, setPreset] = useState<OwnerDatePreset>(initial?.preset ?? "last_7");
  const [custom, setCustom] = useState<{ from: string; toInclusive: string } | undefined>(
    initial?.custom,
  );
  const [compare, setCompare] = useState<"on" | "off">(initial?.compare ?? compareDefault);
  const [platform, setPlatform] = useState<OverviewPlatformFilter>(initial?.platform ?? "all");
  useReportFilters({ preset, custom, platform, compare });
  const [outletIds, setOutletIds] = useState<string[] | null>(initial?.outletIds ?? null);
  const [view, setView] = useState<"app" | "outlet">(initial?.view ?? "app");
  const [showPrevious, setShowPrevious] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [outletPickerOpen, setOutletPickerOpen] = useState(false);

  const range = useMemo(
    () => comparisonRange({ preset, asOf: data.asOf, compare, custom }),
    [preset, data.asOf, compare, custom],
  );
  // The server names the earlier days the change really uses (fewer when some have no data).
  const shownCompareLabel = data.compareLabel ?? range.compareLabel;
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
      grain: "week",
    });
  }, [onQuery, preset, custom, compare, platform, outletIds]);

  const onOpenFilters = useCallback((open: boolean) => {
    setFiltersOpen(open);
    if (open) setOutletPickerOpen(false);
  }, []);

  const pnl = data.pnl;
  const apps = useMemo(() => appsFromPlatforms(data.platforms), [data.platforms]);
  const byOutlet = pnl.byOutlet;
  const shownView = view === "outlet" && byOutlet ? "outlet" : "app";
  const columns = shownView === "outlet" && byOutlet ? byOutlet.columns : pnl.columns;
  const rangeDays =
    Math.round((Date.parse(pnl.toInclusive) - Date.parse(pnl.from)) / 86_400_000) + 1;
  const compareOff = compare === "off" || range.compareOff;
  const hasPrevious = pnl.columns.some((column) =>
    Object.values(column.rows).some((cell) => cell.previousPaise != null),
  );
  const noData = data.platforms.length === 0;
  const leftOut = [
    ...new Set(data.platforms.flatMap((block) => block.payoutEstimate?.leftOutOutlets ?? [])),
  ];
  const leftOutNote =
    leftOut.length > 0 ? t`${leftOut.join(", ")}: no payout files yet, not included.` : undefined;
  // Built from the answer, not the shared server line (which says an app is "left out" here).
  // An app that is behind gets one line, which also says there's no comparison.
  const missingLines = appLagNotes(data.platforms, pnl.columns, pnl.toInclusive, pnl.lagging);
  const check = checkLine(columns);
  const paidNote = paidViewNote(pnl.columns, pnl.from, pnl.toInclusive);
  const words = plainWords({
    columns,
    from: pnl.from,
    toInclusive: pnl.toInclusive,
    profit:
      shownView === "app" ? (pnl.cards.find((card) => card.key === "profit")?.cell ?? null) : null,
  });
  const anyEstimated = columns.some((column) =>
    Object.values(column.rows).some((cell) => cell.state === "estimated"),
  );
  const anyNotInYet = columns.some((column) =>
    Object.values(column.rows).some((cell) => cell.state === "not-in-yet"),
  );
  const outletNotes =
    shownView === "outlet"
      ? columns.flatMap((column) =>
          column.notes.map((note) =>
            note.startsWith(column.name) ? note : `${column.name}: ${note}`,
          ),
        )
      : [];
  const showPaidDays = () => {
    if (!pnl.paidDays) return;
    setCustom({ from: pnl.paidDays.from, toInclusive: pnl.paidDays.toInclusive });
    setPreset("custom");
  };

  return (
    <div
      className="owner-dash ecomnomics pnl-page"
      data-theme="light"
      data-testid="owner-pnl"
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="P&L" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader
              title={t`P&L`}
              subtitle={t`Are you making money? Every rupee from orders to profit`}
            >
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
                id="pnl-filters"
                asOf={data.asOf}
                showPlatform={
                  new Set(data.outlets.flatMap((outlet) => outlet.platforms ?? [])).size > 1
                }
                preset={preset}
                custom={custom}
                compare={compare}
                platform={platform}
                open={filtersOpen}
                onOpenChange={onOpenFilters}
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
              fallbackDaily={data.lastUpdatedLabel || lastUpdatedLabel(data.asOf)}
              presetLabel={OVERVIEW_PRESET_LABELS[preset]}
              rangeLabel={range.currentLabel}
              compareLabel={
                !range.compareOff && shownCompareLabel
                  ? shownCompareLabel.replace(/^vs\s/, "")
                  : null
              }
              platformLabel={platformOnlyLabel(platform)}
            />
            <DataCallout
              apps={apps}
              showPayoutWeek
              notes={[
                ...(live ? [data.note] : []),
                ...adChargeNotes(data.platforms),
                ...missingLines,
                paidNote ?? undefined,
                leftOutNote,
              ]}
            />
            <SlideBox>
              {pnl.paidDays ? (
                <p className="pnl-paid" data-testid="pnl-paid-days">
                  {pnl.paidDays.app ? (
                    <button type="button" className="pnl-linkbtn" onClick={showPaidDays}>
                      {t`${pnl.paidDays.name ?? ""}'s latest paid days: ${formatOwnerDateRange(pnl.paidDays.from, pnl.paidDays.toInclusive, "never")} ›`}
                    </button>
                  ) : (
                    <>
                      {t`Every day from ${formatOwnerDateRange(pnl.paidDays.from, pnl.paidDays.toInclusive, "never")} is paid on both apps.`}{" "}
                      <button type="button" className="pnl-linkbtn" onClick={showPaidDays}>
                        {t`See the exact P&L for those days ›`}
                      </button>
                    </>
                  )}
                </p>
              ) : null}
            </SlideBox>
            {live?.loading ? (
              <p className="sr-only" data-testid="pnl-updating" aria-live="polite">
                {t`Updating figures…`}
              </p>
            ) : null}
            {live?.error ? (
              <p className="owner-live-status" data-testid="pnl-error" role="alert">
                {t`Couldn't load. Try again.`}{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  {t`Try again`}
                </button>
              </p>
            ) : null}
            {noData ? (
              <div className="panel" data-testid="pnl-no-data">
                <p className="ch-note">
                  {t`Your first reports arrive the day after you link Zomato or Swiggy.`}
                </p>
              </div>
            ) : (
              <>
                <div className="grid g4" data-testid="pnl-cards">
                  {pnl.cards.map((card) => (
                    <CardView
                      key={card.key}
                      cardKey={card.key}
                      cell={card.cell}
                      compareOn={pnl.compareOn && !compareOff}
                      lagging={pnl.lagging.length > 0}
                      costsLink={costsLink}
                      soFar={cardSoFarText({
                        cardKey: card.key,
                        cell: card.cell,
                        columns: pnl.columns,
                        platforms: data.platforms,
                        toInclusive: pnl.toInclusive,
                        rupees: payoutRupees,
                      })}
                    />
                  ))}
                </div>
                <div className="panel" data-testid="pnl-statement">
                  <div className="ph">
                    <div>
                      <div className="pt">
                        {t`Profit & loss statement`}
                        <InfoTooltip label={t`Profit & loss statement`} className="i week-i">
                          {t`Every rupee from what customers ordered to what is left as profit. The same days as the cards. A ≈ means some of the days are estimated from the last 4 paid weeks. Not in yet means the figure can't be estimated well yet, so the amount already paid is shown under it.`}
                        </InfoTooltip>
                      </div>
                      <div className="ps">
                        {t`Same days as the cards`} ·{" "}
                        {formatOwnerDateRange(pnl.from, pnl.toInclusive, "always")}
                      </div>
                    </div>
                    <div className="tools">
                      {byOutlet ? (
                        <div className="seg" data-testid="pnl-view">
                          {(["app", "outlet"] as const).map((item) => (
                            <button
                              key={item}
                              type="button"
                              className={shownView === item ? "on" : ""}
                              aria-pressed={shownView === item}
                              onClick={() => setView(item)}
                            >
                              {item === "app" ? t`By app` : t`By outlet`}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {pnl.compareOn && hasPrevious ? (
                        <button
                          type="button"
                          className={`btn pnl-prev${showPrevious ? " on" : ""}`}
                          aria-pressed={showPrevious}
                          onClick={() => setShowPrevious((on) => !on)}
                        >
                          {t`Show last period`}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <StatementTable
                    columns={columns}
                    sections={STATEMENT_SECTIONS}
                    view={shownView}
                    rangeDays={rangeDays}
                    showPrevious={showPrevious && pnl.compareOn}
                    actionLink={costsLink}
                  />
                  {outletNotes.length > 0 ? (
                    <ul className="st-notes" data-testid="pnl-outlet-notes">
                      {outletNotes.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="st-key">
                    {anyEstimated ? (
                      <span>
                        <b>≈</b> {t`part of the days are estimated from the last 4 paid weeks`}
                      </span>
                    ) : null}
                    {anyNotInYet ? (
                      <span>
                        <b className="grey">{t`Not in yet`}</b>{" "}
                        {t`can't be estimated well yet; the amount already paid is under it`}
                      </span>
                    ) : null}
                  </div>
                  {words ? (
                    <div className="st-check st-words" data-testid="pnl-plain-words">
                      <b>{t`In plain words:`}</b> {words}
                    </div>
                  ) : null}
                  {check ? (
                    <div className="st-check" data-testid="pnl-check">
                      <b>{t`Check:`}</b> {check}
                    </div>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

/** The P&L on made-up figures (dev page and tests). The fixture answers each query like the API. */
export function PnlFixtureScreen({
  fixture,
  showSidebar = true,
  compareDefault = "on",
  initial,
  costsLink,
}: {
  costsLink?: string;
  fixture: PnlFixtureOptions;
  showSidebar?: boolean;
  compareDefault?: "on" | "off";
  initial?: PnlInitial;
}) {
  const key = JSON.stringify(fixture);
  const [query, setQuery] = useState<PnlFixtureQuery>({
    platform: initial?.platform ?? "all",
    compare: initial?.compare ?? compareDefault,
    outletIds: initial?.outletIds ?? null,
  });
  const data = useMemo(() => pnlFixture(JSON.parse(key) as PnlFixtureOptions, query), [key, query]);
  const onQuery = useCallback((next: PnlLiveQuery) => {
    setQuery((current) => {
      const platform = next.platform ?? "all";
      const same =
        current.platform === platform &&
        current.compare === next.compare &&
        (current.outletIds ?? []).join() === (next.outletIds ?? []).join() &&
        (current.outletIds === null) === (next.outletIds === null);
      return same ? current : { platform, compare: next.compare, outletIds: next.outletIds };
    });
  }, []);
  const live = useMemo(
    () => ({ onQuery, loading: false, error: false, onRetry: () => undefined }),
    [onQuery],
  );
  return (
    <PnlScreen
      data={data}
      showSidebar={showSidebar}
      compareDefault={compareDefault}
      live={live}
      initial={initial}
      costsLink={costsLink}
    />
  );
}
