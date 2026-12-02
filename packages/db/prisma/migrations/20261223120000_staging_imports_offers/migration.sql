-- Additive. Round A of the fetch-job staging import: one provenance row per
-- staged file, per-offer cycle columns, per-offer day rows, and per-day
-- coverage so a missing day is never shown as zero. The previous release does
-- not read these tables or columns. Not applied to the live database until
-- Aman says yes.

-- One row per staged file the fetch job sent. Kept apart from metric_fetches
-- so an offers file never counts as a business-report fetch.
CREATE TABLE "staging_imports" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "report" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "rowsSha256" TEXT NOT NULL,
    "previousRowsSha256" TEXT,
    "rawSha256" TEXT,
    "rowCount" INTEGER NOT NULL,
    "written" INTEGER NOT NULL DEFAULT 0,
    "superseded" INTEGER NOT NULL DEFAULT 0,
    "runId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staging_imports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staging_imports_status_check" CHECK ("status" IN ('stored', 'skipped', 'stale', 'rejected_mismatch'))
);

CREATE INDEX "staging_imports_space_idx" ON "staging_imports"("spaceId");
CREATE INDEX "staging_imports_window_idx" ON "staging_imports"("outletId", "platform", "report", "periodStart", "periodEnd", "fetchedAt");

ALTER TABLE "staging_imports" ADD CONSTRAINT "staging_imports_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staging_imports" ADD CONSTRAINT "staging_imports_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TRIGGER "staging_imports_same_space" BEFORE INSERT OR UPDATE ON "staging_imports" FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "staging_imports" ENABLE ROW LEVEL SECURITY;

CREATE POLICY staging_imports_tenant ON "staging_imports"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY staging_imports_system ON "staging_imports"
  USING ((SELECT app_rls_bypass()));

-- Cycle-level offer rows from payout files. Empty text, not null, so the
-- current-row key below stays simple. A Swiggy weekly file can list the
-- same coupon more than once (validity, target customers, instance tell the
-- rows apart). discountPaise for Zomato is promo only, as the workbook shows
-- it; promo and other discount are kept apart (their sum is the payout
-- orders' discount).
ALTER TABLE "offer_campaign_rows"
  ADD COLUMN "channel" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "offerKey" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "validity" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "instance" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "campaignId" TEXT,
  ADD COLUMN "isNoOffer" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "isItemLevel" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "targetCustomers" TEXT,
  ADD COLUMN "restaurantSharePct" DECIMAL(9,4),
  ADD COLUMN "ordersDelivered" INTEGER,
  ADD COLUMN "ordersAll" INTEGER,
  ADD COLUMN "subtotalDeliveredPaise" DECIMAL(20,0),
  ADD COLUMN "promoDiscountPaise" DECIMAL(20,0),
  ADD COLUMN "otherDiscountPaise" DECIMAL(20,0),
  ADD COLUMN "gmvPaise" DECIMAL(20,0),
  ADD COLUMN "effectiveDiscountPct" DECIMAL(9,4),
  ADD COLUMN "stagingImportId" TEXT;

DROP INDEX "offer_campaign_rows_current_key";
CREATE UNIQUE INDEX "offer_campaign_rows_current_key" ON "offer_campaign_rows"
  ("outletId", "platform", "periodStart", "periodEnd", "channel", "offerKey", "validity", COALESCE("targetCustomers", ''), "instance", "offerName", COALESCE("offerCode", ''))
  WHERE "supersededAt" IS NULL;
CREATE INDEX "offer_campaign_rows_import_idx" ON "offer_campaign_rows"("stagingImportId");

ALTER TABLE "offer_campaign_rows" ADD CONSTRAINT "offer_campaign_rows_stagingImportId_fkey" FOREIGN KEY ("stagingImportId") REFERENCES "staging_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Per-offer rows by order date, built from a payout file's order sheet. One
-- payout cycle can hold part of a day, so the key includes the cycle.
CREATE TABLE "offer_daily_rows" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "cycleStart" DATE NOT NULL,
    "cycleEnd" DATE NOT NULL,
    "channel" TEXT NOT NULL DEFAULT '',
    "offerKey" TEXT NOT NULL,
    "campaignId" TEXT,
    "ordersDelivered" INTEGER,
    "ordersAll" INTEGER,
    "subtotalDeliveredPaise" DECIMAL(20,0),
    "promoDiscountPaise" DECIMAL(20,0),
    "otherDiscountPaise" DECIMAL(20,0),
    "restaurantDiscountPaise" DECIMAL(20,0),
    "source" TEXT NOT NULL,
    "stagingImportId" TEXT,
    "supersededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offer_daily_rows_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "offer_daily_rows_space_idx" ON "offer_daily_rows"("spaceId");
CREATE INDEX "offer_daily_rows_owner_read_idx" ON "offer_daily_rows"("restaurantId", "outletId", "platform", "date");
CREATE INDEX "offer_daily_rows_import_idx" ON "offer_daily_rows"("stagingImportId");
CREATE UNIQUE INDEX "offer_daily_rows_current_key" ON "offer_daily_rows"
  ("outletId", "platform", "date", "cycleStart", "cycleEnd", "channel", "offerKey")
  WHERE "supersededAt" IS NULL;

ALTER TABLE "offer_daily_rows" ADD CONSTRAINT "offer_daily_rows_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offer_daily_rows" ADD CONSTRAINT "offer_daily_rows_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "offer_daily_rows" ADD CONSTRAINT "offer_daily_rows_stagingImportId_fkey" FOREIGN KEY ("stagingImportId") REFERENCES "staging_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER "offer_daily_rows_same_space" BEFORE INSERT OR UPDATE ON "offer_daily_rows" FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "offer_daily_rows" ENABLE ROW LEVEL SECURITY;

CREATE POLICY offer_daily_rows_tenant ON "offer_daily_rows"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY offer_daily_rows_system ON "offer_daily_rows"
  USING ((SELECT app_rls_bypass()));

-- Which civil days a staged report covers. has_rows: the file had rows for
-- the day. empty_confirmed: the file covered the day and had none, so the day
-- is a real zero. No row at all means no data, never zero.
CREATE TABLE "staging_coverage_days" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "report" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "stagingImportId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staging_coverage_days_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staging_coverage_days_status_check" CHECK ("status" IN ('has_rows', 'empty_confirmed'))
);

CREATE INDEX "staging_coverage_days_space_idx" ON "staging_coverage_days"("spaceId");
CREATE UNIQUE INDEX "staging_coverage_days_day_key" ON "staging_coverage_days"("outletId", "platform", "report", "date");

ALTER TABLE "staging_coverage_days" ADD CONSTRAINT "staging_coverage_days_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staging_coverage_days" ADD CONSTRAINT "staging_coverage_days_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staging_coverage_days" ADD CONSTRAINT "staging_coverage_days_stagingImportId_fkey" FOREIGN KEY ("stagingImportId") REFERENCES "staging_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER "staging_coverage_days_same_space" BEFORE INSERT OR UPDATE ON "staging_coverage_days" FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "staging_coverage_days" ENABLE ROW LEVEL SECURITY;

CREATE POLICY staging_coverage_days_tenant ON "staging_coverage_days"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY staging_coverage_days_system ON "staging_coverage_days"
  USING ((SELECT app_rls_bypass()));
