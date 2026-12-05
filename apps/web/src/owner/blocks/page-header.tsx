import type { ReactNode } from "react";

/**
 * Shared page header for Overview and later owner pages. The subtitle never
 * includes outlet scope — that belongs on the outlet picker button only.
 */
export function OwnerPageHeader({
  title,
  subtitle = "Business performance overview",
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className="hd" data-testid="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle ? (
          <div className="subt" data-testid="page-subtitle">
            {subtitle}
          </div>
        ) : null}
      </div>
      {children ? <div className="hd-tools">{children}</div> : null}
    </div>
  );
}
