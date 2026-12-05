import { useLingui } from "@lingui/react/macro";

/**
 * A platform the restaurant sells on, by its id ("zomato", "swiggy", and later
 * "ondc", "magicpin" or any other). The blocks never assume a fixed list: they
 * take the restaurant's linked platforms and draw one of each, in that order.
 */
export type NamedPlatform = string;
/** "all" is every linked platform together. */
export type BlockPlatform = "all" | NamedPlatform;

export function isNamedPlatform(value: string | null | undefined): value is NamedPlatform {
  return value != null && value !== "" && value !== "all";
}

/**
 * Colour of a platform: the two big ones keep their own brand colour; any other
 * takes the next colour of a neutral set, by its place in the linked list, so
 * three or six platforms still each get their own.
 */
export type PlatformTone = "zomato" | "swiggy" | "p3" | "p4" | "p5" | "p6";
const BRAND_TONES = new Set(["zomato", "swiggy"]);
const EXTRA_TONES = ["p3", "p4", "p5", "p6"] as const;

export function platformTone(
  id: NamedPlatform,
  platforms: readonly NamedPlatform[] = [],
): PlatformTone {
  if (BRAND_TONES.has(id)) return id as PlatformTone;
  const others = platforms.filter((name) => !BRAND_TONES.has(name));
  const index = Math.max(0, others.indexOf(id));
  return EXTRA_TONES[index % EXTRA_TONES.length] ?? "p3";
}

/** "owner-dot-zomato", or "owner-dot-tone owner-tone-p3" for any other platform. */
export function toneClass(
  prefix: string,
  id: NamedPlatform,
  platforms?: readonly NamedPlatform[],
): string {
  const tone = platformTone(id, platforms);
  return tone === "zomato" || tone === "swiggy"
    ? `${prefix}-${tone}`
    : `${prefix}-tone owner-tone-${tone}`;
}

const SHORT_UPPER = /^[a-z]{2,4}$/;

/** The name a person reads; an unknown id is shown tidied ("magicpin" → "Magicpin", "ondc" → "ONDC"). */
export function usePlatformName(): (id: NamedPlatform) => string {
  const { t } = useLingui();
  const known: Record<string, string> = {
    zomato: t`Zomato`,
    swiggy: t`Swiggy`,
    ondc: t`ONDC`,
    magicpin: t`Magicpin`,
  };
  return (id) => known[id] ?? tidyName(id);
}

export function tidyName(id: string): string {
  if (SHORT_UPPER.test(id)) return id.toUpperCase();
  return id
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** A record keyed by platform, built from the linked list (never from a fixed pair). */
export function byPlatform<T>(
  platforms: readonly NamedPlatform[],
  make: (name: NamedPlatform) => T,
): Partial<Record<NamedPlatform, T>> {
  return Object.fromEntries(platforms.map((name) => [name, make(name)]));
}
