-- Additive. The previous release does not read this column.
-- An outlet's own GSTIN (GST is filed per GSTIN). Blank means the restaurant's GSTIN on
-- owner_licences applies. Format is checked by the app only; nothing is backfilled.
ALTER TABLE "outlets" ADD COLUMN "gstin" TEXT;
