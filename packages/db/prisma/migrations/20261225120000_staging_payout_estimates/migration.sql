-- Additive. Round C of the fetch-job staging import: Swiggy's pending ("next")
-- payout estimate. The previous release does not read this table. Not applied
-- to the live database until Aman says yes.

-- An estimate, never settled money: payout_cycles keeps the settled figures.
-- Channel 'all' is the portal's own total of the other channels, so it is
-- never added to them.
CREATE TABLE "payout_estimates" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "asOf" DATE NOT NULL,
    "channel" TEXT NOT NULL,
    "weekStart" DATE NOT NULL,
    "weekEnd" DATE NOT NULL,
    "expectedPayoutDate" DATE,
    "payoutId" TEXT,
    "orders" INTEGER,
    "unresolvedOrders" INTEGER,
    "netPayoutPaise" DECIMAL(20,0),
    "status" TEXT,
    "statusMessage" TEXT,
    "isEstimate" BOOLEAN NOT NULL DEFAULT true,
    "source" TEXT NOT NULL,
    "stagingImportId" TEXT,
    "supersededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payout_estimates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payout_estimates_is_estimate_check" CHECK ("isEstimate" = true),
    CONSTRAINT "payout_estimates_platform_check" CHECK ("platform" = 'swiggy'),
    CONSTRAINT "payout_estimates_week_check" CHECK ("weekEnd" >= "weekStart")
);

CREATE INDEX "payout_estimates_space_idx" ON "payout_estimates"("spaceId");
CREATE INDEX "payout_estimates_owner_read_idx" ON "payout_estimates"("restaurantId", "outletId", "platform", "weekStart");
CREATE INDEX "payout_estimates_import_idx" ON "payout_estimates"("stagingImportId");
CREATE UNIQUE INDEX "payout_estimates_current_key" ON "payout_estimates"
  ("outletId", "platform", "asOf", "channel", "weekStart")
  WHERE "supersededAt" IS NULL;

ALTER TABLE "payout_estimates" ADD CONSTRAINT "payout_estimates_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payout_estimates" ADD CONSTRAINT "payout_estimates_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payout_estimates" ADD CONSTRAINT "payout_estimates_stagingImportId_fkey" FOREIGN KEY ("stagingImportId") REFERENCES "staging_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER "payout_estimates_same_space" BEFORE INSERT OR UPDATE ON "payout_estimates" FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "payout_estimates" ENABLE ROW LEVEL SECURITY;

CREATE POLICY payout_estimates_tenant ON "payout_estimates"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY payout_estimates_system ON "payout_estimates"
  USING ((SELECT app_rls_bypass()));
