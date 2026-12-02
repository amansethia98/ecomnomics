/**
 * Repo-side contract for the fetch job's Stage 4 work (discovery upsert and
 * per-login mapped outlets). Caps below are the locked defaults; the fetch
 * job enforces them (this package only names them).
 *
 * Discovery payloads may include FSSAI and phone (business identifiers).
 * Callers must not log the raw values or put real values in git fixtures.
 */

import * as z from "zod";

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

const Id = z.string().trim().min(1).max(64);
const SignalText = z.string().trim().max(200).nullable().optional();

export const OutletDiscoverySignalSchema = z
  .object({
    platformOutletId: Id,
    name: SignalText,
    area: SignalText,
    city: SignalText,
    fssai: SignalText,
    pincode: SignalText,
    latitude: z.number().finite().min(-90).max(90).nullable().optional(),
    longitude: z.number().finite().min(-180).max(180).nullable().optional(),
    phone: SignalText,
    online: z.boolean().nullable().optional(),
  })
  .strict();

/** POST /agent/v1/outlet-discoveries */
export const UpsertOutletDiscoveriesRequestSchema = z
  .object({
    credentialRef: Id,
    platform: z.enum(OUTLET_DISCOVERY_PLATFORMS),
    outlets: z.array(OutletDiscoverySignalSchema).max(500),
  })
  .strict();
export type UpsertOutletDiscoveriesRequest = z.infer<typeof UpsertOutletDiscoveriesRequestSchema>;

export type UpsertOutletDiscoveriesResponse = {
  written: number;
};

/**
 * Mapped outlets the fetch job may request for one login, grouped by customer.
 * Unmapped ids on that login are omitted and must not be fetched.
 * GET /agent/v1/login-outlets?credentialRef=&platform=
 */
export const LoginMappedOutletsQuerySchema = z
  .object({
    credentialRef: Id,
    platform: z.enum(OUTLET_DISCOVERY_PLATFORMS),
  })
  .strict();
export type LoginMappedOutletsQuery = z.infer<typeof LoginMappedOutletsQuerySchema>;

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
