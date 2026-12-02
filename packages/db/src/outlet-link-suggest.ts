/**
 * Suggest a Swiggy–Zomato pair for the same place.
 *
 * Linking itself is always id-keyed and always confirmed by an admin; this
 * module never writes a link. Area and name text are not hard signals: the
 * same outlet can be named after different areas on the two platforms.
 *
 * Which hard-signal fields each platform actually exposes is still pending a
 * live check. Missing fields must degrade gracefully.
 */

export const DISTANCE_AGREE_METERS = 300;

export const HARD_SIGNAL_ORDER = ["fssai", "pincode", "distance", "phone"] as const;

export type HardSignalName = (typeof HARD_SIGNAL_ORDER)[number];

export type SignalJudgement = "agree" | "disagree" | "missing";

export type OutletLinkSignals = {
  platformId: string;
  name?: string | null;
  area?: string | null;
  fssai?: string | null;
  pincode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
};

export type SuggestedOutletLink = {
  zomatoPlatformId: string;
  swiggyPlatformId: string;
  agreed: HardSignalName[];
  evidence: Partial<Record<HardSignalName, string>>;
};

export function normalizeFssai(value: string | null | undefined): string | null {
  const digits = digitsOnly(value);
  return digits.length > 0 ? digits : null;
}

export function normalizePincode(value: string | null | undefined): string | null {
  const digits = digitsOnly(value);
  return digits.length === 6 ? digits : null;
}

export function normalizePhone(value: string | null | undefined): string | null {
  const digits = digitsOnly(value);
  if (digits.length < 10) return null;
  return digits.slice(-10);
}

export function distanceMeters(
  a: Pick<OutletLinkSignals, "latitude" | "longitude">,
  b: Pick<OutletLinkSignals, "latitude" | "longitude">,
): number | null {
  if (!hasPoint(a) || !hasPoint(b)) return null;
  const radius = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude! - a.latitude!);
  const dLon = toRad(b.longitude! - a.longitude!);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.latitude!)) * Math.cos(toRad(b.latitude!)) * sinLon * sinLon;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function judgeSignals(
  left: OutletLinkSignals,
  right: OutletLinkSignals,
): { judgements: Record<HardSignalName, SignalJudgement>; vetoedByFssai: boolean } {
  const fssai = compareNormalized(normalizeFssai(left.fssai), normalizeFssai(right.fssai));
  const pincode = compareNormalized(
    normalizePincode(left.pincode),
    normalizePincode(right.pincode),
  );
  const phone = compareNormalized(normalizePhone(left.phone), normalizePhone(right.phone));
  const metres = distanceMeters(left, right);
  const distance: SignalJudgement =
    metres == null ? "missing" : metres < DISTANCE_AGREE_METERS ? "agree" : "disagree";
  return {
    judgements: { fssai, pincode, distance, phone },
    vetoedByFssai: fssai === "disagree",
  };
}

export function suggestOutletLinks(
  zomato: readonly OutletLinkSignals[],
  swiggy: readonly OutletLinkSignals[],
): SuggestedOutletLink[] {
  const suggestions: SuggestedOutletLink[] = [];
  const usedSwiggy = new Set<string>();
  const usedZomato = new Set<string>();

  for (const zRow of zomato) {
    const candidates: SuggestedOutletLink[] = [];
    for (const sRow of swiggy) {
      const scored = scorePair(zRow, sRow);
      if (scored) candidates.push(scored);
    }
    // Exactly one candidate for this Zomato id. A later Swiggy id that also
    // uniquely matches this Zomato id is handled by the used* sets below.
    if (candidates.length !== 1) continue;
    suggestions.push(candidates[0]!);
  }

  const confirmed: SuggestedOutletLink[] = [];
  for (const suggestion of suggestions) {
    const alsoForSwiggy = suggestions.filter(
      (row) => row.swiggyPlatformId === suggestion.swiggyPlatformId,
    );
    if (alsoForSwiggy.length !== 1) continue;
    if (usedZomato.has(suggestion.zomatoPlatformId)) continue;
    if (usedSwiggy.has(suggestion.swiggyPlatformId)) continue;
    usedZomato.add(suggestion.zomatoPlatformId);
    usedSwiggy.add(suggestion.swiggyPlatformId);
    confirmed.push(suggestion);
  }
  return confirmed;
}

function scorePair(
  zomato: OutletLinkSignals,
  swiggy: OutletLinkSignals,
): SuggestedOutletLink | null {
  const { judgements, vetoedByFssai } = judgeSignals(zomato, swiggy);
  if (vetoedByFssai) return null;
  const agreed = HARD_SIGNAL_ORDER.filter((name) => judgements[name] === "agree");
  if (agreed.length < 2) return null;
  const evidence: SuggestedOutletLink["evidence"] = {};
  if (judgements.fssai === "agree") evidence.fssai = normalizeFssai(zomato.fssai) ?? undefined;
  if (judgements.pincode === "agree") {
    evidence.pincode = normalizePincode(zomato.pincode) ?? undefined;
  }
  if (judgements.phone === "agree") evidence.phone = normalizePhone(zomato.phone) ?? undefined;
  if (judgements.distance === "agree") {
    const metres = distanceMeters(zomato, swiggy);
    if (metres != null) evidence.distance = `${Math.round(metres)}m`;
  }
  return {
    zomatoPlatformId: zomato.platformId,
    swiggyPlatformId: swiggy.platformId,
    agreed,
    evidence,
  };
}

function digitsOnly(value: string | null | undefined): string {
  return (value ?? "").replaceAll(/\D/g, "");
}

function hasPoint(row: Pick<OutletLinkSignals, "latitude" | "longitude">): boolean {
  return (
    row.latitude != null &&
    Number.isFinite(row.latitude) &&
    row.longitude != null &&
    Number.isFinite(row.longitude)
  );
}

function compareNormalized(left: string | null, right: string | null): SignalJudgement {
  if (left == null || right == null) return "missing";
  return left === right ? "agree" : "disagree";
}
