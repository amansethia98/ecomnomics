import * as z from "zod";
import { OUTLET_DISCOVERY_PLATFORMS } from "./outlet-discovery.js";

const Name = z.string().trim().min(1).max(80);
const ShortName = z.string().trim().min(1).max(60);
const Id = z.string().trim().min(1).max(64);
const Email = z.string().trim().toLowerCase().max(254).email();

export const CreateCustomerRequestSchema = z
  .object({
    name: ShortName,
    timezone: z.string().trim().min(1).max(80).optional(),
    ownerEmail: Email.optional(),
  })
  .strict();
export type CreateCustomerRequest = z.infer<typeof CreateCustomerRequestSchema>;

export const CreateBrandRequestSchema = z
  .object({
    name: Name,
    sortOrder: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();
export type CreateBrandRequest = z.infer<typeof CreateBrandRequestSchema>;

export const CreatePlatformLoginRequestSchema = z
  .object({
    platform: z.enum(OUTLET_DISCOVERY_PLATFORMS),
    label: Name,
    kind: z.enum(["password", "email_code"]),
    credentialRef: Id,
  })
  .strict();
export type CreatePlatformLoginRequest = z.infer<typeof CreatePlatformLoginRequestSchema>;

export const AttachSharedLoginRequestSchema = z
  .object({
    platform: z.enum(OUTLET_DISCOVERY_PLATFORMS),
    credentialRef: Id,
    label: Name.optional(),
  })
  .strict();
export type AttachSharedLoginRequest = z.infer<typeof AttachSharedLoginRequestSchema>;

export const SuggestOutletLinksRequestSchema = z
  .object({
    zomatoCredentialRef: Id,
    swiggyCredentialRef: Id,
  })
  .strict();
export type SuggestOutletLinksRequest = z.infer<typeof SuggestOutletLinksRequestSchema>;

export const ConfirmOutletLinkRequestSchema = z
  .object({
    outletId: Id,
    zomatoResId: z.string().trim().max(64).nullable().optional(),
    swiggyRid: z.string().trim().max(64).nullable().optional(),
  })
  .strict();
export type ConfirmOutletLinkRequest = z.infer<typeof ConfirmOutletLinkRequestSchema>;

export const AssignDiscoveredOutletRequestSchema = z
  .object({
    credentialRef: Id,
    platform: z.enum(OUTLET_DISCOVERY_PLATFORMS),
    platformOutletId: Id,
    outletId: Id.optional(),
    brandId: Id.optional(),
    name: Name.optional(),
    city: Name.optional(),
    area: z.string().trim().max(80).optional(),
  })
  .strict();
export type AssignDiscoveredOutletRequest = z.infer<typeof AssignDiscoveredOutletRequestSchema>;

export const SetOutletStatusRequestSchema = z
  .object({
    status: z.enum(["live", "paused", "closed"]),
    closedOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date as YYYY-MM-DD." })
      .optional(),
  })
  .strict();
export type SetOutletStatusRequest = z.infer<typeof SetOutletStatusRequestSchema>;

export const LinkRestaurantOwnerRequestSchema = z
  .object({
    email: Email,
  })
  .strict();
export type LinkRestaurantOwnerRequest = z.infer<typeof LinkRestaurantOwnerRequestSchema>;
