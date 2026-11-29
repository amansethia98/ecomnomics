-- Additive. The previous release does not read this table. Per-offer or
-- per-coupon performance for the owner offers list. Not applied to the live
-- database until Aman says yes.

CREATE TABLE "offer_campaign_rows" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "offerName" TEXT NOT NULL,
    "offerCode" TEXT,
    "orders" INTEGER,
    "discountPaise" DECIMAL(20,0),
    "salesPaise" DECIMAL(20,0),
    "source" TEXT NOT NULL,
    "fetchId" TEXT,
    "supersededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offer_campaign_rows_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "offer_campaign_rows_space_idx" ON "offer_campaign_rows"("spaceId");
CREATE INDEX "offer_campaign_rows_owner_read_idx" ON "offer_campaign_rows"("restaurantId", "outletId", "platform", "periodStart");

-- Current rows only: a later file can supersede an earlier one for the same offer.
CREATE UNIQUE INDEX "offer_campaign_rows_current_key" ON "offer_campaign_rows"
  ("outletId", "platform", "periodStart", "periodEnd", "offerName", COALESCE("offerCode", ''))
  WHERE "supersededAt" IS NULL;

ALTER TABLE "offer_campaign_rows" ADD CONSTRAINT "offer_campaign_rows_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offer_campaign_rows" ADD CONSTRAINT "offer_campaign_rows_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TRIGGER "offer_campaign_rows_same_space" BEFORE INSERT OR UPDATE ON "offer_campaign_rows" FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "offer_campaign_rows" ENABLE ROW LEVEL SECURITY;

CREATE POLICY offer_campaign_rows_tenant ON "offer_campaign_rows"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY offer_campaign_rows_system ON "offer_campaign_rows"
  USING ((SELECT app_rls_bypass()));
