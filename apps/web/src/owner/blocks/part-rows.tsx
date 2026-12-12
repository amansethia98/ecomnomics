import { InfoTooltip } from "../overview/info-tooltip";
import type { PayoutFace } from "./payout-estimate";

export type PartRow = {
  key: string;
  label: string;
  color: string;
  /** The (i) text. */
  info: string;
  face: PayoutFace;
  /** Share of order value ("17.9%"), or "—" when the value isn't shown. */
  share: string;
};

/**
 * Rows of parts in a fixed order: label with (i), value, share, and the reserved estimate line
 * ("≈ Estimated" tag, or "Estimated ≈ ₹X" when the part fails). Tapping a label highlights the
 * part (read-only, no navigation).
 */
export function PartRows({
  rows,
  active,
  onActive,
}: {
  rows: readonly PartRow[];
  active?: string | null;
  onActive?: (key: string | null) => void;
}) {
  const anySecond = rows.some((row) => Boolean(row.face.second));
  return (
    <div className="ch-rows">
      {/* The estimate line is kept for every row while any row has one, and dropped when none does. */}
      {rows.map((row) => {
        const nyi = row.face.main === "Not in yet";
        const on = active === row.key;
        return (
          <div
            key={row.key}
            className={on ? "ch-row on" : "ch-row"}
            data-part-row={row.key}
            data-estimate={row.face.second?.kind ?? "none"}
          >
            <span className="l">
              <button
                type="button"
                className="ch-row-hit"
                aria-pressed={on}
                onClick={() => onActive?.(on ? null : row.key)}
              >
                <i className="sw" style={{ background: row.color }} aria-hidden="true" />
                {row.label}
              </button>
              <InfoTooltip label={row.label} className="i week-i">
                {row.info}
              </InfoTooltip>
            </span>
            <span className={nyi ? "v nyi" : "v"}>{row.face.main}</span>
            <span className="p">{nyi ? "—" : row.share}</span>
            {anySecond ? (
              <span className="e">
                {row.face.second?.kind === "tag" ? (
                  <span className="est-tag">{row.face.second.text}</span>
                ) : row.face.second ? (
                  row.face.second.text
                ) : null}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
