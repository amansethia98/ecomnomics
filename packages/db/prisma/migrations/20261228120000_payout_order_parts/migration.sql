-- Additive. Per-order item total and packaging from the payout file's Order Level sheet,
-- kept on every order status. Null when the file has no such column or the row is not
-- backfilled yet; never 0 for a missing column. gross_sales_paise is unchanged.
ALTER TABLE "payout_orders" ADD COLUMN "item_total_paise" INTEGER;
ALTER TABLE "payout_orders" ADD COLUMN "packaging_paise" INTEGER;
