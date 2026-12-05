import { useLingui } from "@lingui/react/macro";
import { Segmented } from "./filter-bar";

export type BlockView = "table" | "charts";

export function ViewSwitch({
  value,
  onChange,
}: {
  value: BlockView;
  onChange: (next: BlockView) => void;
}) {
  const { t } = useLingui();
  return (
    <Segmented
      label={t`Show as`}
      options={[
        { id: "table", label: t`Table` },
        { id: "charts", label: t`Charts` },
      ]}
      value={value}
      onChange={onChange}
    />
  );
}
