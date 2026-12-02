-- Additive. Round B of the fetch-job staging import: the Zomato ads portal per
-- day and Zomato item sales per day. The previous release does not read these
-- tables. Not applied to the live database until Aman says yes.

-- Ads from the Zomato ads portal. This is the narrower, ad-attributed measure.
-- The business report's ads stay in restaurant_metric_values as
-- ads_business_report; the two are never added together.
CREATE TABLE "ads_portal_daily" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "definition" TEXT NOT NULL DEFAULT 'ads_portal_attributed',
    "adSpendPaise" DECIMAL(20,0),
    "adSalesPaise" DECIMAL(20,0),
    "totalSalesPaise" DECIMAL(20,0),
    "adOrders" INTEGER,
    "impressions" INTEGER,
    "menuVisits" INTEGER,
    "totalOrders" INTEGER,
    "roi" DECIMAL(12,4),
    "adOrdersPct" DECIMAL(9,4),
    "deliveryPct" DECIMAL(9,4),
    "productIds" TEXT,
    "source" TEXT NOT NULL,
    "stagingImportId" TEXT,
    "supersededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ads_portal_daily_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ads_portal_daily_definition_check" CHECK ("definition" = 'ads_portal_attributed')
);

CREATE INDEX "ads_portal_daily_space_idx" ON "ads_portal_daily"("spaceId");
CREATE INDEX "ads_portal_daily_owner_read_idx" ON "ads_portal_daily"("restaurantId", "outletId", "platform", "date");
CREATE INDEX "ads_portal_daily_import_idx" ON "ads_portal_daily"("stagingImportId");
CREATE UNIQUE INDEX "ads_portal_daily_current_key" ON "ads_portal_daily"
  ("outletId", "platform", "date", "definition")
  WHERE "supersededAt" IS NULL;

ALTER TABLE "ads_portal_daily" ADD CONSTRAINT "ads_portal_daily_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ads_portal_daily" ADD CONSTRAINT "ads_portal_daily_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ads_portal_daily" ADD CONSTRAINT "ads_portal_daily_stagingImportId_fkey" FOREIGN KEY ("stagingImportId") REFERENCES "staging_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER "ads_portal_daily_same_space" BEFORE INSERT OR UPDATE ON "ads_portal_daily" FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "ads_portal_daily" ENABLE ROW LEVEL SECURITY;

CREATE POLICY ads_portal_daily_tenant ON "ads_portal_daily"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY ads_portal_daily_system ON "ads_portal_daily"
  USING ((SELECT app_rls_bypass()));

-- Zomato item sales per day. The file has no item id, so the name is the key:
-- a renamed item is a new item. No row on a covered day means 0 sold.
CREATE TABLE "item_daily_sales" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "itemName" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT '',
    "subcategory" TEXT NOT NULL DEFAULT '',
    "qtySold" INTEGER,
    "unitPricePaise" DECIMAL(20,0),
    "ordersWithItem" INTEGER,
    "qtyPerOrder" DECIMAL(12,4),
    "itemRating" DECIMAL(4,2),
    "source" TEXT NOT NULL,
    "stagingImportId" TEXT,
    "supersededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "item_daily_sales_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "item_daily_sales_rating_check" CHECK ("itemRating" IS NULL OR "itemRating" > 0)
);

CREATE INDEX "item_daily_sales_space_idx" ON "item_daily_sales"("spaceId");
CREATE INDEX "item_daily_sales_owner_read_idx" ON "item_daily_sales"("restaurantId", "outletId", "platform", "date");
CREATE INDEX "item_daily_sales_import_idx" ON "item_daily_sales"("stagingImportId");
CREATE UNIQUE INDEX "item_daily_sales_current_key" ON "item_daily_sales"
  ("outletId", "platform", "date", "itemName", "category", "subcategory")
  WHERE "supersededAt" IS NULL;

ALTER TABLE "item_daily_sales" ADD CONSTRAINT "item_daily_sales_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "item_daily_sales" ADD CONSTRAINT "item_daily_sales_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "item_daily_sales" ADD CONSTRAINT "item_daily_sales_stagingImportId_fkey" FOREIGN KEY ("stagingImportId") REFERENCES "staging_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER "item_daily_sales_same_space" BEFORE INSERT OR UPDATE ON "item_daily_sales" FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "item_daily_sales" ENABLE ROW LEVEL SECURITY;

CREATE POLICY item_daily_sales_tenant ON "item_daily_sales"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY item_daily_sales_system ON "item_daily_sales"
  USING ((SELECT app_rls_bypass()));
