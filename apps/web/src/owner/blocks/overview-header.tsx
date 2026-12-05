import { useLingui } from "@lingui/react/macro";
import { addIsoDays } from "@rakazo/contracts";
import { CalendarDays, History } from "lucide-react";
import { shortDay } from "./format";
import type { ScopeOutlet } from "./scope";
import { OutletScope } from "./scope";

/**
 * The strip under a screen's title: how fresh the data is, the period shown,
 * and the period it is compared with. Dates are civil days; `to` is exclusive.
 */
export function OverviewHeader({
  dataUpTo,
  periodName,
  from,
  to,
  compare,
  outlets,
  pickedOutlets = [],
  loading = false,
}: {
  /** Last day with complete figures. */
  dataUpTo?: string | null;
  periodName: string;
  from: string;
  to: string;
  compare?: { name: string; from: string; to: string } | null;
  /** Every outlet, for the scope of the figures; hidden with one outlet. */
  outlets?: readonly ScopeOutlet[];
  /** Picked outlet ids; empty is every outlet. */
  pickedOutlets?: readonly string[];
  /** The numbers are still loading: the same lines, with placeholders for the dates. */
  loading?: boolean;
}) {
  const { t } = useLingui();
  const range = (start: string, end: string) =>
    loading || !start || !end ? (
      <span className="owner-skel owner-header-bone" aria-hidden="true" />
    ) : (
      `${shortDay(start)} – ${shortDay(addIsoDays(end, -1))}`
    );
  return (
    <ul
      className="owner-overview-line pt-1 text-body-sm"
      aria-busy={loading || undefined}
      aria-label={t`Period`}
      data-testid="overview-header"
    >
      {outlets && outlets.length > 1 ? (
        <li data-part="scope" className="min-w-0">
          <OutletScope outlets={outlets} picked={pickedOutlets} />
        </li>
      ) : null}
      {dataUpTo || loading ? (
        <li data-part="updated">
          <span className="text-muted-foreground">{t`Data up to`}</span>{" "}
          {dataUpTo ? (
            <span className="font-medium">{shortDay(dataUpTo)}</span>
          ) : (
            <span className="owner-skel owner-header-bone" aria-hidden="true" />
          )}
        </li>
      ) : null}
      <li data-part="period">
        <CalendarDays aria-hidden="true" className="mr-1.5 inline size-4 text-muted-foreground" />
        <span className="font-medium">{periodName}</span>{" "}
        <span className="text-muted-foreground">{range(from, to)}</span>
      </li>
      {compare ? (
        <li data-part="compare">
          <History aria-hidden="true" className="mr-1.5 inline size-4 text-muted-foreground" />
          <span className="text-muted-foreground">{compare.name}</span>{" "}
          <span className="text-muted-foreground">{range(compare.from, compare.to)}</span>
        </li>
      ) : null}
    </ul>
  );
}
