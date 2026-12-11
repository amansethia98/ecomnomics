-- Runs page: one row per fetch-job run and one row per step (outlet x platform x data type).
-- Written by the fetch job through POST /agent/v1/fetch-runs. Read by platform admin only (and the owning space).

CREATE TABLE "restaurant_fetch_runs" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "kind" TEXT NOT NULL,
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "machine" TEXT,
    "scheduledFor" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "restaurant_fetch_runs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "restaurant_fetch_run_steps" (
    "id" TEXT NOT NULL,
    "fetchRunId" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "outletId" TEXT,
    "position" INTEGER NOT NULL,
    "platform" TEXT NOT NULL,
    "dataType" TEXT NOT NULL,
    "periodStart" DATE,
    "periodEnd" DATE,
    "method" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "seconds" DOUBLE PRECISION,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "error" TEXT,

    CONSTRAINT "restaurant_fetch_run_steps_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "fetchRunId" ON "restaurant_fetch_runs"("restaurantId", "runId");
CREATE INDEX "restaurant_fetch_runs_spaceId_startedAt_idx" ON "restaurant_fetch_runs"("spaceId", "startedAt");
CREATE INDEX "restaurant_fetch_run_steps_fetchRunId_position_idx" ON "restaurant_fetch_run_steps"("fetchRunId", "position");
CREATE INDEX "restaurant_fetch_run_steps_spaceId_fetchRunId_idx" ON "restaurant_fetch_run_steps"("spaceId", "fetchRunId");

ALTER TABLE "restaurant_fetch_runs" ADD CONSTRAINT "restaurant_fetch_runs_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "restaurant_fetch_run_steps" ADD CONSTRAINT "restaurant_fetch_run_steps_fetchRunId_fkey" FOREIGN KEY ("fetchRunId") REFERENCES "restaurant_fetch_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "restaurant_fetch_run_steps" ADD CONSTRAINT "restaurant_fetch_run_steps_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "restaurant_fetch_run_steps" ADD CONSTRAINT "restaurant_fetch_run_steps_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "outlets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A run has no outlet, so it gets its own small check: the row must be in the same space as its restaurant.
-- Runs as the caller, so row-level security still hides another restaurant's rows and the insert fails closed.
CREATE FUNCTION restaurant_fetch_run_same_space() RETURNS trigger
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

CREATE TRIGGER "restaurant_fetch_runs_same_space" BEFORE INSERT OR UPDATE ON "restaurant_fetch_runs" FOR EACH ROW EXECUTE FUNCTION restaurant_fetch_run_same_space();
-- A step has an outlet: the existing check also makes sure that outlet is in the same restaurant and space.
CREATE TRIGGER "restaurant_fetch_run_steps_same_space" BEFORE INSERT OR UPDATE ON "restaurant_fetch_run_steps" FOR EACH ROW EXECUTE FUNCTION restaurant_same_space();

ALTER TABLE "restaurant_fetch_runs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY restaurant_fetch_runs_tenant ON "restaurant_fetch_runs"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY restaurant_fetch_runs_system ON "restaurant_fetch_runs"
  USING ((SELECT app_rls_bypass()));

ALTER TABLE "restaurant_fetch_run_steps" ENABLE ROW LEVEL SECURITY;
CREATE POLICY restaurant_fetch_run_steps_tenant ON "restaurant_fetch_run_steps"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY restaurant_fetch_run_steps_system ON "restaurant_fetch_run_steps"
  USING ((SELECT app_rls_bypass()));

-- Platform admin may read both tables. The error text here is plain words written by the fetch job
-- (at most 300 characters, checked by the API), never a raw log line.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ecomnomics_admin') THEN
    GRANT SELECT ON TABLE "restaurant_fetch_runs", "restaurant_fetch_run_steps" TO ecomnomics_admin;
    EXECUTE $policy$CREATE POLICY restaurant_fetch_runs_platform_admin ON "restaurant_fetch_runs" FOR SELECT USING (pg_has_role(current_user, 'ecomnomics_admin', 'member'))$policy$;
    EXECUTE $policy$CREATE POLICY restaurant_fetch_run_steps_platform_admin ON "restaurant_fetch_run_steps" FOR SELECT USING (pg_has_role(current_user, 'ecomnomics_admin', 'member'))$policy$;
  END IF;
END $$;
