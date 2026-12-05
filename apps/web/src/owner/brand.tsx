import { useLingui } from "@lingui/react/macro";

/**
 * The Ecomnomics mark (a traced vector of the brand logo, in apps/web/public/brand).
 * Brand spots only: the sidebar top, the phone header, the favicon. Never inside a
 * data area, and its orange is not a theme token (it sits close to Swiggy's).
 */
export function BrandMark({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <img
      src="/brand/ecomnomics-logo.svg"
      alt=""
      aria-hidden="true"
      width={size}
      height={Math.round(size * (161 / 179))}
      decoding="async"
      className={`shrink-0 select-none ${className}`}
      data-testid="brand-mark"
    />
  );
}

/** The mark and the wordmark, as at the top of the sidebar. */
export function BrandLockup({ className = "" }: { className?: string }) {
  const { t } = useLingui();
  return (
    <p className={`flex items-center gap-2.5 px-2 py-3 ${className}`} data-testid="brand-lockup">
      <BrandMark size={30} />
      <span className="owner-wordmark">{t`Ecomnomics`}</span>
    </p>
  );
}
