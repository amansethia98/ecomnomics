import { useLingui } from "@lingui/react/macro";

/** Typed dates that run backwards: say so plainly and offer last month. Never other figures. */
export function BadRangeView({ onReset }: { onReset: () => void }) {
  const { t } = useLingui();
  return (
    <div className="p-8 text-body" data-testid="owner-bad-range" role="alert">
      <p>{t`The end date is before the start date. Choose dates where the end is the same day or later.`}</p>
      <button type="button" className="btn mt-3" onClick={onReset}>
        {t`Show last month`}
      </button>
    </div>
  );
}
