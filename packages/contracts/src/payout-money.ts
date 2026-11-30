/** Integer paise from a money cell. Half a paise rounds away from zero. */
export function rupeesToPaise(input: unknown): number | null {
  const text = moneyText(input);
  if (text == null) return null;
  let body = text;
  let negative = false;
  if (body.startsWith("(") && body.endsWith(")")) {
    negative = true;
    body = body.slice(1, -1);
  }
  if (body.startsWith("+")) body = body.slice(1);
  if (body.startsWith("-")) {
    negative = !negative;
    body = body.slice(1);
  }
  if (!/^\d+(\.\d+)?$/.test(body)) return null;
  const [whole, frac = ""] = body.split(".");
  const numerator = BigInt(whole + frac) * 100n;
  const denom = 10n ** BigInt(frac.length);
  const towardZero = numerator / denom;
  const remainder = numerator % denom;
  const paise = remainder * 2n >= denom ? towardZero + 1n : towardZero;
  const signed = negative ? -paise : paise;
  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < BigInt(-Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  return Number(signed);
}

/** A discount cell may be negative or wrapped in parentheses. The cost is its size. */
export function discountPaise(input: unknown): number {
  const parsed = rupeesToPaise(input);
  return parsed == null ? 0 : Math.abs(parsed);
}

/** 1 rupee in these units. Sum first, then round once to paise. */
const RUPEE_SCALE = 8;
const RUPEE_UNITS_PER_RUPEE = 10n ** BigInt(RUPEE_SCALE);
const RUPEE_UNITS_PER_PAISE = RUPEE_UNITS_PER_RUPEE / 100n;

/** Fixed-scale rupees (10^-8) from a money cell, with no paise rounding. */
export function rupeesToScaled(input: unknown): bigint | null {
  const text = moneyText(input);
  if (text == null) return null;
  let body = text;
  let negative = false;
  if (body.startsWith("(") && body.endsWith(")")) {
    negative = true;
    body = body.slice(1, -1);
  }
  if (body.startsWith("+")) body = body.slice(1);
  if (body.startsWith("-")) {
    negative = !negative;
    body = body.slice(1);
  }
  if (!/^\d+(\.\d+)?$/.test(body)) return null;
  const [whole = "0", frac = ""] = body.split(".");
  const padded = (frac + "0".repeat(RUPEE_SCALE)).slice(0, RUPEE_SCALE);
  const units = BigInt(whole) * RUPEE_UNITS_PER_RUPEE + BigInt(padded || "0");
  return negative ? -units : units;
}

/** Round summed scaled rupees to paise, half away from zero. */
export function scaledRupeesToPaise(units: bigint): number {
  const towardZero = units / RUPEE_UNITS_PER_PAISE;
  const remainder = units % RUPEE_UNITS_PER_PAISE;
  const absRemainder = remainder < 0n ? -remainder : remainder;
  const step = remainder < 0n ? -1n : 1n;
  const paise = absRemainder * 2n >= RUPEE_UNITS_PER_PAISE ? towardZero + step : towardZero;
  if (paise > BigInt(Number.MAX_SAFE_INTEGER) || paise < BigInt(-Number.MAX_SAFE_INTEGER)) {
    return 0;
  }
  return Number(paise);
}

export function costPaise(input: unknown): number {
  const parsed = rupeesToPaise(input);
  return parsed == null ? 0 : Math.abs(parsed);
}

export function signedPaise(input: unknown): number {
  return rupeesToPaise(input) ?? 0;
}

function moneyText(input: unknown): string | null {
  if (input == null) return null;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    return input.toString();
  }
  const text = String(input).replace(/₹/g, "").replace(/,/g, "").replace(/\s+/g, "").trim();
  if (!text || text === "-" || text === "#REF!" || text.toLowerCase() === "na") return null;
  return text;
}
