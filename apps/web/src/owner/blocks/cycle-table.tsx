import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ChargesCycle, ChargesMissingCycle } from "@rakazo/contracts";
import { chargesPct, formatOwnerDateRange } from "@rakazo/contracts";
import { useState } from "react";
import { payoutRupees } from "./payout-estimate";

const APP_NAME = { zomato: "Zomato", swiggy: "Swiggy" } as const;
/** Rows shown before "Show all", and the page size inside the list. */
const FIRST_ROWS = 5;
const PAGE_ROWS = 25;

/** "23–29 Nov" in one month, "30 Nov – 6 Dec" across two. */
export function cycleDates(from: string, toInclusive: string): string {
  return formatOwnerDateRange(from, toInclusive, "never").replace(/^(\d+) – (\d+ \S+)$/, "$1–$2");
}

export function pctText(part: number, orderValue: number): string {
  const pct = chargesPct(part, orderValue);
  return pct == null ? "—" : pct.toFixed(1) + "%";
}

export function AppPill({ app }: { app: "zomato" | "swiggy" }) {
  return (
    <span className={app === "zomato" ? "pill pz" : "pill ps2"}>
      <span className="lg">{app === "zomato" ? "Z" : "S"}</span>
      {APP_NAME[app]}
    </span>
  );
}

export function CycleStatus({ cycle }: { cycle: ChargesCycle }) {
  const { t } = useLingui();
  if (cycle.status === "paid") {
    const date = cycle.settlementDate
      ? formatOwnerDateRange(cycle.settlementDate, cycle.settlementDate, "never")
      : "";
    return <span className="st ok">{date ? t`Paid ${date}` : t`Paid`}</span>;
  }
  if (cycle.status === "pending") return <span className="st pe">{t`Pending`}</span>;
  return <span className="st na">{t`Settled · no amount in file`}</span>;
}

/**
 * The payout cycles in the range: a table on desktop, stacked rows on a phone. Each row is a
 * button that opens the cycle's detail. 5 rows, then "Show all (N)" in place, paged by 25.
 * An Outlet column (phone: name under the dates) appears at 2+ outlets.
 */
export function CycleTable({
  cycles,
  notInYet,
  multiOutlet,
  narrow,
  onOpen,
}: {
  cycles: readonly ChargesCycle[];
  notInYet: readonly ChargesMissingCycle[];
  multiOutlet: boolean;
  narrow: boolean;
  onOpen: (id: string, opener: HTMLElement) => void;
}) {
  const { t } = useLingui();
  const [shown, setShown] = useState(FIRST_ROWS);
  const rows = cycles.slice(0, shown);
  const more = cycles.length - rows.length;
  const paidOrDue = (cycle: ChargesCycle) =>
    cycle.status === "pending" && cycle.adLineMissing ? (
      // Same as the Payouts due row: the amount due isn't known until the ad line is in.
      <span className="dim" data-ad-line="missing">
        {t`Not in file yet`}
      </span>
    ) : cycle.status === "pending" && cycle.duePaise != null ? (
      <>
        {payoutRupees(cycle.duePaise)}{" "}
        <span className="est-tag" style={{ marginLeft: 4 }}>
          {t`Due`}
        </span>
      </>
    ) : cycle.paidPaise != null ? (
      payoutRupees(cycle.paidPaise)
    ) : (
      <span className="dim">—</span>
    );
  const missing = notInYet
    .map(
      (item) =>
        APP_NAME[item.app] +
        " " +
        cycleDates(item.from, item.toInclusive) +
        (multiOutlet ? " (" + item.outletName + ")" : ""),
    )
    .join(" · ");
  return (
    <div data-testid="charges-cycles">
      {cycles.length === 0 ? (
        <p className="ch-note">{t`No payout cycle with figures in these dates yet.`}</p>
      ) : narrow ? (
        <div className="cyl">
          {rows.map((cycle) => (
            <button
              key={cycle.id}
              type="button"
              className="cy"
              data-cycle={cycle.id}
              onClick={(event) => onOpen(cycle.id, event.currentTarget)}
            >
              <span className="a">
                <span className="cy-id">
                  <AppPill app={cycle.app} />
                  <b>{cycleDates(cycle.from, cycle.toInclusive)}</b>
                </span>
                <CycleStatus cycle={cycle} />
              </span>
              {multiOutlet ? <span className="cy-outlet">{cycle.outletName}</span> : null}
              <span className="b">
                <span>
                  {t`Order value`}
                  <b>{payoutRupees(cycle.orderValuePaise)}</b>
                </span>
                <span>
                  {t`Charges`}
                  <b>{payoutRupees(cycle.chargesPaise)}</b>
                </span>
                <span>
                  {t`Charges %`}
                  <b>{pctText(cycle.chargesPaise, cycle.orderValuePaise)}</b>
                </span>
                <span>
                  {cycle.status === "pending" ? t`Due` : t`Paid`}
                  <b>
                    {cycle.status === "pending"
                      ? cycle.adLineMissing
                        ? t`Not in file yet`
                        : payoutRupees(cycle.duePaise)
                      : cycle.paidPaise != null
                        ? payoutRupees(cycle.paidPaise)
                        : "—"}
                  </b>
                </span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <table className="tbl l2 cyt">
          <thead>
            <tr>
              <th>{t`Cycle`}</th>
              {multiOutlet ? <th>{t`Outlet`}</th> : null}
              <th>{t`App`}</th>
              <th>{t`Order value`}</th>
              <th>{t`Charges`}</th>
              <th>{t`Charges %`}</th>
              <th>{t`Ads`}</th>
              <th>{t`Paid / due`}</th>
              <th>{t`Status`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((cycle) => (
              <tr
                key={cycle.id}
                data-cycle={cycle.id}
                onClick={(event) => {
                  const button = event.currentTarget.querySelector("button");
                  if (button) onOpen(cycle.id, button);
                }}
              >
                <td>
                  <button
                    type="button"
                    className="cyt-hit"
                    aria-label={t`Open ${APP_NAME[cycle.app]} ${cycleDates(cycle.from, cycle.toInclusive)}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(cycle.id, event.currentTarget);
                    }}
                  >
                    {cycleDates(cycle.from, cycle.toInclusive)}
                  </button>
                </td>
                {multiOutlet ? <td className="cyt-outlet">{cycle.outletName}</td> : null}
                <td>
                  <AppPill app={cycle.app} />
                </td>
                <td>{payoutRupees(cycle.orderValuePaise)}</td>
                <td>{payoutRupees(cycle.chargesPaise)}</td>
                <td>{pctText(cycle.chargesPaise, cycle.orderValuePaise)}</td>
                <td>
                  {cycle.adsPaise == null ? (
                    <span className="dim" data-ad-line="missing">
                      {t`Not in file yet`}
                    </span>
                  ) : (
                    payoutRupees(cycle.adsPaise)
                  )}
                </td>
                <td>{paidOrDue(cycle)}</td>
                <td>
                  <CycleStatus cycle={cycle} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {more > 0 ? (
        <button
          type="button"
          className="ch-more"
          onClick={() =>
            setShown((count) => (count === FIRST_ROWS ? PAGE_ROWS : count + PAGE_ROWS))
          }
        >
          {shown === FIRST_ROWS
            ? t`Show all (${cycles.length})`
            : t`${plural(Math.min(more, PAGE_ROWS), { one: "Show # more", other: "Show # more" })}`}
        </button>
      ) : null}
      {missing ? (
        <p className="ch-note" data-testid="charges-not-in-yet">
          <b>{t`Not in yet:`}</b> {missing}
        </p>
      ) : null}
    </div>
  );
}
