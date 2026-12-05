import { useLingui } from "@lingui/react/macro";
import type { MoneyWentLine } from "@rakazo/contracts";
import { formatRupees } from "./format";

/** Rupees of each ₹100 of sales, to one decimal place. */
export function perHundred(paise: number, basePaise: number): number {
  return Math.round((paise / basePaise) * 1000) / 10;
}

/**
 * Where each ₹100 of sales went, from the payments read's moneyWent lines.
 * Lines without a figure are listed as not known rather than ₹0.
 */
export function MoneyWent({
  title,
  note,
  basePaise,
  lines,
}: {
  title: string;
  /** Why these dates, when they are not the filter's. */
  note?: string;
  /** Sales the lines are measured against. */
  basePaise: number | null;
  lines: readonly MoneyWentLine[];
}) {
  const { t } = useLingui();
  if (basePaise == null || basePaise <= 0) {
    return (
      <section className="owner-card">
        <h3 className="text-body-sm font-medium">{title}</h3>
        {note ? <p className="text-body-sm text-muted-foreground">{note}</p> : null}
        <p className="text-body-sm text-muted-foreground">{t`Not available until a payout file is in.`}</p>
      </section>
    );
  }
  const known = lines.filter((line) => line.paise != null && line.paise !== 0);
  const unknown = lines.filter((line) => line.paise == null);
  const spent = known.reduce((sum, line) => sum + (line.paise ?? 0), 0);
  const kept = perHundred(basePaise - spent, basePaise);
  return (
    <section className="owner-card flex flex-col gap-2" aria-label={title}>
      <h3 className="text-body-sm font-medium">{title}</h3>
      {note ? <p className="text-body-sm text-muted-foreground">{note}</p> : null}
      <div className="owner-stack" aria-hidden="true">
        {known.map((line) => (
          <span
            key={line.id}
            className={`owner-stack-${line.id}`}
            style={{ flexGrow: Math.max(0, line.paise ?? 0) }}
          />
        ))}
        <span className="owner-stack-kept" style={{ flexGrow: Math.max(0, basePaise - spent) }} />
      </div>
      <ul className="flex flex-col gap-1 text-body-sm">
        {known.map((line) => (
          <li key={line.id} className="flex justify-between gap-3" data-line={line.id}>
            <span>{line.label}</span>
            <span className="tabular-nums">
              ₹{perHundred(line.paise ?? 0, basePaise).toFixed(1)}{" "}
              <span className="text-muted-foreground">({formatRupees(line.paise)})</span>
            </span>
          </li>
        ))}
        <li
          className="flex justify-between gap-3 border-t border-border pt-1 font-medium"
          data-line="paid"
        >
          <span>{t`Paid to you (payout, not profit)`}</span>
          <span className="tabular-nums">₹{kept.toFixed(1)}</span>
        </li>
      </ul>
      {unknown.length > 0 ? (
        <p className="text-body-sm text-muted-foreground">
          {t`Not known yet`}: {unknown.map((line) => line.label).join(", ")}
        </p>
      ) : null}
    </section>
  );
}
