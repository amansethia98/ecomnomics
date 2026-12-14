import type { OwnerCostChange, OwnerCostRow, OwnerCostsData, PnlInputKey } from "@rakazo/contracts";
import {
  addMonths,
  andList,
  COST_INPUTS,
  COST_MILESTONES,
  COST_NEXT_ORDER,
  costInputDef,
  costInputStatus,
  costProgress,
  costRowsAsInputs,
  monthLabel,
  pctText,
  resolveOwnerInputAcross,
  rupeesText,
} from "@rakazo/contracts";

/** Plain helper under each row, the teal "needed for" line, and the (i) text. */
export const COST_TEXT: Record<
  PnlInputKey,
  { helper: string; neededFor: string; info: string; lower: string; newLabel: string }
> = {
  food_packing: {
    helper:
      "What you spend on ingredients and packing. Enter it as a share of your sales, or as ₹ a month.",
    neededFor: "Needed for Gross profit",
    info: "Ingredients and packing you buy to make your food. As a share of sales, we take that share of your Total sales on the P&L. As ₹ a month, we spread it evenly over the days.",
    lower: "food and packing",
    newLabel: "New food & packing cost",
  },
  salaries: {
    helper: "Pay for everyone who works for you, for one month.",
    neededFor: "Needed for Profit before interest and tax",
    info: "What you pay your team in a month, including cooks, helpers and managers.",
    lower: "staff salaries",
    newLabel: "New staff salaries",
  },
  rent: {
    helper: "What you pay for your shop or kitchen, for one month.",
    neededFor: "Needed for Profit before interest and tax",
    info: "Your monthly rent for the shop or kitchen. Own the place? Enter 0.",
    lower: "rent",
    newLabel: "New rent",
  },
  utilities: {
    helper: "Your monthly bills for power, gas and water.",
    neededFor: "Needed for Profit before interest and tax",
    info: "Your monthly bills for power, gas and water.",
    lower: "electricity, gas & water",
    newLabel: "New electricity, gas & water",
  },
  other_bills: {
    helper: "Anything else you pay every month, such as internet, repairs or software.",
    neededFor: "Needed for Profit before interest and tax",
    info: "Other things you pay every month, such as internet, repairs, software or cleaning.",
    lower: "other bills",
    newLabel: "New other bills",
  },
  dine_in_sales: {
    helper: "Sales you make outside Zomato and Swiggy, for one month. Have none? Enter 0.",
    neededFor: "Needed for Gross profit · 0 counts as added",
    info: "Sales from customers who order outside Zomato and Swiggy, for one month. Without it, profit can look too low if you also sell dine-in. No such sales? Enter 0 so we know it is not missing.",
    lower: "dine-in & takeaway sales",
    newLabel: "New dine-in & takeaway sales",
  },
  interest_tax: {
    helper:
      "Interest you pay on loans, plus income tax on your profit, for one month. Ask your accountant for the tax. Have neither? Enter 0.",
    neededFor: "Needed for Net profit only",
    info: "Only needed for Net profit. The interest on your loans plus income tax on your profit, added together for one month. Ask your accountant. Have neither? Enter 0.",
    lower: "loan interest & income tax",
    newLabel: "New loan interest & income tax",
  },
};

export const COSTS_INFO =
  "These are the costs only you know. Zomato and Swiggy can't see them. We use them to work out your profit on the P&L.";

/** The stored keys of one input (dine-in also reads takeaway, which this screen never writes). */
export function inputKeys(key: PnlInputKey): string[] {
  const def = costInputDef(key);
  const keys = [def.moneyKey, ...(def.pctKey ? [def.pctKey] : [])];
  return key === "dine_in_sales" ? [...keys, "takeaway_sales_month"] : keys;
}

/** A typed, not yet saved number for one input in the current scope. */
export type CostDraft = {
  key: PnlInputKey;
  unit: "paise" | "pct";
  value: number;
  from: string;
};

export function scopeName(data: OwnerCostsData, scope: string | null): string {
  if (scope === null) return `All outlets (${data.outlets.length})`;
  return data.outlets.find((outlet) => outlet.id === scope)?.name ?? "Outlet";
}

export function rowText(unit: string, value: number): { amount: string; suffix: string } {
  return unit === "pct"
    ? { amount: pctText(value), suffix: "of sales" }
    : { amount: rupeesText(value), suffix: "a month" };
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric" }).format(
    d,
  );
  const mon = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", month: "short" }).format(
    d,
  );
  return `${day} ${mon.replace(".", "")}`;
}

export function longDate(iso: string): string {
  const d = new Date(iso);
  const year = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
  }).format(d);
  return `${shortDate(iso)} ${year}`;
}

export type HistoryLine = {
  row: OwnerCostRow;
  /** "Now · until a new number starts", "Used Sep – Nov 2026", "Starts Jan 2027", "Replaced on 14 Dec". */
  used: string;
  now: boolean;
};

export type CostRowView = {
  key: PnlInputKey;
  /** The row in force today for this scope (its own rows only). */
  current: OwnerCostRow | null;
  /** This scope's earliest row that starts after today, when none is in force yet. */
  upcoming: OwnerCostRow | null;
  /** Outlet scope with no own row: the All-outlets row that applies. */
  inherited: OwnerCostRow | null;
  /** All-outlets scope: outlets that have their own number for this cost. */
  overrides: number;
  status: ReturnType<typeof costInputStatus>;
  history: HistoryLine[];
  fixed: HistoryLine[];
};

function inForce(
  rows: readonly OwnerCostRow[],
  keys: string[],
  day: string,
  outletId: string | null,
) {
  const found = resolveOwnerInputAcross(costRowsAsInputs(rows), keys, day, outletId);
  if (!found) return null;
  return (
    rows.find(
      (row) =>
        row.key === found.key &&
        row.outletId === found.outletId &&
        row.effectiveFrom === found.effectiveFrom &&
        row.supersededAt === null,
    ) ?? null
  );
}

export function buildRowView(
  data: OwnerCostsData,
  scope: string | null,
  key: PnlInputKey,
  extra: readonly OwnerCostRow[] = [],
): CostRowView {
  const keys = inputKeys(key);
  const rows = [...data.rows, ...extra];
  const own = rows.filter((row) => keys.includes(row.key) && row.outletId === scope);
  const current = inForce(own, keys, data.today, scope);
  const live = own.filter((row) => row.supersededAt === null);
  const later = live
    .filter((row) => row.effectiveFrom > data.today)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const upcoming = current ? null : (later[0] ?? null);
  const wide = rows.filter((row) => keys.includes(row.key) && row.outletId === null);
  const inherited =
    scope !== null && !current && !upcoming ? inForce(wide, keys, data.today, null) : null;
  const outletIds = data.outlets.map((outlet) => outlet.id);
  const overrides =
    scope === null
      ? outletIds.filter((id) =>
          rows.some(
            (row) => keys.includes(row.key) && row.outletId === id && row.supersededAt === null,
          ),
        ).length
      : 0;
  const selected = scope === null ? outletIds : [scope];
  const status = costInputStatus(costRowsAsInputs(rows), key, data.today, selected, outletIds);
  const ascending = [...live].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const history: HistoryLine[] = ascending
    .map((row, index) => {
      const next = ascending[index + 1];
      const start = row.effectiveFrom;
      if (start > data.today) return { row, used: `Starts ${monthLabel(start)}`, now: false };
      if (!next || next.effectiveFrom > data.today) {
        return { row, used: "until a new number starts", now: true };
      }
      const end = addMonths(next.effectiveFrom, -1);
      const endLabel = monthLabel(end);
      const startLabel = monthLabel(start);
      const used =
        end === start
          ? `Used ${startLabel}`
          : start.slice(0, 4) === end.slice(0, 4)
            ? `Used ${startLabel.slice(0, 3)} – ${endLabel}`
            : `Used ${startLabel} – ${endLabel}`;
      return { row, used, now: false };
    })
    .reverse();
  const fixed: HistoryLine[] = own
    .filter((row) => row.supersededAt !== null)
    .sort((a, b) => (b.supersededAt ?? "").localeCompare(a.supersededAt ?? ""))
    .map((row) => ({
      row,
      used: `Replaced on ${shortDate(row.supersededAt ?? row.createdAt)}`,
      now: false,
    }));
  return { key, current, upcoming, inherited, overrides, status, history, fixed };
}

/** Drafts as rows, so the counts can show what saving would add (marked "not saved"). */
export function draftRows(drafts: readonly CostDraft[], scope: string | null): OwnerCostRow[] {
  return drafts.map((draft, index) => {
    const def = costInputDef(draft.key);
    return {
      id: `draft-${index}`,
      outletId: scope,
      key: draft.unit === "pct" ? (def.pctKey ?? def.moneyKey) : def.moneyKey,
      unit: draft.unit,
      value: draft.value,
      effectiveFrom: draft.from,
      createdAt: "9999-12-31T00:00:00.000Z",
      supersededAt: null,
    };
  });
}

export function draftChanges(
  drafts: readonly CostDraft[],
  scope: string | null,
): OwnerCostChange[] {
  return draftRows(drafts, scope).map((row) => ({
    outletId: scope,
    key: row.key as OwnerCostChange["key"],
    unit: row.unit,
    value: row.value,
    effectiveFrom: row.effectiveFrom,
  }));
}

export function progressFor(views: Record<PnlInputKey, CostRowView>) {
  return costProgress(
    Object.fromEntries(COST_INPUTS.map((def) => [def.key, views[def.key].status])) as Record<
      PnlInputKey,
      CostRowView["status"]
    >,
  );
}

const label = (key: PnlInputKey) => costInputDef(key).label;

/** The "Next:" sentence under the progress bar. */
export function nextSentence(progress: ReturnType<typeof costProgress>): string {
  const [gross, pbit, net] = progress.milestones;
  if (!gross || !pbit || !net) return "";
  if (gross.missing.length > 0) {
    return `add ${andList(gross.missing.map(label))}, and Gross profit will show on your P&L.`;
  }
  if (pbit.missing.length > 0) {
    return `add ${andList(pbit.missing.map(label))}, and Profit before interest and tax will show on your P&L. Gross profit is already on your P&L.`;
  }
  if (net.missing.length > 0) {
    return `add ${andList(net.missing.map(label))} to see Net profit. Gross profit and Profit before interest and tax are already on your P&L.`;
  }
  return "";
}

/** The first month every input a line needs is in force from (for "every month from …"). */
function coveredFrom(
  views: Record<PnlInputKey, CostRowView>,
  needs: readonly PnlInputKey[],
): string | null {
  let latest: string | null = null;
  for (const key of needs) {
    const view = views[key];
    const starts = view.history.map((line) => line.row.effectiveFrom).sort();
    const first = starts[0] ?? view.inherited?.effectiveFrom ?? null;
    if (!first) return null;
    if (!latest || first > latest) latest = first;
  }
  return latest;
}

/** "In plain words" under the list, built from the counts. */
export function plainWords(
  progress: ReturnType<typeof costProgress>,
  views: Record<PnlInputKey, CostRowView>,
): string {
  const gross = progress.milestones[0];
  if (!gross) return "";
  if (progress.added === 0) {
    return "Nothing is added yet, so your P&L shows Profit as Not complete. Add Food & packing cost and Dine-in & takeaway sales and Gross profit shows. Add all 6 costs above Loan interest & income tax and Profit before interest and tax shows.";
  }
  const all = progress.added === progress.total;
  const head = all
    ? `With all ${progress.total} added`
    : `With ${progress.added} of ${progress.total} added`;
  const ready = progress.milestones.filter((m) => m.missing.length === 0);
  const lastReady = ready[ready.length - 1];
  if (!lastReady) {
    return `${head}, your P&L still shows Profit as Not complete. Gross profit needs ${andList(gross.missing.map(label))}.`;
  }
  const needs = COST_MILESTONES.find((m) => m.key === lastReady.key)?.needs ?? [];
  const from = coveredFrom(views, needs);
  const when = from ? ` for every month from ${monthLabel(from)}` : "";
  const first = all
    ? `${head}, your P&L shows every profit line${when}.`
    : `${head}, your P&L shows ${andList(ready.map((m) => m.label))}${when}.`;
  const waiting = progress.milestones.find((m) => m.missing.length > 0);
  if (!waiting) return first;
  return `${first} ${waiting.label} waits for ${andList(waiting.missing.map(label))}.`;
}

/** What a save unlocked, for the calm "Saved" line. */
export function unlockedText(
  before: ReturnType<typeof costProgress>,
  after: ReturnType<typeof costProgress>,
): string {
  const now = after.milestones.filter(
    (m, index) => m.missing.length === 0 && (before.milestones[index]?.missing.length ?? 1) > 0,
  );
  if (now.length === 0) return "";
  return `Your P&L now shows ${andList(now.map((m) => m.label))}.`;
}

export { COST_NEXT_ORDER };
