-- Additive. Per restaurant, platform and civil day: fresh / late / missing /
-- restated, plus the Swiggy 48-hour lag banner. A missing day is never shown
-- as zero. Not applied to the live database until Aman says yes.

CREATE TABLE "data_health_days" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "lagBanner" BOOLEAN NOT NULL DEFAULT false,
    "fetchId" TEXT,
    "previousFetchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_health_days_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "data_health_days_space_idx" ON "data_health_days"("spaceId");
CREATE INDEX "data_health_days_owner_read_idx" ON "data_health_days"("restaurantId", "outletId", "platform", "date");
CREATE UNIQUE INDEX "data_health_days_outlet_day_key" ON "data_health_days"("outletId", "platform", "date");

ALTER TABLE "data_health_days" ADD CONSTRAINT "data_health_days_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "data_health_days" ADD CONSTRAINT "data_health_days_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TRIGGER "data_health_days_same_space" BEFORE INSERT OR UPDATE ON "data_health_days" FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "data_health_days" ENABLE ROW LEVEL SECURITY;

CREATE POLICY data_health_days_tenant ON "data_health_days"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY data_health_days_system ON "data_health_days"
  USING ((SELECT app_rls_bypass()));
