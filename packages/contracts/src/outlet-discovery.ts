/**
 * Repo-side contract for the fetch job's Stage 4 work (discovery upsert and
 * per-login mapped outlets). HTTP routes come in a later PR. Caps below are
 * the locked defaults; the fetch job enforces them (this package only names
 * them).
 *
 * Discovery payloads may include FSSAI and phone (business identifiers).
 * Callers must not log the raw values or put real values in git fixtures.
 */

export const FETCH_JOB_COST_CAPS_INR = {
  perOutletPerNight: 30,
  perNightOverall: 300,
} as const;

export const OUTLET_DISCOVERY_PLATFORMS = ["zomato", "swiggy"] as const;
export type OutletDiscoveryPlatform = (typeof OUTLET_DISCOVERY_PLATFORMS)[number];

export type OutletDiscoverySignal = {
  platformOutletId: string;
  name?: string | null;
  area?: string | null;
  city?: string | null;
  fssai?: string | null;
  pincode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
  online?: boolean | null;
};

/** POST /agent/v1/outlet-discoveries (not routed in this PR). */
export type UpsertOutletDiscoveriesRequest = {
  credentialRef: string;
  platform: OutletDiscoveryPlatform;
  outlets: OutletDiscoverySignal[];
};

export type UpsertOutletDiscoveriesResponse = {
  written: number;
};

/**
 * Mapped outlets the fetch job may request for one login, grouped by customer.
 * Unmapped ids on that login are omitted and must not be fetched.
 * GET /agent/v1/login-outlets (not routed in this PR).
 */
export type LoginMappedOutletsResponse = {
  credentialRef: string;
  platform: OutletDiscoveryPlatform;
  customers: Array<{
    restaurantId: string;
    outlets: Array<{
      outletId: string;
      platformOutletId: string;
      status: "live" | "paused" | "closed";
    }>;
  }>;
};
