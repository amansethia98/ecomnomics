/**
 * The dev and snapshot-preview pages (/owner-pnl, /owner-costs, …) are chosen from
 * window.location.pathname outside the router, so a link between two of them has to load the
 * page instead of only changing the address. Real owner routes stay in-app links.
 */
export function loadsPreviewPage(to: string): boolean {
  return /^\/owner-[a-z-]+(?:[?#]|$)/.test(to);
}
