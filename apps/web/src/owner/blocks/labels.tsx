import { useLingui } from "@lingui/react/macro";
import type { LabelKind } from "./format";

/** Small status tags: Missing, Late, Updating, Zomato only, Part week. */
export function HealthLabels({ kinds }: { kinds: readonly LabelKind[] }) {
  const { t } = useLingui();
  if (kinds.length === 0) return null;
  const text: Record<LabelKind, string> = {
    missing: t`Missing`,
    late: t`Late`,
    updating: t`Updating`,
    not_available: t`Not available`,
    zomato_only: t`Zomato only`,
    swiggy_only: t`Swiggy only`,
    partial_week: t`Part week`,
  };
  return (
    <span className="inline-flex flex-wrap gap-1">
      {kinds.map((kind) => (
        <span key={kind} className={`owner-tag owner-tag-${kind}`} data-label={kind}>
          {text[kind]}
        </span>
      ))}
    </span>
  );
}
