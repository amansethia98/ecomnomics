import { useLingui } from "@lingui/react/macro";
import type { OwnerProfile, OwnerRange, OwnerView } from "@rakazo/contracts";
import {
  addIsoDays,
  customRange,
  formatCivilDay,
  ownerCalendarRange,
  ownerRangeBounds,
} from "@rakazo/contracts";
import { Button, Calendar, Popover, PopoverContent, PopoverTrigger } from "@rakazo/ui-web";
import {
  BadgePercent,
  Bot,
  ChefHat,
  Columns2,
  FileText,
  Home,
  Landmark,
  Megaphone,
  Receipt,
  RotateCcw,
  Settings,
  Store,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { PlatformDot } from "./marks";

export const OWNER_SCREENS = [
  { id: "home", icon: Home },
  { id: "overview", icon: TrendingUp, group: "metrics" },
  { id: "topline", icon: TrendingUp, group: "metrics" },
  // Payouts is a page in the new frame. It is a route and a phone More-menu entry there, but it
  // stays out of the old owner sidebar, so /home renders as before.
  { id: "payouts", icon: Landmark, group: "metrics", newFrameOnly: true },
  { id: "ads", icon: Megaphone, group: "metrics", newFrameOnly: true },
  { id: "discounts", icon: BadgePercent, group: "metrics", newFrameOnly: true },
  { id: "charges", icon: Landmark, group: "metrics", newFrameOnly: true },
  { id: "refunds", icon: RotateCcw, group: "metrics", newFrameOnly: true },
  { id: "pnl", icon: Receipt, group: "metrics", newFrameOnly: true },
  { id: "accounting", icon: FileText, group: "metrics", newFrameOnly: true },
  { id: "compare", icon: Columns2, group: "metrics", newFrameOnly: true },
  { id: "customers", icon: Users, group: "metrics" },
  { id: "ads-offers", icon: Megaphone, group: "metrics" },
  { id: "kitchen", icon: ChefHat, group: "metrics" },
  { id: "outlets", icon: Store, group: "metrics", multiOutlet: true },
  { id: "payments", icon: Wallet },
  { id: "bots", icon: Bot },
  { id: "settings", icon: Settings },
] as const;

export type OwnerScreenId = (typeof OWNER_SCREENS)[number]["id"];

/** Pages that exist. Everything else is "Coming soon" and is never a link. */
const BUILT_SCREENS: readonly OwnerScreenId[] = [
  "home",
  "overview",
  "topline",
  "payouts",
  "ads",
  "discounts",
  "charges",
  "refunds",
  "pnl",
  "accounting",
  "compare",
  "settings",
];

export function isBuiltScreen(id: OwnerScreenId): boolean {
  return BUILT_SCREENS.includes(id);
}

/** The phone tab bar: four live pages and More. */
const PHONE_TABS: OwnerScreenId[] = ["overview", "payouts", "pnl", "charges"];

/** Outlets compares outlets, so it only shows when there is more than one. */
export function visibleScreens(outletCount: number) {
  return OWNER_SCREENS.filter(
    (item) => (!("multiOutlet" in item) || outletCount > 1) && !("newFrameOnly" in item),
  );
}

/**
 * The phone More menu: every live page that is not already a tab. Pages that are not built yet
 * (Customers, Kitchen, Payments, Bots) and the Briefing placeholder are left out, so no entry
 * leads to "Coming soon".
 */
export function moreMenuScreens(_outletCount: number, _bare: boolean) {
  return OWNER_SCREENS.filter(
    (item) => isBuiltScreen(item.id) && item.id !== "home" && !PHONE_TABS.includes(item.id),
  );
}

export function useScreenLabels(): Record<OwnerScreenId, string> {
  const { t } = useLingui();
  return {
    home: t`Home`,
    overview: t`Overview`,
    topline: t`Topline`,
    payouts: t`Payouts`,
    ads: t`Advertisements`,
    discounts: t`Discounts`,
    charges: t`Charges`,
    refunds: t`Refunds`,
    pnl: t`P&L`,
    accounting: t`Accounting Summary`,
    compare: t`Compare`,
    customers: t`Customers & funnel`,
    "ads-offers": t`Ads & offers`,
    kitchen: t`Kitchen`,
    outlets: t`Outlets`,
    payments: t`Payments`,
    bots: t`Bots`,
    settings: t`Settings`,
  };
}

/** Sidebar links: Home, a Metrics group, Payments, Bots and Settings. */
export function OwnerSidebarNav({
  base,
  search,
  outletCount,
  onNavigate,
}: {
  base: string;
  search: string;
  outletCount: number;
  onNavigate: () => boolean;
}) {
  const { t } = useLingui();
  const labels = useScreenLabels();
  const items = visibleScreens(outletCount);
  return (
    <>
      {items.map((item, index) => {
        const grouped = "group" in item;
        const firstInGroup = grouped && !("group" in (items[index - 1] ?? {}));
        return (
          <div key={item.id} className={grouped ? "pl-3" : undefined}>
            {firstInGroup ? (
              <p className="-ml-3 px-2 pt-3 pb-1 text-label font-medium text-muted-foreground uppercase">
                {t`Metrics`}
              </p>
            ) : null}
            <NavItem
              to={`${base}/${item.id}${search}`}
              icon={item.icon}
              label={labels[item.id]}
              soon={!isBuiltScreen(item.id)}
              onClick={onNavigate}
            />
          </div>
        );
      })}
    </>
  );
}

export function isOwnerScreen(value: string | undefined): value is OwnerScreenId {
  return OWNER_SCREENS.some((screen) => screen.id === value);
}

function linkedPlatforms(profile: OwnerProfile): Array<"zomato" | "swiggy"> {
  const linked = new Set<"zomato" | "swiggy">();
  for (const outlet of profile.outlets) {
    for (const connection of outlet.connections) {
      if (connection.status !== "not_connected") linked.add(connection.platform);
    }
  }
  return [...linked];
}

export function OwnerFrame({
  restaurantId,
  profile,
  screen,
  view,
  today,
  onView,
  confirmLeave,
  readOnly = false,
  bare = false,
  carry,
  children,
}: {
  /** The chosen dates and app from the address; every nav link passes them on, so the range stays put. */
  carry?: URLSearchParams;
  restaurantId: string;
  profile: OwnerProfile;
  screen: OwnerScreenId;
  view: OwnerView;
  today: string;
  onView: (next: OwnerView) => void;
  confirmLeave: () => boolean;
  readOnly?: boolean;
  /** The screen draws its own sidebar, title and filters (the approved Overview): no top bar or sidebar here. */
  bare?: boolean;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const labels = useScreenLabels();
  const platforms = linkedPlatforms(profile);
  const showPlatform = platforms.length > 1;
  const showOutlets = profile.outlets.length > 1;
  const showRange = screen !== "settings";
  const base = `/restaurants/${restaurantId}`;

  const navigate = useNavigate();
  const navSearch = windowSearch(view, readOnly, carry);
  const [moreOpen, setMoreOpen] = useState(false);
  const go = (next: OwnerView) => {
    if (!confirmLeave()) return;
    onView(next);
  };

  return (
    <div
      className="ecomnomics flex min-h-svh max-w-full overflow-x-clip bg-muted text-foreground"
      data-theme="light"
    >
      {bare ? null : (
        <aside className="owner-old-aside hidden w-56 shrink-0 flex-col gap-1 border-r border-border bg-background p-3">
          <p className="px-2 py-3 text-body-lg font-medium">{t`Ecomnomics`}</p>
          <OwnerSidebarNav
            base={base}
            search={navSearch}
            outletCount={profile.outlets.length}
            onNavigate={() => confirmLeave()}
          />
          <p className="mt-auto px-2 pt-6 text-body-sm text-muted-foreground">
            {profile.restaurant.name}
            <br />
            {profile.outlets.length === 1
              ? profile.outlets[0]?.city
              : t`${profile.outlets.length} outlets`}
          </p>
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {bare ? null : (
          <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-8">
            <h1 className="text-heading3 font-medium">{labels[screen]}</h1>
            {showRange ? (
              <div className="flex flex-wrap items-center gap-2">
                {showOutlets ? (
                  <select
                    aria-label={t`Outlet`}
                    className="h-8 rounded-lg border border-border bg-background px-2 text-body-sm"
                    value={view.outlet}
                    onChange={(event) => go({ ...view, outlet: event.target.value })}
                  >
                    <option value="all">{t`All outlets`}</option>
                    {profile.outlets.map((outlet) => (
                      <option key={outlet.id} value={outlet.id}>
                        {outlet.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                <div className="flex rounded-lg bg-background p-0.5">
                  {(["7d", "4w", "12w"] as const).map((range) => (
                    <Button
                      key={range}
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-pressed={view.range === range}
                      className={view.range === range ? "bg-primary/10 text-primary" : undefined}
                      onClick={() => go({ ...view, range, ...ownerRangeBounds(range, today) })}
                    >
                      {range === "7d" ? t`7D` : range === "4w" ? t`4W` : t`12W`}
                    </Button>
                  ))}
                  <CustomRange view={view} today={today} onView={go} />
                </div>
                {showPlatform ? (
                  <div className="flex rounded-lg bg-background p-0.5">
                    {(["both", "zomato", "swiggy"] as const).map((platform) => (
                      <Button
                        key={platform}
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-pressed={view.platform === platform}
                        className={
                          view.platform === platform ? "bg-primary/10 text-primary" : undefined
                        }
                        onClick={() => go({ ...view, platform })}
                      >
                        {platform === "both" ? t`Both` : <PlatformDot platform={platform} />}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </header>
        )}
        {readOnly ? (
          <p className="border-b border-border bg-card px-4 py-2 text-body-sm md:px-8">
            {t`Viewing ${profile.restaurant.name} as owner · read only ·`}{" "}
            <Link className="text-primary" to="/platform-admin">
              {t`Exit`}
            </Link>
          </p>
        ) : null}
        {bare ? (
          // The approved page has its own <main>, so this stays a plain box.
          <div className="owner-tab-pad relative z-0 min-w-0 flex-1 overflow-x-clip">
            {children}
          </div>
        ) : (
          <main className="owner-tab-pad-main relative z-0 min-w-0 flex-1 overflow-x-clip px-4 md:px-8">
            {children}
          </main>
        )}
      </div>
      <nav className="owner-tabbar fixed inset-x-0 bottom-0 z-50 flex w-full max-w-full border-t border-border bg-background pointer-events-auto">
        {PHONE_TABS.map((id) => {
          const item = OWNER_SCREENS.find((screen) => screen.id === id);
          if (!item) return null;
          const Icon = item.icon;
          return (
            <NavLink
              key={id}
              to={`${base}/${id}${navSearch}`}
              onClick={(event) => {
                if (!confirmLeave()) event.preventDefault();
              }}
              className={({ isActive }) =>
                `flex min-w-0 flex-1 flex-col items-center gap-1 px-0.5 py-2 text-center text-label leading-tight whitespace-normal ${isActive ? "text-primary" : "text-muted-foreground"}`
              }
            >
              <Icon aria-hidden="true" className="size-5" />
              {labels[id]}
            </NavLink>
          );
        })}
        <div className="relative flex min-w-0 flex-1 flex-col items-center py-2 text-center text-label leading-tight text-muted-foreground">
          <button
            type="button"
            data-testid="owner-more"
            aria-expanded={moreOpen}
            className="flex flex-col items-center gap-1"
            onClick={() => setMoreOpen((open) => !open)}
          >
            <span aria-hidden="true" className="flex size-5 items-center justify-center">
              •••
            </span>
            {t`More`}
          </button>
          {moreOpen ? (
            <div className="absolute bottom-12 right-2 flex w-48 flex-col rounded-lg border border-border bg-background p-1 shadow-sm">
              {moreMenuScreens(profile.outlets.length, bare)
                .filter((item) => !PHONE_TABS.includes(item.id))
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="rounded-md px-2 py-2 text-left text-body-sm text-foreground"
                    onClick={() => {
                      if (!confirmLeave()) return;
                      const path = `${base}/${item.id}${navSearch}`;
                      queueMicrotask(() => {
                        setMoreOpen(false);
                        queueMicrotask(() => navigate(path));
                      });
                    }}
                  >
                    {labels[item.id]}
                  </button>
                ))}
            </div>
          ) : null}
        </div>
      </nav>
    </div>
  );
}

function CustomRange({
  view,
  today,
  onView,
}: {
  view: OwnerView;
  today: string;
  onView: (next: OwnerView) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const months = useTwoMonths() ? 2 : 1;
  const picked = ownerCalendarRange(view, today);
  const end = picked.through;
  const apply = (next: OwnerView) => {
    onView(next);
    setOpen(false);
  };
  const presets: Array<{ label: string; range: OwnerRange; from: string; to: string }> = [
    { label: t`Last 7 days`, range: "7d", ...ownerRangeBounds("7d", today) },
    {
      label: t`Last 14 days`,
      range: "custom",
      ...customRange(addIsoDays(today, -13), addIsoDays(today, -1)),
    },
    { label: t`Last 4 weeks`, range: "4w", ...ownerRangeBounds("4w", today) },
    { label: t`Last 12 weeks`, range: "12w", ...ownerRangeBounds("12w", today) },
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={view.range === "custom"}
            className={view.range === "custom" ? "bg-primary/10 text-primary" : undefined}
          />
        }
      >
        {t`Custom`}
      </PopoverTrigger>
      {open ? (
        <PopoverContent align="end" className="w-auto p-0">
          <div className="flex flex-col md:flex-row">
            <div className="flex flex-col gap-1 border-b border-border p-2 md:border-r md:border-b-0">
              {presets.map((preset) => (
                <Button
                  key={preset.label}
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    apply({ ...view, range: preset.range, from: preset.from, to: preset.to })
                  }
                >
                  {preset.label}
                </Button>
              ))}
              <p className="px-2 pt-1 text-body-sm text-muted-foreground" data-testid="range-end">
                {t`To`} {formatCivilDay(end)}
              </p>
            </div>
            <Calendar
              mode="range"
              numberOfMonths={months}
              defaultMonth={civilDate(end)}
              selected={{ from: civilDate(picked.from), to: civilDate(end) }}
              onSelect={(range) => {
                if (!range?.from || !range.to) return;
                apply({
                  ...view,
                  range: "custom",
                  ...customRange(civilIso(range.from), civilIso(range.to)),
                });
              }}
            />
          </div>
        </PopoverContent>
      ) : null}
    </Popover>
  );
}

function useTwoMonths(): boolean {
  const [two, setTwo] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(min-width: 768px)");
    const apply = () => setTwo(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);
  return two;
}

function civilDate(iso: string): Date {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year ?? 2026, (month ?? 1) - 1, day ?? 1);
}

function civilIso(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function windowSearch(view: OwnerView, readOnly: boolean, carry?: URLSearchParams): string {
  const params = new URLSearchParams();
  params.set("range", view.range);
  params.set("platform", view.platform);
  if (view.outlet !== "all") params.set("outlet", view.outlet);
  if (readOnly) params.set("readonly", "1");
  if (view.range === "custom") {
    params.set("from", view.from);
    params.set("to", view.to);
  }
  // The dates and app a page wrote into the address ride along (the old range keys stay as they are).
  if (carry) {
    for (const [key, value] of carry) if (!params.has(key)) params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

function NavItem({
  to,
  icon: Icon,
  label,
  soon,
  onClick,
}: {
  to: string;
  icon: typeof Home;
  label: string;
  soon: boolean;
  onClick: () => boolean;
}) {
  const { t } = useLingui();
  // Not built yet: plain grey text, never a link.
  if (soon) {
    return (
      <div
        aria-disabled="true"
        data-soon="true"
        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-body-sm text-muted-foreground"
      >
        <Icon aria-hidden="true" className="size-4" />
        <span className="flex-1">{label}</span>
        <span className="text-label">{t`Coming soon`}</span>
      </div>
    );
  }
  return (
    <NavLink
      to={to}
      onClick={(event) => {
        if (!onClick()) event.preventDefault();
      }}
      className={({ isActive }) =>
        `flex items-center gap-2 rounded-lg px-2 py-1.5 text-body-sm ${isActive ? "bg-primary/10 text-primary" : "text-foreground"}`
      }
    >
      <Icon aria-hidden="true" className="size-4" />
      <span className="flex-1">{label}</span>
    </NavLink>
  );
}
