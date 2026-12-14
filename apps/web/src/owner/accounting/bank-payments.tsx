import type { AccountingBlock } from "@rakazo/contracts";
import { formatOwnerDateRange } from "@rakazo/contracts";
import { payoutRupees } from "../blocks/payout-estimate";
import { InfoTooltip } from "../overview/info-tooltip";
import { bankCheck, bankSummary, shortDay } from "./accounting-model";

/**
 * Money paid into your bank inside the range, by the day it arrived, so it can be matched to the
 * bank statement. On a phone each payment is a two-line row (see accounting.css).
 */
export function BankPayments({
  block,
  rangeName,
  multiOutlet,
}: {
  block: AccountingBlock;
  rangeName: string;
  multiOutlet: boolean;
}) {
  const summary = bankSummary(block);
  const span = block.paymentOrderSpan;
  // An app with no payment in these dates, whose payout files stop before the range ends.
  const stops = (block.payoutStops ?? []).filter(
    (stop) =>
      stop.ordersTo < block.toInclusive &&
      !block.payments.some((payment) => payment.app === stop.app),
  );
  return (
    <div className="panel bankp" data-testid="acct-bank">
      <div className="ph">
        <div>
          <div className="pt">
            Money paid into your bank in {rangeName}
            <InfoTooltip label="Money paid into your bank" className="i week-i">
              Each payment the apps sent in these dates, with the orders it was for. Check compares
              the amount with those orders minus their ad charge.
            </InfoTooltip>
          </div>
          <div className="ps">
            By the day the money arrived, so you can match it to your bank statement.
            {span
              ? ` These payments are for orders from ${formatOwnerDateRange(span.from, span.toInclusive, "never")}, so they are not the same days as above.`
              : ""}
          </div>
        </div>
      </div>
      {stops.length > 0 ? (
        <p className="bank-note" data-testid="acct-bank-stops">
          {stops
            .map(
              (stop) =>
                `${stop.app === "zomato" ? "Zomato" : "Swiggy"} payouts stop at ${shortDay(stop.ordersTo)}, so its newer payments aren't in this list yet.`,
            )
            .join(" ")}
        </p>
      ) : null}
      {block.payments.length === 0 ? (
        <p className="bank-sum" data-testid="acct-bank-none">
          No payments reached your bank in these dates.
        </p>
      ) : (
        <>
          <div className="bank-sum" data-testid="acct-bank-sum">
            {summary.map((item, index) => (
              <span key={item.app}>
                {index > 0 ? " · " : ""}
                {item.app} <b>{payoutRupees(item.paise)}</b> {item.text}
              </span>
            ))}
          </div>
          <div className="tblwrap">
            <table className="tbl bank">
              <thead>
                <tr>
                  <th>Paid on</th>
                  <th>App</th>
                  <th>For orders of</th>
                  <th className="num">Amount</th>
                  <th className="chk">Check</th>
                </tr>
              </thead>
              <tbody>
                {block.payments.map((payment) => {
                  const zomato = payment.app === "zomato";
                  const check = bankCheck(payment);
                  return (
                    <tr
                      key={`${payment.app}-${payment.outletId}-${payment.paidOn}-${payment.from}`}
                      data-check={payment.check}
                    >
                      <td>{shortDay(payment.paidOn)}</td>
                      <td>
                        <span className={zomato ? "pill pz" : "pill ps2"}>
                          <span className="lg">{zomato ? "Z" : "S"}</span>
                          {zomato ? "Zomato" : "Swiggy"}
                        </span>
                        {multiOutlet ? (
                          <small className="bank-outlet">{payment.outletName}</small>
                        ) : null}
                      </td>
                      <td>{formatOwnerDateRange(payment.from, payment.toInclusive, "never")}</td>
                      <td className="num">
                        <b>{payoutRupees(payment.shownPaise)}</b>
                        {payment.paidPaise == null ? (
                          <small>worked out from the orders</small>
                        ) : null}
                      </td>
                      <td className="chk">
                        <span className={check.tone}>{check.text}</span>
                        {payment.check === "gap" ? (
                          <InfoTooltip label="Not explained" className="i week-i">
                            {`The payment is ${payoutRupees(payment.paidPaise)}, but these orders minus their ad charge come to ${payoutRupees(payment.workedPaise)}. The payout file doesn't say why. Often the app takes part of an ad charge in a later week. Ask the app if it doesn't even out.`}
                          </InfoTooltip>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
