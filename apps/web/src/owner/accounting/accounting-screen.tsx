import { useLingui } from "@lingui/react/macro";
import type {
  AccountingCell,
  AccountingColumn,
  AccountingData,
  OwnerDatePreset,
} from "@rakazo/contracts";
import { comparisonRange, formatOwnerDateRange } from "@rakazo/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChipsRow } from "../blocks/chips-row";
import { DataCallout } from "../blocks/data-callout";
import { useReportFilters } from "../blocks/filter-carry";
import { OutletPicker } from "../blocks/outlet-picker";
import { OwnerFilters } from "../blocks/owner-filters";
import { OwnerPageHeader } from "../blocks/page-header";
import { adChargeNotes, PayoutSecondLine, payoutFace } from "../blocks/payout-estimate";
import { loadsPreviewPage } from "../blocks/preview-link";
import { InfoTooltip } from "../overview/info-tooltip";
import { platformOnlyLabel } from "../overview/overview-labels";
import { lastUpdatedLabel, OVERVIEW_PRESET_LABELS } from "../overview/overview-model";
import type { OverviewPlatformFilter } from "../overview/overview-scope";
import { appsFromPlatforms } from "../overview/overview-scope";
import type {
  OverviewLiveQuery,
  OverviewLiveState,
  OverviewSidebarLinks,
} from "../overview/overview-screen";
import { OverviewSidebar } from "../overview/overview-screen";
import "../pnl/pnl.css";
import { StatementTable } from "../pnl/statement-table";
import type { AccountingFixtureOptions, AccountingFixtureQuery } from "./accounting-fixture";
import { accountingFixture } from "./accounting-fixture";
import {
  ACCOUNTING_CARD_HELP,
  ACCOUNTING_CARD_LABEL,
  ACCOUNTING_SECTIONS,
  accountingFace,
  cardFace,
  checkLine,
  coverageNotes,
  plainWords,
} from "./accounting-model";
import "./accounting.css";
import { BankPayments } from "./bank-payments";
import { DownloadMenu } from "./download-menu";

export type AccountingLiveQuery = OverviewLiveQuery;
export type AccountingInitial = Partial<AccountingLiveQuery> & { view?: "app" | "outlet" };

/** The month name for "In Nov, …", else the range. */
function rangeName(from: string, toInclusive: string): string {
  const month = from.slice(0, 7);
  const label = formatOwnerDateRange(from, toInclusive, "never");
  if (from.endsWith("-01") && toInclusive.slice(0, 7) === month) {
    const next = new Date(`${toInclusive}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    if (next.getUTCDate() === 1) return label.replace(/^1 – \d+ /, "");
  }
  return label;
}

function CardView({
  cardKey,
  cell,
}: {
  cardKey: keyof typeof ACCOUNTING_CARD_LABEL;
  cell: AccountingCell;
}) {
  const label = ACCOUNTING_CARD_LABEL[cardKey];
  const face = cardFace(cell);
  const second =
    face.second?.kind === "plain"
      ? null
      : (face.second as { kind: "estimate" | "tag"; text: string } | null);
  return (
    <div className="card" data-card={cardKey} data-state={cell.state}>
      <div className="t" title={label}>
        {label}
      </div>
      <div className={face.nyi ? "v nyi" : "v"}>{face.main}</div>
      {face.second?.kind === "plain" ? (
        <div className="sub">{face.second.text}</div>
      ) : (
        <PayoutSecondLine
          face={{ ...payoutFace(undefined, null, "paise"), second }}
          className="ch"
        />
      )}
      {/* The empty change line keeps every card the height of Overview's (no comparison here). */}
      <div className="ch" aria-hidden="true">
        <span />
      </div>
      <InfoTooltip label={label}>{ACCOUNTING_CARD_HELP[cardKey]}</InfoTooltip>
    </div>
  );
}

function GstinMeta({ data, profileLink }: { data: AccountingData; profileLink?: string }) {
  const gstins = data.accounting.gstins;
  const found = [...new Set(gstins.map((item) => item.gstin).filter(Boolean))];
  const add = profileLink ? (
    <Link to={profileLink} reloadDocument={loadsPreviewPage(profileLink)}>
      Add ›
    </Link>
  ) : null;
  if (gstins.length === 0 || found.length === 0) {
    return <span data-testid="acct-gstin">GSTIN not added {add}</span>;
  }
  const missing = gstins.filter((item) => !item.gstin).length;
  if (found.length === 1 && missing === 0) {
    return <span data-testid="acct-gstin">GSTIN {found[0]}</span>;
  }
  return (
    <span
      data-testid="acct-gstin"
      title={gstins.map((item) => `${item.name}: ${item.gstin ?? "not added"}`).join("\n")}
    >
      {missing > 0
        ? `GSTIN added for ${gstins.length - missing} of ${gstins.length} outlets`
        : "GSTIN per outlet"}{" "}
      {missing > 0 ? add : null}
    </span>
  );
}

export function AccountingScreen({
  data,
  showSidebar = false,
  sidebarLinks,
  live,
  initial,
  pnlLink,
  profileLink,
}: {
  data: AccountingData;
  showSidebar?: boolean;
  sidebarLinks?: OverviewSidebarLinks;
  live?: OverviewLiveState;
  initial?: AccountingInitial;
  /** P&L, for "See P&L ›". */
  pnlLink?: string;
  /** Settings › Profile, for "GSTIN not added · Add ›". */
  profileLink?: string;
}) {
  const { t } = useLingui();
  const [preset, setPreset] = useState<OwnerDatePreset>(initial?.preset ?? "last_month");
  const [custom, setCustom] = useState<{ from: string; toInclusive: string } | undefined>(
    initial?.custom,
  );
  const [platform, setPlatform] = useState<OverviewPlatformFilter>(initial?.platform ?? "all");
  useReportFilters({ preset, custom, platform });
  const [outletIds, setOutletIds] = useState<string[] | null>(initial?.outletIds ?? null);
  const [view, setView] = useState<"app" | "outlet">(initial?.view ?? "app");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [outletPickerOpen, setOutletPickerOpen] = useState(false);

  const range = useMemo(
    () => comparisonRange({ preset, asOf: data.asOf, compare: "off", custom }),
    [preset, data.asOf, custom],
  );
  const onQuery = live?.onQuery;
  useEffect(() => {
    if (!onQuery) return;
    if (preset === "custom" && !custom) return;
    if (outletIds !== null && outletIds.length === 0) return;
    onQuery({
      preset,
      custom: preset === "custom" ? custom : undefined,
      compare: "off",
      platform,
      outletIds,
      grain: "week",
    });
  }, [onQuery, preset, custom, platform, outletIds]);
  const onOpenFilters = useCallback((open: boolean) => {
    setFiltersOpen(open);
    if (open) setOutletPickerOpen(false);
  }, []);

  const block = data.accounting;
  const apps = useMemo(() => appsFromPlatforms(data.platforms), [data.platforms]);
  const byOutlet = block.byOutlet;
  const shownView = view === "outlet" && byOutlet ? "outlet" : "app";
  const columns: AccountingColumn[] =
    shownView === "outlet" && byOutlet ? byOutlet.columns : block.columns;
  const rangeDays =
    Math.round((Date.parse(block.toInclusive) - Date.parse(block.from)) / 86_400_000) + 1;
  const noData = data.platforms.length === 0;
  const rangeLabel = formatOwnerDateRange(block.from, block.toInclusive, "always");
  const name = rangeName(block.from, block.toInclusive);
  const words = plainWords(block, name);
  const check = checkLine(block.columns);
  const notes = [
    ...(live ? [data.note] : []),
    ...coverageNotes(block),
    ...adChargeNotes(data.platforms),
  ];
  const anyEstimated = columns.some((column) =>
    Object.values(column.rows).some((cell) => cell.state === "estimated"),
  );
  const anyNotInYet = columns.some((column) =>
    Object.values(column.rows).some((cell) => cell.state === "not-in-yet"),
  );
  const shownApps = [
    ...new Set(block.columns.flatMap((column) => (column.app ? [column.name] : []))),
  ];
  const outletCount = outletIds?.length ?? data.outlets.length;
  const showPaidDays = () => {
    if (!block.paidDays) return;
    setCustom({ from: block.paidDays.from, toInclusive: block.paidDays.toInclusive });
    setPreset("custom");
  };
  const showMonth = () => {
    if (!block.monthSuggestion) return;
    setCustom({ from: block.monthSuggestion.from, toInclusive: block.monthSuggestion.toInclusive });
    setPreset("custom");
  };
  const face = useCallback(
    (input: {
      cell: AccountingCell | undefined;
      row: (typeof ACCOUNTING_SECTIONS)[number]["rows"][number];
      column: AccountingColumn;
    }) => accountingFace({ ...input, columns }),
    [columns],
  );

  return (
    <div
      className="owner-dash ecomnomics pnl-page acct-page"
      data-theme="light"
      data-testid="owner-accounting"
      data-updating={live?.loading ? "" : undefined}
      aria-busy={live?.loading ? true : undefined}
    >
      <div className="app">
        {showSidebar ? <OverviewSidebar current="Accounting Summary" links={sidebarLinks} /> : null}
        <main>
          <div className="wrap">
            <OwnerPageHeader
              title={t`Accounting Summary`}
              subtitle={t`GST and tax numbers for your accountant`}
              meta={
                <div className="acct-meta" data-testid="acct-meta">
                  {block.restaurantName ? <b>{block.restaurantName}</b> : null}
                  <span>
                    {shownApps.length > 1
                      ? shownApps.join(" and ")
                      : (shownApps[0] ?? "No apps yet")}
                  </span>
                  <span>
                    {outletCount} outlet{outletCount === 1 ? "" : "s"}
                  </span>
                  <GstinMeta data={data} profileLink={profileLink} />
                  <span>Made {formatOwnerDateRange(block.madeOn, block.madeOn, "always")}</span>
                </div>
              }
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
                id="acct-filters"
                asOf={data.asOf}
                showPlatform={
                  new Set(data.outlets.flatMap((outlet) => outlet.platforms ?? [])).size > 1
                }
                showCompare={false}
                preset={preset}
                custom={custom}
                compare="off"
                platform={platform}
                open={filtersOpen}
                onOpenChange={onOpenFilters}
                onPreset={setPreset}
                onCustom={(next) => {
                  setCustom(next);
                  setPreset("custom");
                }}
                onCompare={() => undefined}
                onPlatform={setPlatform}
              />
              <DownloadMenu
                data={data}
                columns={columns}
                rangeLabel={rangeLabel}
                fileName={`accounting-summary-${block.from}-to-${block.toInclusive}`}
                disabled={noData}
              />
            </OwnerPageHeader>
            <ChipsRow
              apps={apps}
              fallbackDaily={data.lastUpdatedLabel || lastUpdatedLabel(data.asOf)}
              presetLabel={OVERVIEW_PRESET_LABELS[preset]}
              rangeLabel={range.currentLabel}
              compareLabel={null}
              platformLabel={platformOnlyLabel(platform)}
            />
            <DataCallout apps={apps} notes={notes} />
            {block.paidDays || block.monthSuggestion ? (
              <p className="pnl-paid acct-links" data-testid="acct-paid-days">
                {block.paidDays ? (
                  <>
                    {t`Every day from ${formatOwnerDateRange(block.paidDays.from, block.paidDays.toInclusive, "never")} is paid on ${shownApps.length > 1 ? "both apps" : (shownApps[0] ?? "the app")}.`}{" "}
                    <button type="button" className="pnl-linkbtn" onClick={showPaidDays}>
                      {t`See those days exactly ›`}
                    </button>{" "}
                  </>
                ) : null}
                {block.monthSuggestion ? (
                  <button
                    type="button"
                    className="pnl-linkbtn"
                    onClick={showMonth}
                    data-testid="acct-month"
                  >
                    {t`See ${block.monthSuggestion.label} ›`}
                  </button>
                ) : null}
              </p>
            ) : null}
            {live?.loading ? (
              <p className="sr-only" data-testid="acct-updating" aria-live="polite">
                {t`Updating figures…`}
              </p>
            ) : null}
            {live?.error ? (
              <p className="owner-live-status" data-testid="acct-error" role="alert">
                {t`Couldn't load. Try again.`}{" "}
                <button type="button" className="btn" onClick={live.onRetry}>
                  {t`Try again`}
                </button>
              </p>
            ) : null}
            {noData ? (
              <div className="panel" data-testid="acct-no-data">
                <p className="ch-note">
                  {t`Your first reports arrive the day after you link Zomato or Swiggy.`}
                </p>
              </div>
            ) : (
              <>
                <div className="grid g4" data-testid="acct-cards">
                  {block.cards.map((card) => (
                    <CardView key={card.key} cardKey={card.key} cell={card.cell} />
                  ))}
                </div>
                <div className="panel acct-statement" data-testid="acct-statement">
                  <div className="ph">
                    <div>
                      <div className="pt">
                        {t`GST and tax statement`}
                        <InfoTooltip label={t`GST and tax statement`} className="i week-i">
                          {t`The GST and tax in your Zomato and Swiggy payout files, by order date. A ≈ means some of the days are estimated from the last 4 paid weeks. Not in yet means the figure can't be estimated well yet, so the exact amount so far is shown under it.`}
                        </InfoTooltip>
                      </div>
                      <div className="ps">
                        {t`Same days as the cards`} · {rangeLabel} · {t`by order date`}
                      </div>
                    </div>
                    {byOutlet ? (
                      <div className="tools">
                        <div className="seg" data-testid="acct-view">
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
                      </div>
                    ) : null}
                  </div>
                  <StatementTable<AccountingColumn>
                    columns={columns}
                    sections={ACCOUNTING_SECTIONS}
                    view={shownView}
                    rangeDays={rangeDays}
                    showPrevious={false}
                    actionLink={pnlLink}
                    face={face}
                    ariaLabel="GST and tax statement"
                    columnNote={(column) =>
                      column.outletId
                        ? column.gstin
                          ? `GSTIN ${column.gstin}`
                          : "GSTIN not added"
                        : null
                    }
                  />
                  {shownView === "outlet" && columns.some((column) => column.notes.length > 0) ? (
                    <ul className="st-notes" data-testid="acct-outlet-notes">
                      {columns.flatMap((column) =>
                        column.notes.map((note) => (
                          <li key={`${column.key}-${note}`}>{`${column.name}: ${note}`}</li>
                        )),
                      )}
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
                        {t`can't be estimated well yet; the exact amount so far is under it`}
                      </span>
                    ) : null}
                  </div>
                  {words ? (
                    <p className="ch-note pl" data-testid="acct-plain-words">
                      <b>{t`In plain words:`}</b> {words}
                    </p>
                  ) : null}
                  {check ? (
                    <div className="st-check" data-testid="acct-check">
                      <b>{t`Check:`}</b> {check}
                    </div>
                  ) : null}
                </div>
                <BankPayments
                  block={block}
                  rangeName={name}
                  multiOutlet={data.outlets.length > 1}
                />
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

/** The Accounting Summary on made-up figures (dev page and tests). */
export function AccountingFixtureScreen({
  fixture,
  showSidebar = true,
  initial,
}: {
  fixture: AccountingFixtureOptions;
  showSidebar?: boolean;
  initial?: AccountingInitial;
}) {
  const key = JSON.stringify(fixture);
  const [query, setQuery] = useState<AccountingFixtureQuery>({
    platform: initial?.platform ?? "all",
    outletIds: initial?.outletIds ?? null,
    preset: initial?.preset ?? "last_month",
    custom: initial?.custom,
  });
  const data = useMemo(
    () => accountingFixture(JSON.parse(key) as AccountingFixtureOptions, query),
    [key, query],
  );
  const onQuery = useCallback((next: AccountingLiveQuery) => {
    setQuery((current) => {
      const nextQuery: AccountingFixtureQuery = {
        platform: next.platform ?? "all",
        outletIds: next.outletIds,
        preset: next.preset,
        custom: next.custom,
      };
      return JSON.stringify(current) === JSON.stringify(nextQuery) ? current : nextQuery;
    });
  }, []);
  const live = useMemo(
    () => ({ onQuery, loading: false, error: false, onRetry: () => undefined }),
    [onQuery],
  );
  return (
    <AccountingScreen
      data={data}
      showSidebar={showSidebar}
      live={live}
      initial={initial}
      pnlLink="/owner-pnl"
    />
  );
}
