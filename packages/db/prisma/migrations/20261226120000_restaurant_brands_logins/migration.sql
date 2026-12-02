-- Additive. Stage 4 foundation: brands, platform logins (status only, never a
-- secret), discovery signals, and unique platform ids for live outlets.
-- Not applied to the live database until Aman says yes.

-- Brands have restaurantId + spaceId but no outletId, so they cannot use
-- restaurant_same_space() (that function reads NEW."outletId").
CREATE FUNCTION restaurant_parent_same_space() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  restaurant_space text;
BEGIN
  SELECT "spaceId" INTO restaurant_space FROM restaurants WHERE id = NEW."restaurantId";
  IF restaurant_space IS DISTINCT FROM NEW."spaceId" THEN
    RAISE EXCEPTION 'restaurant space mismatch';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION outlet_refs_same_restaurant() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  brand_rest text;
  brand_space text;
  login_rest text;
  login_space text;
  login_platform text;
BEGIN
  IF NEW."brandId" IS NOT NULL THEN
    SELECT "restaurantId", "spaceId" INTO brand_rest, brand_space
      FROM restaurant_brands WHERE id = NEW."brandId";
    IF brand_rest IS DISTINCT FROM NEW."restaurantId"
       OR brand_space IS DISTINCT FROM NEW."spaceId" THEN
      RAISE EXCEPTION 'brand is not in this restaurant';
    END IF;
  END IF;
  IF NEW."zomatoLoginId" IS NOT NULL THEN
    SELECT "restaurantId", "spaceId", "platform" INTO login_rest, login_space, login_platform
      FROM platform_logins WHERE id = NEW."zomatoLoginId";
    IF login_rest IS DISTINCT FROM NEW."restaurantId"
       OR login_space IS DISTINCT FROM NEW."spaceId"
       OR login_platform IS DISTINCT FROM 'zomato' THEN
      RAISE EXCEPTION 'Zomato login is not in this restaurant';
    END IF;
  END IF;
  IF NEW."swiggyLoginId" IS NOT NULL THEN
    SELECT "restaurantId", "spaceId", "platform" INTO login_rest, login_space, login_platform
      FROM platform_logins WHERE id = NEW."swiggyLoginId";
    IF login_rest IS DISTINCT FROM NEW."restaurantId"
       OR login_space IS DISTINCT FROM NEW."spaceId"
       OR login_platform IS DISTINCT FROM 'swiggy' THEN
      RAISE EXCEPTION 'Swiggy login is not in this restaurant';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE "restaurant_brands" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "restaurant_brands_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "restaurant_brands_id_spaceId_key" ON "restaurant_brands"("id", "spaceId");
CREATE INDEX "restaurant_brands_space_idx" ON "restaurant_brands"("spaceId");
CREATE INDEX "restaurant_brands_restaurant_idx" ON "restaurant_brands"("restaurantId");

ALTER TABLE "restaurant_brands" ADD CONSTRAINT "restaurant_brands_restaurantId_fkey"
  FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TRIGGER "restaurant_brands_same_space" BEFORE INSERT OR UPDATE ON "restaurant_brands"
  FOR EACH ROW EXECUTE FUNCTION restaurant_parent_same_space();

ALTER TABLE "restaurant_brands" ENABLE ROW LEVEL SECURITY;
CREATE POLICY restaurant_brands_tenant ON "restaurant_brands"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY restaurant_brands_system ON "restaurant_brands"
  USING ((SELECT app_rls_bypass()));

CREATE TABLE "platform_logins" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "credentialRef" TEXT NOT NULL,
    "sharedAcrossCustomers" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'not_signed_in',
    "lastOkAt" TIMESTAMP(3),
    "lastFailAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_logins_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_logins_platform_check" CHECK ("platform" IN ('zomato', 'swiggy')),
    CONSTRAINT "platform_logins_kind_check" CHECK ("kind" IN ('password', 'email_code')),
    CONSTRAINT "platform_logins_status_check" CHECK ("status" IN (
      'not_signed_in', 'ok', 'signed_out', 'needs_code', 'locked', 'held'
    ))
);

CREATE UNIQUE INDEX "platform_logins_id_spaceId_key" ON "platform_logins"("id", "spaceId");
CREATE UNIQUE INDEX "platform_logins_restaurant_cred_key" ON "platform_logins"("restaurantId", "credentialRef");
CREATE INDEX "platform_logins_space_idx" ON "platform_logins"("spaceId");
CREATE INDEX "platform_logins_credential_idx" ON "platform_logins"("credentialRef", "platform");

ALTER TABLE "platform_logins" ADD CONSTRAINT "platform_logins_restaurantId_fkey"
  FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TRIGGER "platform_logins_same_space" BEFORE INSERT OR UPDATE ON "platform_logins"
  FOR EACH ROW EXECUTE FUNCTION restaurant_parent_same_space();

ALTER TABLE "platform_logins" ENABLE ROW LEVEL SECURITY;
CREATE POLICY platform_logins_tenant ON "platform_logins"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY platform_logins_system ON "platform_logins"
  USING ((SELECT app_rls_bypass()));

-- Discovery is keyed by the credential, not the restaurant, so a shared login
-- has one list. No tenant policy: only system (and platform-admin, below).
CREATE TABLE "platform_outlet_discoveries" (
    "id" TEXT NOT NULL,
    "credentialRef" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "platformOutletId" TEXT NOT NULL,
    "name" TEXT,
    "area" TEXT,
    "city" TEXT,
    "fssai" TEXT,
    "pincode" TEXT,
    "latitude" DECIMAL(9, 6),
    "longitude" DECIMAL(9, 6),
    "phone" TEXT,
    "online" BOOLEAN,
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_outlet_discoveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_outlet_discoveries_platform_check" CHECK ("platform" IN ('zomato', 'swiggy'))
);

CREATE UNIQUE INDEX "platform_outlet_discoveries_key"
  ON "platform_outlet_discoveries"("credentialRef", "platform", "platformOutletId");
CREATE INDEX "platform_outlet_discoveries_login_idx"
  ON "platform_outlet_discoveries"("credentialRef", "platform");

ALTER TABLE "platform_outlet_discoveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_outlet_discoveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_outlet_discoveries_system ON "platform_outlet_discoveries"
  USING ((SELECT app_rls_bypass()));

ALTER TABLE "outlets" ADD COLUMN "area" TEXT;
ALTER TABLE "outlets" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'live';
ALTER TABLE "outlets" ADD COLUMN "closedOn" DATE;
ALTER TABLE "outlets" ADD COLUMN "brandId" TEXT;
ALTER TABLE "outlets" ADD COLUMN "zomatoLoginId" TEXT;
ALTER TABLE "outlets" ADD COLUMN "swiggyLoginId" TEXT;

ALTER TABLE "outlets" ADD CONSTRAINT "outlets_status_check"
  CHECK ("status" IN ('live', 'paused', 'closed'));
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_closed_on_check"
  CHECK (
    ("status" = 'closed' AND "closedOn" IS NOT NULL)
    OR ("status" <> 'closed' AND "closedOn" IS NULL)
  );

ALTER TABLE "outlets" ADD CONSTRAINT "outlets_brandId_fkey"
  FOREIGN KEY ("brandId") REFERENCES "restaurant_brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_zomatoLoginId_fkey"
  FOREIGN KEY ("zomatoLoginId") REFERENCES "platform_logins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "outlets" ADD CONSTRAINT "outlets_swiggyLoginId_fkey"
  FOREIGN KEY ("swiggyLoginId") REFERENCES "platform_logins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A platform id belongs to at most one non-closed outlet, across all customers.
CREATE UNIQUE INDEX "outlets_zomato_res_id_alive_key"
  ON "outlets"("zomatoResId")
  WHERE "zomatoResId" IS NOT NULL AND "status" <> 'closed';
CREATE UNIQUE INDEX "outlets_swiggy_rid_alive_key"
  ON "outlets"("swiggyRid")
  WHERE "swiggyRid" IS NOT NULL AND "status" <> 'closed';

CREATE TRIGGER "outlets_refs_same_restaurant" BEFORE INSERT OR UPDATE ON "outlets"
  FOR EACH ROW EXECUTE FUNCTION outlet_refs_same_restaurant();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecomnomics_admin') THEN
    GRANT SELECT ON TABLE "restaurant_brands", "platform_logins", "platform_outlet_discoveries" TO ecomnomics_admin;
    EXECUTE $policy$CREATE POLICY restaurant_brands_platform_admin ON "restaurant_brands" FOR SELECT USING (pg_has_role(current_user, 'ecomnomics_admin', 'member'))$policy$;
    EXECUTE $policy$CREATE POLICY platform_logins_platform_admin ON "platform_logins" FOR SELECT USING (pg_has_role(current_user, 'ecomnomics_admin', 'member'))$policy$;
    EXECUTE $policy$CREATE POLICY platform_outlet_discoveries_platform_admin ON "platform_outlet_discoveries" FOR SELECT USING (pg_has_role(current_user, 'ecomnomics_admin', 'member'))$policy$;
  END IF;
END
$$;
