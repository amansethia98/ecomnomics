/**
 * The dev and snapshot-preview pages (/owner-pnl, /owner-costs, …) are chosen from
 * window.location.pathname outside the router, so a link between two of them has to load the
 * page instead of only changing the address. Real owner routes stay in-app links.
 */
export function loadsPreviewPage(to: string): boolean {
  return /^\/owner-[a-z-]+(?:[?#]|$)/.test(to);
}

/** The costs address with the row to open: ".../settings/costs?readonly=1" becomes "...&focus=rent". */
export function costsLinkFor(link: string, row: string): string {
  const hash = link.indexOf("#");
  const base = hash >= 0 ? link.slice(0, hash) : link;
  return `${base}${base.includes("?") ? "&" : "?"}focus=${encodeURIComponent(row)}`;
}
