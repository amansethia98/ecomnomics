/**
 * Last four characters of a bank payment reference.
 * Never returns a full UTR. Rejects page words such as "down" (the last four of "Breakdown").
 */
const PAGE_WORDS = new Set([
  "down",
  "load",
  "paid",
  "pend",
  "sent",
  "mail",
  "port",
  "break",
  "download",
  "breakdown",
  "dropdown",
  "markdown",
  "shutdown",
  "pending",
  "settled",
  "success",
  "processing",
  "unsettled",
  "estimated",
  "partial",
  "cancelled",
  "delivered",
  "rejected",
  "unknown",
  "payout",
  "status",
]);

export function utrLast4(value: string): string | null {
  const tokens = value.match(/[A-Za-z0-9]{4,}/g) ?? [];
  for (const token of [...tokens].reverse()) {
    const part = last4FromToken(token);
    if (part) return part;
  }
  return last4FromToken(value.replace(/[^A-Za-z0-9]/g, ""));
}

function last4FromToken(token: string): string | null {
  if (token.length < 4) return null;
  if (PAGE_WORDS.has(token.toLowerCase())) return null;
  // Bank references contain at least one digit; page labels usually do not.
  if (!/\d/.test(token)) return null;
  const part = token.slice(-4);
  if (PAGE_WORDS.has(part.toLowerCase())) return null;
  if (!/^[A-Za-z0-9]{4}$/.test(part)) return null;
  return part;
}
