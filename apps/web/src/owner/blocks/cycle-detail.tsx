import { useLingui } from "@lingui/react/macro";
import type { ChargesCycle } from "@rakazo/contracts";
import { formatOwnerDateRange } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { useEffect, useId, useRef } from "react";
import { AppPill, CycleStatus, cycleDates, pctText } from "./cycle-table";
import { payoutRupees } from "./payout-estimate";

/**
 * Every line of one payout cycle: a glass panel from the right on desktop (380px, scrolls
 * inside), a bottom sheet to 85% height on a phone. Closes on ✕, Escape or a tap outside; the
 * page returns focus to the row that opened it. Bank references show their last 4 only; no
 * customer names or order ids.
 */
export function CycleDetail({
  cycle,
  multiOutlet,
  narrow,
  onClose,
}: {
  cycle: ChargesCycle;
  multiOutlet: boolean;
  narrow: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      // Keep Tab inside the panel while it is open.
      if (event.key !== "Tab" || !panelRef.current) return;
      const items = [
        ...panelRef.current.querySelectorAll<HTMLElement>("button, [href], [tabindex='0']"),
      ];
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const minus = (paise: number) =>
    paise === 0 ? payoutRupees(0) : "−" + payoutRupees(Math.abs(paise));
  const paidDate = cycle.settlementDate
    ? formatOwnerDateRange(cycle.settlementDate, cycle.settlementDate, "never")
    : null;
  // A pending cycle with no ad line yet: its net payout is after the worked-out ad charge (the
  // payout estimate's figure), marked ≈ Estimated; with no estimate it is Not in yet, never the
  // amount before ads. Due isn't known until the ad line is in, as on the Payouts due row.
  const adPending = cycle.status === "pending" && Boolean(cycle.adLineMissing);
  const estimatedNet =
    adPending && cycle.estimatedAdsPaise != null
      ? cycle.netPayoutPaise - cycle.estimatedAdsPaise
      : null;
  const lines: { key: string; label: string; value: ReactNode; kind?: "sum" | "info" | "dim" }[] = [
    { key: "order_value", label: t`Order value`, value: payoutRupees(cycle.orderValuePaise) },
    { key: "discounts", label: t`Discounts`, value: minus(cycle.discountsPaise) },
    { key: "commission", label: t`Commission`, value: minus(cycle.commissionPaise) },
    { key: "fees", label: t`Fees`, value: minus(cycle.feesPaise) },
    { key: "taxes", label: t`Tax on Fees`, value: minus(cycle.taxesPaise) },
    { key: "tds", label: t`TDS`, value: minus(cycle.tdsPaise) },
    { key: "tcs", label: t`TCS`, value: minus(cycle.tcsPaise) },
    {
      key: "charges",
      label: t`= Platform charges`,
      value:
        payoutRupees(cycle.chargesPaise) +
        " · " +
        pctText(cycle.chargesPaise, cycle.orderValuePaise),
      kind: "sum",
    },
    {
      key: "gst",
      label: t`GST collected from customers (not a charge)`,
      value: payoutRupees(cycle.gstCollectedPaise),
      kind: "info",
    },
    { key: "refunds", label: t`Complaint refunds`, value: minus(cycle.refundsPaise) },
    ...(cycle.adsPaise == null
      ? [{ key: "ads", label: t`Ads taken`, value: t`Not in file yet`, kind: "dim" as const }]
      : cycle.adLines.map((line, index) => ({
          key: "ad-" + index,
          label: t`Ads taken · ${line.label}`,
          value: minus(line.paise),
        }))),
    adPending
      ? estimatedNet != null
        ? {
            key: "net",
            label: t`Net payout`,
            kind: "sum",
            value: (
              <>
                {"≈" + payoutRupees(estimatedNet)} <span className="est-tag">{t`≈ Estimated`}</span>
              </>
            ),
          }
        : { key: "net", label: t`Net payout`, value: t`Not in yet`, kind: "dim" }
      : {
          key: "net",
          label: t`Net payout`,
          value: payoutRupees(cycle.netPayoutPaise),
          kind: "sum",
        },
    {
      key: "paid",
      label:
        cycle.status === "pending"
          ? t`Due`
          : paidDate
            ? t`Paid to bank ${paidDate}`
            : t`Paid to bank`,
      value:
        cycle.status === "pending"
          ? adPending
            ? t`Not in file yet`
            : payoutRupees(cycle.duePaise)
          : cycle.paidPaise != null
            ? payoutRupees(cycle.paidPaise) + (cycle.refLast4 ? " · ref ••" + cycle.refLast4 : "")
            : t`No amount in file`,
    },
    {
      key: "orders",
      label: t`Orders`,
      value: t`${cycle.delivered} delivered · ${cycle.cancelled} cancelled`,
      kind: "info",
    },
  ];
  return (
    <div className="cyd-wrap" data-testid="cycle-detail-wrap">
      <button
        type="button"
        className="cyd-back"
        aria-label={t`Close`}
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className={narrow ? "cyd sheet" : "cyd side"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="cycle-detail"
        data-cycle={cycle.id}
      >
        <div className="cyd-hd">
          <div>
            <div className="cyd-app">
              <AppPill app={cycle.app} />
              <CycleStatus cycle={cycle} />
            </div>
            <h2 id={titleId} className="cyd-title">
              {cycleDates(cycle.from, cycle.toInclusive)}
            </h2>
            {multiOutlet ? <div className="cyd-outlet">{cycle.outletName}</div> : null}
          </div>
          <button
            ref={closeRef}
            type="button"
            className="cyd-x"
            aria-label={t`Close`}
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        <dl className="cyd-lines">
          {lines.map((line) => (
            <div
              key={line.key}
              className={"cyd-line" + (line.kind ? " " + line.kind : "")}
              data-line={line.key}
            >
              <dt>{line.label}</dt>
              <dd>{line.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
