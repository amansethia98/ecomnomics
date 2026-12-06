-- Additive. Stores owner-typed inputs (rent, food cost, packaging, GST-on-ads flags).
-- GSTIN stays on owner_licences. Money is paise in valueNumeric. History is append-only.

CREATE TABLE "owner_inputs" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT,
    "key" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "valueNumeric" DECIMAL(18,4),
    "valueText" TEXT,
    "effectiveFrom" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByUserId" TEXT NOT NULL,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "owner_inputs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "owner_inputs_lookup_idx" ON "owner_inputs"("restaurantId", "outletId", "key", "effectiveFrom");
CREATE INDEX "owner_inputs_space_idx" ON "owner_inputs"("spaceId");
CREATE UNIQUE INDEX "owner_inputs_current_key" ON "owner_inputs" ("restaurantId", COALESCE("outletId", ''), "key", "effectiveFrom") WHERE "supersededAt" IS NULL;

ALTER TABLE "owner_inputs" ADD CONSTRAINT "owner_inputs_restaurantId_fkey"
    FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "owner_inputs" ADD CONSTRAINT "owner_inputs_outletId_fkey"
    FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "owner_inputs" ADD CONSTRAINT "owner_inputs_unit_check"
    CHECK ("unit" IN ('paise', 'paise_per_order', 'pct', 'bool', 'text'));
ALTER TABLE "owner_inputs" ADD CONSTRAINT "owner_inputs_value_check"
    CHECK (
        ("unit" = 'text' AND "valueText" IS NOT NULL AND "valueNumeric" IS NULL)
        OR ("unit" <> 'text' AND "valueNumeric" IS NOT NULL AND "valueText" IS NULL)
    );

CREATE TRIGGER "owner_inputs_same_space" BEFORE INSERT OR UPDATE ON "owner_inputs"
    FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "owner_inputs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_inputs_tenant ON "owner_inputs"
    USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY owner_inputs_system ON "owner_inputs"
    USING ((SELECT app_rls_bypass()));
