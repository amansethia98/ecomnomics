import { useLingui } from "@lingui/react/macro";

export type SplitBarPart = { key: string; label: string; color: string; paise: number };

/**
 * One app's charges split as a bar: each part's width is its share of the charges (a part under
 * 0.5% still gets a 3px sliver). With no split (a part is Not in yet) it is a hatched strip with
 * "Split not in yet" under it. Reused by Charges, later Discounts, Refunds and Ads.
 */
export function SplitBar({
  parts,
  highlight = null,
}: {
  /** Null: the split isn't in yet. */
  parts: readonly SplitBarPart[] | null;
  highlight?: string | null;
}) {
  const { t } = useLingui();
  if (!parts) {
    return (
      <>
        <div className="ch-bar none" data-testid="split-bar" data-split="none" aria-hidden="true" />
        <div className="ch-split-nyi">{t`Split not in yet`}</div>
      </>
    );
  }
  const total = parts.reduce((sum, part) => sum + Math.max(0, part.paise), 0);
  return (
    <div
      className={highlight ? "ch-bar lit" : "ch-bar"}
      data-testid="split-bar"
      role="img"
      aria-label={parts
        .map(
          (part) =>
            part.label +
            " " +
            (total > 0 ? Math.round((Math.max(0, part.paise) / total) * 100) : 0) +
            "%",
        )
        .join(", ")}
    >
      {parts.map((part) => (
        <i
          key={part.key}
          data-part={part.key}
          className={highlight === part.key ? "on" : undefined}
          style={{
            width: (total > 0 ? (Math.max(0, part.paise) / total) * 100 : 0) + "%",
            background: part.color,
          }}
        />
      ))}
    </div>
  );
}
