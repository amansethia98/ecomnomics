import {
  ACCOUNTING_LIVE_OFF_CODE,
  ADS_LIVE_OFF_CODE,
  AGENT_TOKEN_PREFIX,
  CHARGES_LIVE_OFF_CODE,
  COMPARE_LIVE_OFF_CODE,
  COSTS_CHANGED_CODE,
  COSTS_LIVE_OFF_CODE,
  DISCOUNTS_LIVE_OFF_CODE,
  isIsoDate,
  LicencePatchSchema,
  OpsDismissSchema,
  OpsSnoozeSchema,
  OVERVIEW_LIVE_OFF_CODE,
  OwnerCompareQuerySchema,
  OwnerCostsSaveSchema,
  OwnerMetricsQuerySchema,
  OwnerOverviewQuerySchema,
  OwnerProfilePatchSchema,
  OwnerToplineQuerySchema,
  overviewLiveEnabled,
  ownerMetricsErrorMessage,
  PAYOUTS_LIVE_OFF_CODE,
  PNL_LIVE_OFF_CODE,
  REFUNDS_LIVE_OFF_CODE,
  TOPLINE_LIVE_OFF_CODE,
} from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  dismissOpsAlertForMember,
  listOpsAlertsForMember,
  listOpsFeedForMember,
  listOwnerRestaurants,
  proposeOpsActionForMember,
  RestaurantAgentError,
  readAccountingForMember,
  readAdsForMember,
  readChargesForMember,
  readCompareForMember,
  readDiscountsForMember,
  readDocumentsForMember,
  readMenuForMember,
  readOpsReportForMember,
  readOverviewForMember,
  readOwnerCostsForMember,
  readOwnerMetricsForMember,
  readOwnerProfileForMember,
  readPaymentsForMember,
  readPayoutsForMember,
  readPnlForMember,
  readRatingsForMember,
  readRefundsForMember,
  readToplineForMember,
  saveLicenceForMember,
  saveOwnerCostsForMember,
  snoozeOpsAlertForMember,
  updateOwnerProfileForMember,
} from "@rakazo/db";
import type { Context } from "hono";
import { Hono } from "hono";

export interface RestaurantOwnerRouteOptions {
  prisma: PrismaClient;
  getSession: (headers: Headers) => Promise<{ userId: string } | null>;
  /**
   * ECOM_OVERVIEW_LIVE_RESTAURANTS: which restaurants get the live Overview.
   * Unset or empty = none (off), "*" = all, else comma-separated restaurant ids.
   */
  overviewLiveRestaurants?: string;
  /** Test hook: the IST civil day treated as today. */
  overviewToday?: () => string;
}

/** Session route for the owner dashboard. No agent token. */
export function restaurantOwnerRoutes(options: RestaurantOwnerRouteOptions) {
  const app = new Hono();
  app.use("/api/v1/restaurants/:restaurantId/*", async (c, next) => {
    if (
      c.req.method !== "GET" &&
      c.req.method !== "HEAD" &&
      c.req.header("x-owner-view") === "readonly"
    ) {
      return ownerError(c, 403, "read_only", "This view cannot change the restaurant.");
    }
    return next();
  });
  app.get("/api/v1/restaurants", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    return c.json({ restaurants: await listOwnerRestaurants(options.prisma, session.userId) });
  });
  app.get("/api/v1/restaurants/:restaurantId/profile", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    try {
      return c.json(
        await readOwnerProfileForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
        ),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.patch("/api/v1/restaurants/:restaurantId/profile", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const body = await c.req.json().catch(() => null);
    const parsed = OwnerProfilePatchSchema.safeParse(body);
    if (!parsed.success)
      return ownerError(c, 400, "invalid_body", "That profile change is not valid.");
    try {
      return c.json(
        await updateOwnerProfileForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          parsed.data,
        ),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.use("/api/v1/restaurants/:restaurantId/ops/*", async (c, next) => {
    const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (token.startsWith(AGENT_TOKEN_PREFIX)) {
      return ownerError(c, 403, "forbidden", "An agent token cannot call this.");
    }
    return next();
  });
  app.get("/api/v1/restaurants/:restaurantId/ops/feed", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const from = c.req.query("from");
    const to = c.req.query("to");
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) {
      return ownerError(c, 400, "invalid_body", "from and to must be YYYY-MM-DD.");
    }
    try {
      return c.json(
        await listOpsFeedForMember(options.prisma, session.userId, c.req.param("restaurantId"), {
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
          ...(c.req.query("kind") ? { kind: c.req.query("kind") } : {}),
        }),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.get("/api/v1/restaurants/:restaurantId/ops/reports/:reportId", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    try {
      return c.json(
        await readOpsReportForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          c.req.param("reportId"),
        ),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.get("/api/v1/restaurants/:restaurantId/ops/alerts", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    try {
      return c.json(
        await listOpsAlertsForMember(options.prisma, session.userId, c.req.param("restaurantId"), {
          ...(c.req.query("status") ? { status: c.req.query("status") } : {}),
          ...(c.req.query("severity") ? { severity: c.req.query("severity") } : {}),
          ...(c.req.query("outletId") ? { outletId: c.req.query("outletId") } : {}),
        }),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.post("/api/v1/restaurants/:restaurantId/ops/alerts/:alertId/snooze", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    try {
      const input = OpsSnoozeSchema.parse(await c.req.json());
      return c.json(
        await snoozeOpsAlertForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          c.req.param("alertId"),
          input.days,
        ),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.post("/api/v1/restaurants/:restaurantId/ops/alerts/:alertId/dismiss", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    try {
      OpsDismissSchema.parse(await c.req.json().catch(() => ({})));
      return c.json(
        await dismissOpsAlertForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          c.req.param("alertId"),
        ),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.post("/api/v1/restaurants/:restaurantId/ops/alerts/:alertId/propose-action", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    try {
      return c.json(
        await proposeOpsActionForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          c.req.param("alertId"),
        ),
        201,
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.get("/api/v1/restaurants/:restaurantId/metrics", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const likeForLike = c.req.query("likeForLike");
    if (likeForLike !== undefined && likeForLike !== "true" && likeForLike !== "false") {
      return ownerError(c, 400, "invalid_body", "likeForLike must be true or false.");
    }
    try {
      const query = OwnerMetricsQuerySchema.parse(queryOf(c, likeForLike === "true"));
      const result = await readOwnerMetricsForMember(
        options.prisma,
        session.userId,
        c.req.param("restaurantId"),
        query,
      );
      return c.json(result);
    } catch (error) {
      const message = ownerMetricsErrorMessage(error);
      if (message) return ownerError(c, 400, "invalid_body", message);
      if (error instanceof RestaurantAgentError) {
        const status = ownerStatus(error.status);
        return ownerError(c, status, error.code, error.message);
      }
      throw error;
    }
  });
  app.get("/api/v1/restaurants/:restaurantId/overview", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    if (!overviewLiveEnabled(options.overviewLiveRestaurants, restaurantId)) {
      return ownerError(c, 409, OVERVIEW_LIVE_OFF_CODE, "Live Overview is not switched on yet.");
    }
    try {
      const query = OwnerOverviewQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: c.req.query("compare"),
        grain: c.req.query("grain"),
      });
      const today = options.overviewToday?.();
      const result = await readOverviewForMember(
        options.prisma,
        session.userId,
        restaurantId,
        query,
        ...(today ? [today] : []),
      );
      return c.json(result);
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  // Compare shares the live switch with Overview: same date picker and restaurant gate.
  app.get("/api/v1/restaurants/:restaurantId/compare", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    if (!overviewLiveEnabled(options.overviewLiveRestaurants, restaurantId)) {
      return ownerError(c, 409, COMPARE_LIVE_OFF_CODE, "Live Compare is not switched on yet.");
    }
    try {
      const query = OwnerCompareQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: c.req.query("compare"),
      });
      const today = options.overviewToday?.();
      const result = await readCompareForMember(
        options.prisma,
        session.userId,
        restaurantId,
        query,
        ...(today ? [today] : []),
      );
      return c.json(result);
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  // Topline shares the live switch with Overview: both read the same restaurant's live rows.
  app.get("/api/v1/restaurants/:restaurantId/topline", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    if (!overviewLiveEnabled(options.overviewLiveRestaurants, restaurantId)) {
      return ownerError(c, 409, TOPLINE_LIVE_OFF_CODE, "Live Topline is not switched on yet.");
    }
    try {
      const query = OwnerToplineQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: c.req.query("compare"),
        grain: c.req.query("grain"),
      });
      const today = options.overviewToday?.();
      const result = await readToplineForMember(
        options.prisma,
        session.userId,
        restaurantId,
        query,
        ...(today ? [today] : []),
      );
      return c.json(result);
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  // Payouts shares the live switch and the query with Overview: one date picker, one timeline.
  app.get("/api/v1/restaurants/:restaurantId/payouts", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    if (!overviewLiveEnabled(options.overviewLiveRestaurants, restaurantId)) {
      return ownerError(c, 409, PAYOUTS_LIVE_OFF_CODE, "Live Payouts is not switched on yet.");
    }
    try {
      const query = OwnerOverviewQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: c.req.query("compare"),
        grain: c.req.query("grain"),
      });
      const today = options.overviewToday?.();
      const result = await readPayoutsForMember(
        options.prisma,
        session.userId,
        restaurantId,
        query,
        ...(today ? [today] : []),
      );
      return c.json(result);
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  // Charges: same query and live switch as Payouts. Membership is checked before the switch.
  app.get("/api/v1/restaurants/:restaurantId/charges", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    try {
      const query = OwnerOverviewQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: c.req.query("compare"),
        grain: c.req.query("grain"),
      });
      const today = options.overviewToday?.();
      const result = await readChargesForMember(
        options.prisma,
        session.userId,
        restaurantId,
        query,
        {
          live: (id) => overviewLiveEnabled(options.overviewLiveRestaurants, id),
          ...(today ? { today } : {}),
        },
      );
      return c.json(result);
    } catch (error) {
      if (error instanceof RestaurantAgentError && error.code === CHARGES_LIVE_OFF_CODE) {
        return ownerError(c, 409, CHARGES_LIVE_OFF_CODE, error.message);
      }
      return ownerFailure(c, error);
    }
  });
  // Refunds: same query and live switch as Payouts and Charges. Membership before the switch.
  app.get("/api/v1/restaurants/:restaurantId/refunds", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    try {
      const query = OwnerOverviewQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: c.req.query("compare"),
        grain: c.req.query("grain"),
      });
      const today = options.overviewToday?.();
      const result = await readRefundsForMember(
        options.prisma,
        session.userId,
        restaurantId,
        query,
        {
          live: (id) => overviewLiveEnabled(options.overviewLiveRestaurants, id),
          ...(today ? { today } : {}),
        },
      );
      return c.json(result);
    } catch (error) {
      if (error instanceof RestaurantAgentError && error.code === REFUNDS_LIVE_OFF_CODE) {
        return ownerError(c, 409, REFUNDS_LIVE_OFF_CODE, error.message);
      }
      return ownerFailure(c, error);
    }
  });
  // Discounts: same query and live switch as Payouts, Charges and Refunds. Membership before the switch.
  app.get("/api/v1/restaurants/:restaurantId/discounts", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    try {
      const query = OwnerOverviewQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: c.req.query("compare"),
        grain: c.req.query("grain"),
      });
      const today = options.overviewToday?.();
      const result = await readDiscountsForMember(
        options.prisma,
        session.userId,
        restaurantId,
        query,
        {
          live: (id) => overviewLiveEnabled(options.overviewLiveRestaurants, id),
          ...(today ? { today } : {}),
        },
      );
      return c.json(result);
    } catch (error) {
      if (error instanceof RestaurantAgentError && error.code === DISCOUNTS_LIVE_OFF_CODE) {
        return ownerError(c, 409, DISCOUNTS_LIVE_OFF_CODE, error.message);
      }
      return ownerFailure(c, error);
    }
  });
  // P&L: same query and live switch as Payouts, Charges, Refunds and Discounts. Membership before the switch.
  app.get("/api/v1/restaurants/:restaurantId/pnl", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    try {
      const query = OwnerOverviewQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: c.req.query("compare"),
        grain: c.req.query("grain"),
      });
      const today = options.overviewToday?.();
      const result = await readPnlForMember(options.prisma, session.userId, restaurantId, query, {
        live: (id) => overviewLiveEnabled(options.overviewLiveRestaurants, id),
        ...(today ? { today } : {}),
      });
      return c.json(result);
    } catch (error) {
      if (error instanceof RestaurantAgentError && error.code === PNL_LIVE_OFF_CODE) {
        return ownerError(c, 409, PNL_LIVE_OFF_CODE, error.message);
      }
      return ownerFailure(c, error);
    }
  });
  // Accounting Summary: the same query (no comparison) and live switch as P&L. Membership before
  // the switch.
  app.get("/api/v1/restaurants/:restaurantId/accounting", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    try {
      const query = OwnerOverviewQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: "off",
      });
      const today = options.overviewToday?.();
      const result = await readAccountingForMember(
        options.prisma,
        session.userId,
        restaurantId,
        query,
        {
          live: (id) => overviewLiveEnabled(options.overviewLiveRestaurants, id),
          ...(today ? { today } : {}),
        },
      );
      return c.json(result);
    } catch (error) {
      if (error instanceof RestaurantAgentError && error.code === ACCOUNTING_LIVE_OFF_CODE) {
        return ownerError(c, 409, ACCOUNTING_LIVE_OFF_CODE, error.message);
      }
      return ownerFailure(c, error);
    }
  });
  // Settings > Your costs: owners and staff read (staff only see), only the owner saves. Same live
  // switch as P&L. Membership before the switch.
  app.get("/api/v1/restaurants/:restaurantId/owner-inputs", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    try {
      const today = options.overviewToday?.();
      return c.json(
        await readOwnerCostsForMember(options.prisma, session.userId, c.req.param("restaurantId"), {
          live: (id) => overviewLiveEnabled(options.overviewLiveRestaurants, id),
          readOnly: c.req.header("x-owner-view") === "readonly",
          ...(today ? { today } : {}),
        }),
      );
    } catch (error) {
      if (error instanceof RestaurantAgentError && error.code === COSTS_LIVE_OFF_CODE) {
        return ownerError(c, 409, COSTS_LIVE_OFF_CODE, error.message);
      }
      return ownerFailure(c, error);
    }
  });
  app.put("/api/v1/restaurants/:restaurantId/owner-inputs", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const body = await c.req.json().catch(() => null);
    const parsed = OwnerCostsSaveSchema.safeParse(body);
    if (!parsed.success) return ownerError(c, 400, "invalid_body", "Those costs are not valid.");
    try {
      const today = options.overviewToday?.();
      return c.json(
        await saveOwnerCostsForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          parsed.data,
          {
            live: (id) => overviewLiveEnabled(options.overviewLiveRestaurants, id),
            ...(today ? { today } : {}),
          },
        ),
      );
    } catch (error) {
      if (
        error instanceof RestaurantAgentError &&
        (error.code === COSTS_LIVE_OFF_CODE || error.code === COSTS_CHANGED_CODE)
      ) {
        return ownerError(c, 409, error.code, error.message);
      }
      return ownerFailure(c, error);
    }
  });
  // Ads: same query and live switch as Payouts, Charges, Refunds and Discounts. Membership before the switch.
  app.get("/api/v1/restaurants/:restaurantId/ads", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const restaurantId = c.req.param("restaurantId");
    try {
      const query = OwnerOverviewQuerySchema.parse({
        outletIds: listQuery(c, "outletIds"),
        platform: c.req.query("platform"),
        preset: c.req.query("preset"),
        from: c.req.query("from"),
        toInclusive: c.req.query("toInclusive"),
        compare: c.req.query("compare"),
        grain: c.req.query("grain"),
      });
      const today = options.overviewToday?.();
      const result = await readAdsForMember(options.prisma, session.userId, restaurantId, query, {
        live: (id) => overviewLiveEnabled(options.overviewLiveRestaurants, id),
        ...(today ? { today } : {}),
      });
      return c.json(result);
    } catch (error) {
      if (error instanceof RestaurantAgentError && error.code === ADS_LIVE_OFF_CODE) {
        return ownerError(c, 409, ADS_LIVE_OFF_CODE, error.message);
      }
      return ownerFailure(c, error);
    }
  });
  app.get("/api/v1/restaurants/:restaurantId/payments", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const outletId = c.req.query("outletId");
    try {
      return c.json(
        await readPaymentsForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          outletId && outletId !== "all" ? outletId : undefined,
          c.req.query("cycle"),
        ),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.get("/api/v1/restaurants/:restaurantId/documents", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    try {
      return c.json(
        await readDocumentsForMember(options.prisma, session.userId, c.req.param("restaurantId")),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.patch("/api/v1/restaurants/:restaurantId/documents", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const body = await c.req.json().catch(() => null);
    const parsed = LicencePatchSchema.safeParse(body);
    if (!parsed.success)
      return ownerError(c, 400, "invalid_body", "That licence date is not valid.");
    try {
      return c.json(
        await saveLicenceForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          parsed.data,
        ),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.get("/api/v1/restaurants/:restaurantId/menu", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const outletId = c.req.query("outletId");
    try {
      return c.json(
        await readMenuForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          outletId && outletId !== "all" ? outletId : undefined,
        ),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  app.get("/api/v1/restaurants/:restaurantId/ratings", async (c) => {
    const session = await options.getSession(c.req.raw.headers);
    if (!session) return ownerError(c, 401, "unauthorized", "Unauthorized");
    const outletId = c.req.query("outletId");
    try {
      return c.json(
        await readRatingsForMember(
          options.prisma,
          session.userId,
          c.req.param("restaurantId"),
          outletId && outletId !== "all" ? outletId : undefined,
        ),
      );
    } catch (error) {
      return ownerFailure(c, error);
    }
  });
  return app;
}

function queryOf(c: Context, likeForLike: boolean): unknown {
  const grain = c.req.query("grain");
  const outletIds = listQuery(c, "outletIds");
  const brandIds = listQuery(c, "brandIds");
  const breakdown = listQuery(c, "breakdown");
  const compare = c.req.query("compare");
  const compareFrom = c.req.query("compareFrom");
  const compareTo = c.req.query("compareTo");
  const includeOffers = c.req.query("includeOffers");
  return {
    platform: c.req.query("platform"),
    from: c.req.query("from"),
    to: c.req.query("to"),
    keys: listQuery(c, "keys") ?? [],
    basis: c.req.query("basis") ?? "order_date",
    likeForLike,
    ...(outletIds ? { outletIds } : {}),
    ...(brandIds ? { brandIds } : {}),
    ...(breakdown ? { breakdown } : {}),
    ...(grain ? { grain } : {}),
    ...(compare ? { compare } : {}),
    ...(compareFrom ? { compareFrom } : {}),
    ...(compareTo ? { compareTo } : {}),
    ...(includeOffers === "true" || includeOffers === "false"
      ? { includeOffers: includeOffers === "true" }
      : {}),
  };
}

function listQuery(c: Context, name: string): string[] | undefined {
  const values = c.req.queries(name);
  if (!values || values.length === 0) return undefined;
  const split = values.flatMap((value) => value.split(",")).map((value) => value.trim());
  const present = split.filter((value) => value.length > 0);
  return present.length > 0 ? present : undefined;
}

function ownerStatus(status: number): 400 | 403 | 404 | 422 {
  if (status === 403 || status === 404 || status === 422) return status;
  return 400;
}

function ownerFailure(c: Context, error: unknown) {
  if (error instanceof RestaurantAgentError) {
    const status = ownerStatus(error.status);
    return ownerError(c, status, error.code, error.message);
  }
  if (error instanceof Error && error.name === "ZodError") {
    return ownerError(c, 400, "invalid_body", "Invalid request.");
  }
  throw error;
}

function ownerError(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 422,
  code: string,
  error: string,
) {
  return c.json({ error, code }, status);
}
