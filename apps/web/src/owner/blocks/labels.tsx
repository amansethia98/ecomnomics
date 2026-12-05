import { useLingui } from "@lingui/react/macro";
import type { LabelKind, NamedPlatform } from "./format";
import { shortDay } from "./format";

/**
 * Small quiet tags. Missing says what is missing ("Swiggy 9 Jan missing"):
 * missing is not an error, so it is grey, not red.
 */
export function HealthLabels({
  kinds,
  platforms = [],
  dates = [],
}: {
  kinds: readonly LabelKind[];
  platforms?: readonly NamedPlatform[];
  dates?: readonly string[];
}) {
  const { t } = useLingui();
  if (kinds.length === 0) return null;
  const names = platforms.map((name) => (name === "zomato" ? t`Zomato` : t`Swiggy`)).join(" & ");
  const days =
    dates.length === 0
      ? ""
      : dates.length <= 2
        ? dates.map((date) => shortDay(date)).join(", ")
        : t`${dates.length} days`;
  const subject = [names, days].filter(Boolean).join(" ");
  const text: Record<LabelKind, string> = {
    missing: subject ? t`${subject} missing` : t`Missing`,
    late: names ? t`${names} late` : t`Late`,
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
