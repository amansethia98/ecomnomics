import type {
  OwnerDatePreset,
  PayoutBankRow,
  PayoutCardEstimate,
  PayoutsCard,
  PayoutsCardKey,
  PayoutsData,
  PayoutsStep,
  PayoutsStepKey,
} from "@rakazo/contracts";
import {
  bankRowsFor,
  comparisonRange,
  formatOwnerDateRange,
  isAdAffected,
  PAYOUTS_HELP,
  payoutsView,
} from "@rakazo/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChipsRow } from "../blocks/chips-row";
import type { AppDataSpan } from "../blocks/data-callout";
import { DataCallout } from "../blocks/data-callout";
import { useReportFilters } from "../blocks/filter-carry";
import { MgSource } from "../blocks/metric-label";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerFilters } from "../blocks/owner-filters";
import { OwnerPageHeader } from "../blocks/page-header";
import type { PayoutFace } from "../blocks/payout-estimate";
import {
  adChargeNotes,
  carryoverSentence,
  PayoutMetric,
  PayoutSecondLine,
  payoutFace,
  payoutRupees,
  payoutTooltip,
} from "../blocks/payout-estimate";
import { InfoTooltip } from "../overview/info-tooltip";
import type { PlatformBlock } from "../overview/overview-model";
import {
  cardChangePct,
  changeArrow,
  formatChangePct,
  lastUpdatedLabel,
  OVERVIEW_PRESET_LABELS,
  roundedChangePct,
} from "../overview/overview-model";
import type { OverviewPlatformFilter } from "../overview/overview-scope";
import { scopeOverview } from "../overview/overview-scope";
import type {
  OverviewLiveQuery,
  OverviewLiveState,
  OverviewSidebarLinks,
} from "../overview/overview-screen";
import { OverviewSidebar } from "../overview/overview-screen";
import type { PayoutsFixtureOptions } from "./payouts-fixture";
import { payoutsFixture } from "./payouts-fixture";

/**
 * Callout lines kept free under the chips (data line, payout line, lag and notes). Four on a wide
 * screen: a month's range needs a fourth line, and three let the cards jump down 18px on it.
 */
const PAYOUTS_CALLOUT_LINES = 4;
const PAYOUTS_CALLOUT_LINES_NARROW = 8;

/** Which list rows a card lights up. */
const CARD_STEPS: Record<PayoutsCardKey, readonly PayoutsStepKey[]> = {
  order_value: ["order_value"],
  total_deductions: ["discounts", "platform_charges", "ads", "refunds", "other"],
  net_payout: ["net_payout"],
  payout_pct: ["order_value", "net_payout"],
};

const APP_NAME = { zomato: "Zomato", swiggy: "Swiggy" } as const;

export type PayoutsLiveQuery = OverviewLiveQuery;

function day(iso: string): string {
  return formatOwnerDateRange(iso, iso, "never");
}

/**
 * The list's face: a passing step shows its value (with the tag when estimated); a failing step
 * shows "Not in yet" with "≈ ₹X" under it.
 */
function stepFace(step: PayoutsStep): PayoutFace {
  const face = payoutFace(step.estimate, step.value, "paise");
  // Every row shows its effect on the total: + adds, − takes away. The total itself has no sign.
  const signed = (): string => {
    if (step.value == null) return "—";
    if (step.sign === 0) return payoutRupees(step.value);
    const effect = step.value * step.sign;
    const rupees = payoutRupees(Math.abs(effect));
    return effect < 0 || (effect === 0 && step.sign === -1) ? "−" + rupees : "+" + rupees;
  };
  if (face.second?.kind === "estimate") {
    return { ...face, second: { kind: "estimate", text: "≈ " + signed() } };
  }
  return { ...face, main: face.main === "Not in yet" ? face.main : signed() };
}

export function PayoutsScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  compareDefault = "on",
  live,
  initial,
}: {
  data: PayoutsData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  compareDefault?: "on" | "off";
  live?: OverviewLiveState;
  initial?: Partial<PayoutsLiveQuery>;
}) {
  const [preset, setPreset] = useState<OwnerDatePreset>(initial?.preset ?? "last_7");
  const [custom, setCustom] = useState<{ from: string; toInclusive: string } | undefined>(
    initial?.custom,
  );
  const [compare, setCompare] = useState<"on" | "off">(initial?.compare ?? compareDefault);
  const [platform, setPlatform] = useState<OverviewPlatformFilter>(initial?.platform ?? "all");
  useReportFilters({ preset, custom, platform, compare });
  const [outletIds, setOutletIds] = useState<string[] | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [outletPickerOpen, setOutletPickerOpen] = useState(false);
  const [selected, setSelected] = useState<PayoutsCardKey>("net_payout");

  const range = useMemo(
    () => comparisonRange({ preset, asOf: data.asOf, compare, custom }),
    [preset, data.asOf, compare, custom],
  );
  const isLive = Boolean(live);
  const scopedNow = useMemo(
    () => scopeOverview(data, { platform, outletIds }, { live: isLive }),
    [data, platform, outletIds, isLive],
  );
  // Same hold as Overview: while an app switch waits for its answer, keep the blocks on screen.
  const held = useRef<{
    data: PayoutsData;
    platforms: PlatformBlock[];
    apps: AppDataSpan[];
  } | null>(null);
  const waiting =
    isLive &&
    scopedNow.platforms.length === 0 &&
    held.current !== null &&
    held.current.data === data;
  useEffect(() => {
    if (scopedNow.platforms.length > 0) {
      held.current = { data, platforms: scopedNow.platforms, apps: scopedNow.apps };
    }
  }, [data, scopedNow]);
  const platforms = waiting && held.current ? held.current.platforms : scopedNow.platforms;
  const apps = waiting && held.current ? held.current.apps : scopedNow.apps;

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

  const view = useMemo(() => payoutsView(platforms), [platforms]);
  const perApp = useMemo(
    () => platforms.map((block) => ({ block, view: payoutsView([block]) })),
    [platforms],
  );
  const bank = bankRowsFor(
    data.bank,
    platforms.map((block) => block.platform),
  );
  const compareOff = compare === "off" || range.compareOff;
  // The server names the earlier days the change really uses (fewer when some have no data).
  const shownCompareLabel = data.compareLabel ?? range.compareLabel;
  const noEarlier = range.compareLabel === "No earlier data to compare";
  const lit = new Set(CARD_STEPS[selected]);
  const multiOutlet = data.outlets.length > 1;
  const orderValue = view.steps[0]?.value ?? 0;
  const onOpenFilters = useCallback((open: boolean) => {
    setFiltersOpen(open);
    if (open) setOutletPickerOpen(false);
  }, []);

  return (
    <div
      className="owner-dash ecomnomics"
      data-theme="light"
      data-testid="owner-payouts"
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Payouts" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader
              title="Payouts"
              subtitle="How much of what customers ordered reached your bank"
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
                id="payouts-filters"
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
              platformLabel={scopedNow.platformLabel}
            />
            <DataCallout
              apps={apps}
              showPayoutWeek
              notes={[...(live ? [data.lagNote, data.note] : []), ...adChargeNotes(platforms)]}
              reserveLines={PAYOUTS_CALLOUT_LINES}
              reserveLinesNarrow={PAYOUTS_CALLOUT_LINES_NARROW}
            />
            {live?.loading ? (
              <p className="sr-only" data-testid="payouts-updating" aria-live="polite">
                Updating figures…
              </p>
            ) : null}
            {live?.error ? (
              <p className="owner-live-status" data-testid="payouts-error" role="alert">
                Couldn't update your figures.{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  Try again
                </button>
              </p>
            ) : null}
            <div className="grid g4" data-testid="payouts-cards">
              {view.cards.map((card) => (
                <PayoutsCardView
                  key={card.key}
                  card={card}
                  selected={selected === card.key}
                  compareOff={compareOff}
                  noEarlier={noEarlier}
                  onSelect={() => setSelected(card.key)}
                />
              ))}
            </div>
            <div className="po-pair">
              <div className="panel" data-testid="payouts-steps">
                <div className="ph">
                  <div>
                    <div className="pt">
                      Order Value to Net Payout
                      <InfoTooltip label="Order Value to Net Payout" className="i week-i">
                        {
                          "Where the money between Order Value and Net Payout went, for the selected dates. Each line is exact for settled days and estimated only where our backtest says it is accurate; a line that is not accurate enough shows Not in yet with the estimate under it. The lines add up to Net Payout exactly."
                        }
                      </InfoTooltip>
                    </div>
                    <div className="ps">{range.currentLabel}</div>
                  </div>
                </div>
                <div className="po-steps">
                  {view.steps.map((step) => (
                    <StepRow
                      key={step.key}
                      step={step}
                      lit={lit.has(step.key)}
                      orderValue={orderValue}
                    />
                  ))}
                  <div
                    className="po-carry"
                    data-step="carryover"
                    data-empty={view.carryovers.length === 0 ? "" : undefined}
                  >
                    {view.carryovers.slice(0, 3).map((item, index) => (
                      <div key={item.app + item.from} className="po-carry-line">
                        {carryoverSentence(item)}
                        {index === 0 ? (
                          <InfoTooltip label="Ad charge difference" className="i week-i">
                            {PAYOUTS_HELP.carryover}
                          </InfoTooltip>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="panel" data-testid="payouts-bank">
                <div className="ph">
                  <div>
                    <div className="pt">
                      Paid into bank
                      <InfoTooltip label="Paid into bank" className="i week-i">
                        {
                          "Payments that landed in your bank in the selected dates, from the payout files. Exact. A payment can cover an earlier payout week. Worked out: the file has no paid amount, so it is net payout minus the ad charge."
                        }
                      </InfoTooltip>
                    </div>
                    <div className="ps">
                      {formatOwnerDateRange(data.bank.from, data.bank.toInclusive, "always")}
                    </div>
                  </div>
                </div>
                {bank.rows.length === 0 && bank.due.length === 0 ? (
                  <p className="po-empty">No payments landed in these dates.</p>
                ) : (
                  <div className="po-bank" data-label="Paid into bank">
                    {bank.rows.map((row) => (
                      <BankRow
                        key={row.app + row.date + row.cycleFrom + row.outletName}
                        row={row}
                        outlet={multiOutlet}
                      />
                    ))}
                    {bank.due.map((row) => (
                      <div
                        key={"due" + row.app + row.cycleFrom + row.outletName}
                        className="po-brow"
                        data-bank-row="due"
                      >
                        <span className="d">Due</span>
                        <span className={row.app === "zomato" ? "pill pz" : "pill ps2"}>
                          <span className="lg">{row.app === "zomato" ? "Z" : "S"}</span>
                          {APP_NAME[row.app]}
                        </span>
                        <span className="c">
                          <span className="po-due-dates">
                            {formatOwnerDateRange(row.cycleFrom, row.cycleTo, "never").replace(
                              " – ",
                              "–",
                            )}
                          </span>
                          {multiOutlet ? " · " + row.outletName : ""}
                        </span>
                        {row.adLineMissing ? (
                          <span
                            className="a"
                            data-ad-line="missing"
                            title={`The ad charge for this week isn't in the payout file yet, so the amount due isn't known. Before the ad charge: ${payoutRupees(row.paise)}.`}
                          >
                            <span className="nyi">Not in file yet</span>{" "}
                            <span className="est-tag">Due</span>
                          </span>
                        ) : (
                          <span className="a">
                            {payoutRupees(row.paise)} <span className="est-tag">Due</span>
                          </span>
                        )}
                      </div>
                    ))}
                    <div className="po-brow po-btotal" data-bank-row="total">
                      <span className="d">Total</span>
                      <span />
                      <span className="c">
                        {bank.rows.length} {bank.rows.length === 1 ? "payment" : "payments"}
                      </span>
                      <span className="a">{payoutRupees(bank.totalPaise)}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
            {platforms.length > 0 ? (
              <div className="panel" data-testid="payouts-by-platform">
                <div className="ph">
                  <div>
                    <div className="pt">By platform</div>
                  </div>
                </div>
                <div className={platforms.length === 1 ? "plats single" : "plats"}>
                  {perApp.map(({ block, view: one }) => (
                    <div key={block.platform} className="plat" data-plat={block.platform}>
                      <div className="top">
                        <span className={block.platform === "zomato" ? "pill pz" : "pill ps2"}>
                          <span className="lg">{block.platform === "zomato" ? "Z" : "S"}</span>
                          {APP_NAME[block.platform]}
                        </span>
                        <span className="sh">
                          {block.payoutEstimate?.lastActual
                            ? [
                                <span key="long" className="sh-long">
                                  {"Last actual payout " + day(block.payoutEstimate.lastActual)}
                                </span>,
                                <span key="short" className="sh-short">
                                  {"Last payout " + day(block.payoutEstimate.lastActual)}
                                </span>,
                              ]
                            : "No payout file yet"}
                        </span>
                      </div>
                      <MgSource
                        labels={[
                          ...one.steps.map((step) => step.label),
                          ...one.cards
                            .filter((card) => card.key === "payout_pct")
                            .map((card) => card.label),
                        ]}
                      />
                      <div className="mg">
                        {one.steps.map((step) => (
                          <PayoutMetric
                            key={step.key}
                            label={step.label}
                            value={step.value}
                            estimate={step.estimate}
                            emphasis={step.key === "net_payout"}
                            help={step.tooltip}
                            adAffected={isAdAffected(step.key)}
                          />
                        ))}
                        {one.cards
                          .filter((card) => card.key === "payout_pct")
                          .map((card) => (
                            <PayoutMetric
                              key={card.key}
                              label={card.label}
                              value={card.value}
                              unit="pct"
                              estimate={card.estimate}
                              help={card.tooltip}
                              adAffected={isAdAffected(card.key)}
                            />
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}

function changeText(card: PayoutsCard): { pct: number | null; text: string | null } {
  const pct = cardChangePct(card);
  return { pct, text: formatChangePct(pct) };
}

function PayoutsCardView({
  card,
  selected,
  compareOff,
  noEarlier,
  onSelect,
}: {
  card: PayoutsCard;
  selected: boolean;
  compareOff: boolean;
  noEarlier: boolean;
  onSelect: () => void;
}) {
  const face = payoutFace(card.estimate, card.value, card.unit);
  const state = card.estimate.state;
  const estimated = state === "estimated" || state === "not-in-yet";
  const { pct, text } = changeText(card);
  const rounded = pct == null ? null : roundedChangePct(pct);
  const good = card.key === "total_deductions" ? (rounded ?? 0) < 0 : (rounded ?? 0) > 0;
  const tone = rounded == null || rounded === 0 ? "flat" : good ? "up" : "dn";
  const fullChange = !compareOff && !noEarlier && text ? text + " vs last period" : null;
  const tooltip = payoutTooltip({
    base: card.tooltip,
    estimate: card.estimate,
    unit: card.unit,
    change: estimated ? fullChange : null,
    adAffected: isAdAffected(card.key),
  });
  const changeLine =
    estimated || !face.showsChange ? null : !compareOff && !noEarlier && text ? (
      <span title={fullChange ?? undefined}>
        <span className={tone}>
          {changeArrow(pct)} {text}
        </span>{" "}
        vs prev
      </span>
    ) : noEarlier && !compareOff ? (
      <span title="No earlier data to compare">No earlier data</span>
    ) : null;
  return (
    <div
      className={"card" + (selected ? " sel" : "")}
      data-card={card.key}
      data-estimate-state={state}
    >
      <button
        type="button"
        className="card-hit"
        title={card.label}
        aria-pressed={selected}
        aria-label={card.label}
        onClick={onSelect}
      />
      <div className="t" title={card.label}>
        {card.label}
      </div>
      <div
        className={
          face.main === "Not in yet"
            ? "v nyi"
            : face.main.startsWith("No payout files")
              ? "v v-words"
              : "v"
        }
      >
        {face.main}
      </div>
      <PayoutSecondLine face={face} className="ch">
        {changeLine}
      </PayoutSecondLine>
      <InfoTooltip label={card.label}>{tooltip}</InfoTooltip>
    </div>
  );
}

function StepRow({
  step,
  lit,
  orderValue,
}: {
  step: PayoutsStep;
  lit: boolean;
  orderValue: number;
}) {
  const face = stepFace(step);
  const shown = face.main !== "Not in yet" && step.value != null && orderValue > 0;
  const width = shown ? Math.min(100, (Math.abs(step.value ?? 0) / orderValue) * 100) : 0;
  const total = step.sign === 0;
  return (
    <div
      className={"po-step" + (total ? " po-total" : "") + (lit ? " sel" : "")}
      data-step={step.key}
      data-estimate-state={step.estimate.state}
    >
      <span className="l">
        {step.label}
        <InfoTooltip label={step.label} className="i week-i">
          {payoutTooltip({
            base: step.tooltip,
            estimate: step.estimate as PayoutCardEstimate,
            unit: "paise",
            adAffected: isAdAffected(step.key),
          })}
        </InfoTooltip>
      </span>
      <span className="bar" aria-hidden="true">
        <i
          className={step.sign === -1 ? "neg" : total ? "tot" : ""}
          style={{ width: width + "%" }}
        />
      </span>
      <span className="vv">
        <span
          className={
            face.main === "Not in yet"
              ? "v nyi"
              : face.main.startsWith("No payout files")
                ? "v v-words"
                : "v"
          }
        >
          {face.main}
        </span>
        <PayoutSecondLine face={face} className="est po-est" />
      </span>
    </div>
  );
}

function BankRow({ row, outlet }: { row: PayoutBankRow; outlet: boolean }) {
  return (
    <div
      className="po-brow"
      data-bank-row={row.app}
      data-worked-out={row.workedOut ? "true" : undefined}
    >
      <span className="d">{day(row.date)}</span>
      <span className={row.app === "zomato" ? "pill pz" : "pill ps2"}>
        <span className="lg">{row.app === "zomato" ? "Z" : "S"}</span>
        {APP_NAME[row.app]}
      </span>
      <span className="c">
        For {formatOwnerDateRange(row.cycleFrom, row.cycleTo, "never")}
        {outlet ? " · " + row.outletName : ""}
        {row.refLast4 ? " · ref ••" + row.refLast4 : ""}
      </span>
      {row.adLineMissing ? (
        <span
          className="a"
          data-ad-line="missing"
          title={`The file has no paid amount and no ad charge for this week yet, so the payment can't be worked out. Before the ad charge: ${payoutRupees(row.paise)}.`}
        >
          <span className="nyi">Not in file yet</span>
        </span>
      ) : (
        <span className="a">
          {payoutRupees(row.paise)}
          {row.workedOut ? <span className="est-tag">Worked out</span> : null}
        </span>
      )}
    </div>
  );
}

/** Payouts on made-up figures (dev page and tests). App filters slice the same answer. */
export function PayoutsFixtureScreen({
  fixture,
  showSidebar = true,
  compareDefault = "on",
}: {
  fixture: PayoutsFixtureOptions;
  showSidebar?: boolean;
  compareDefault?: "on" | "off";
}) {
  const key = JSON.stringify(fixture);
  const data = useMemo(() => payoutsFixture(JSON.parse(key) as PayoutsFixtureOptions), [key]);
  return <PayoutsScreen data={data} showSidebar={showSidebar} compareDefault={compareDefault} />;
}
