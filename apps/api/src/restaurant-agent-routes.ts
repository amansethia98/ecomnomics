import { createHash, timingSafeEqual } from "node:crypto";
import type { ObjectStorage } from "@rakazo/adapter-kit";
import type { IngestMetricReportInput } from "@rakazo/contracts";
import {
  businessDayFinished,
  CheckStoredFetchesSchema,
  CreateActionSchema,
  CreateJobRunSchema,
  CreateReportSchema,
  FetchPlanQuerySchema,
  FetchRunRequestSchema,
  IngestMetricReportSchema,
  IngestPayoutReportSchema,
  indiaCivilDate,
  isIsoDate,
  ListFetchesQuerySchema,
  LogFetchSchema,
  LoginMappedOutletsQuerySchema,
  MAX_STAGING_REPORT_BYTES,
  MAX_SWIGGY_WORKBOOK_BYTES,
  METRIC_KEYS,
  OpsDeliveryRequestSchema,
  OpsRunRequestSchema,
  OutletDayRequestSchema,
  OwnerMetricsQuerySchema,
  ownerMetricsErrorMessage,
  PatchActionSchema,
  PutMetricsSchema,
  UpsertOutletDiscoveriesRequestSchema,
  unknownMetricKeyMessage,
  unknownMetricKeys,
} from "@rakazo/contracts";
import { swiggyWorkbookCsv } from "@rakazo/contracts/swiggy-workbook";
import type { PrismaClient } from "@rakazo/db";
import {
  actionFileForUpload,
  authenticateAgentToken,
  checkStoredFetches,
  createAction,
  createReport,
  ingestBusinessReport,
  ingestPayoutReport,
  ingestStagingReport,
  listMappedOutletsForLogin,
  listMetricFetches,
  listOpsAlerts,
  logMetricFetch,
  markActionFileUploaded,
  markReportFileUploaded,
  RestaurantAgentError,
  readFetchPlan,
  readLabelSummary,
  readOpsReport,
  readOwnerMetrics,
  readRestaurant,
  recordOpsDelivery,
  recordOutletDay,
  reportFileForUpload,
  requireLoginOnRestaurant,
  runAsTenant,
  runDailyOps,
  transitionAction,
  upsertFetchRun,
  upsertJobRun,
  upsertMetrics,
  upsertOutletDiscoveries,
} from "@rakazo/db";
import type { Context } from "hono";
import { Hono } from "hono";
import { requestBodyLimit } from "./request-body-limit.js";
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_TTL_MS,
  uploadSignature,
  uploadSignatureMatches,
} from "./restaurant-upload.js";

const MAX_AGENT_JSON_BYTES = 1024 * 1024;
/** Room for a workbook just over the decoded cap, base64-encoded, plus the JSON envelope. */
const MAX_METRIC_REPORT_BYTES = Math.ceil((MAX_SWIGGY_WORKBOOK_BYTES + 1024) / 3) * 4 + 16 * 1024;
const MAX_PAYOUT_REPORT_BYTES = 12 * 1024 * 1024;

type AgentEnv = { Variables: { restaurantId: string; spaceId: string; userId: string } };

export interface RestaurantAgentRouteOptions {
  prisma: PrismaClient;
  /** Signs upload URLs. Use the API auth secret. */
  uploadSecret: string;
  /** Origin the agent calls back, such as the API's public URL. */
  publicBaseUrl: string;
  objectStorage?: ObjectStorage;
}

export function restaurantAgentRoutes(options: RestaurantAgentRouteOptions) {
  const app = new Hono<AgentEnv>();
  const jsonLimit = requestBodyLimit(
    MAX_AGENT_JSON_BYTES,
    "Request body is too large.",
    "invalid_body",
  );
  const fileLimit = requestBodyLimit(
    MAX_UPLOAD_BYTES,
    "File is larger than 20 MB.",
    "invalid_body",
  );
  app.use("/agent/v1/reports/:reportId/files/:name", fileLimit);
  app.use("/agent/v1/actions/:actionId/files/:name", fileLimit);
  app.use("/agent/v1/metrics", jsonLimit);
  app.use("/agent/v1/fetches/check", jsonLimit);
  app.use("/agent/v1/fetches", jsonLimit);
  app.use(
    "/agent/v1/metric-reports",
    requestBodyLimit(MAX_METRIC_REPORT_BYTES, "Request body is too large.", "invalid_body"),
  );
  app.use(
    "/agent/v1/payout-reports",
    requestBodyLimit(MAX_PAYOUT_REPORT_BYTES, "Request body is too large.", "invalid_body"),
  );
  app.use(
    "/agent/v1/staging-reports",
    requestBodyLimit(MAX_STAGING_REPORT_BYTES, "Request body is too large.", "invalid_body"),
  );
  app.use("/agent/v1/reports", jsonLimit);
  app.use("/agent/v1/actions", jsonLimit);
  app.use("/agent/v1/actions/:actionId", jsonLimit);
  app.use("/agent/v1/runs", jsonLimit);
  app.use("/agent/v1/fetch-runs", jsonLimit);
  app.use("/agent/v1/ops/runs", jsonLimit);
  app.use("/agent/v1/outlet-days", jsonLimit);
  app.use("/agent/v1/outlet-discoveries", jsonLimit);
  app.use("/agent/v1/login-outlets", jsonLimit);
  app.use("/agent/v1/ops/reports/:reportId/deliveries", jsonLimit);

  app.use("/agent/v1/*", async (c, next) => {
    try {
      const scope = await authenticateAgentToken(options.prisma, c.req.header("authorization"));
      if (!scope) return agentError(c, 401, "unauthorized", "Unauthorized");
      c.set("restaurantId", scope.restaurantId);
      c.set("spaceId", scope.spaceId);
      c.set("userId", scope.userId);
      return await runAsTenant({ spaceId: scope.spaceId, userId: scope.userId }, () => next());
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.get("/agent/v1/restaurant", async (c) => {
    try {
      return c.json(await readRestaurant(options.prisma, scopeOf(c)));
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.get("/agent/v1/fetch-plan", async (c) => {
    try {
      const input = FetchPlanQuerySchema.parse({
        outletId: c.req.query("outletId") ?? "",
        ...(c.req.query("date") ? { date: c.req.query("date") } : {}),
      });
      return c.json(await readFetchPlan(options.prisma, scopeOf(c), input));
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/outlet-discoveries", async (c) => {
    try {
      const body = UpsertOutletDiscoveriesRequestSchema.parse(await readJson(c));
      await requireLoginOnRestaurant(options.prisma, {
        restaurantId: scopeOf(c).restaurantId,
        credentialRef: body.credentialRef,
        platform: body.platform,
      });
      const written = await upsertOutletDiscoveries(options.prisma, body);
      return c.json({ written });
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.get("/agent/v1/login-outlets", async (c) => {
    try {
      const input = LoginMappedOutletsQuerySchema.parse({
        credentialRef: c.req.query("credentialRef") ?? "",
        platform: c.req.query("platform") ?? "",
      });
      return c.json(
        await listMappedOutletsForLogin(options.prisma, {
          restaurantId: scopeOf(c).restaurantId,
          ...input,
        }),
      );
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.get("/agent/v1/fetches", async (c) => {
    try {
      const input = ListFetchesQuerySchema.parse({
        outletId: c.req.query("outletId") ?? "",
        ...(c.req.query("since") ? { since: c.req.query("since") } : {}),
        ...(c.req.query("limit") !== undefined ? { limit: c.req.query("limit") } : {}),
      });
      return c.json(await listMetricFetches(options.prisma, scopeOf(c), input));
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/fetches/check", async (c) => {
    try {
      const input = CheckStoredFetchesSchema.parse(await readJson(c));
      return c.json(await checkStoredFetches(options.prisma, scopeOf(c), input));
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/fetches", async (c) => {
    try {
      const input = LogFetchSchema.parse(await readJson(c));
      return c.json(await logMetricFetch(options.prisma, scopeOf(c), input), 201);
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.get("/agent/v1/label-summary", async (c) => {
    try {
      return c.json(await readLabelSummary(options.prisma, scopeOf(c)));
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.get("/agent/v1/metrics", async (c) => {
    try {
      const requested = c.req.queries("keys") ?? [];
      const platform = c.req.query("platform");
      const grain = c.req.query("grain");
      const listed = c.req.queries("outletIds") ?? [];
      const single = c.req.query("outletId");
      const likeForLike = c.req.query("likeForLike");
      if (likeForLike !== undefined && likeForLike !== "true" && likeForLike !== "false") {
        return agentError(c, 400, "invalid_body", "likeForLike must be true or false.");
      }
      const outletIds = listed.length > 0 ? listed : single ? [single] : undefined;
      const namedKeys = requested.length > 0;
      // Omitting keys keeps the previous call: every dictionary key, for the named outlet.
      // The placeholder key lets the shared schema check the dates. The 100-key cap applies when keys are sent.
      const compare = c.req.query("compare");
      const includeOffers = c.req.query("includeOffers");
      const input = OwnerMetricsQuerySchema.parse({
        platform: platform === "combined" ? "all" : platform,
        from: c.req.query("from"),
        to: c.req.query("to"),
        keys: namedKeys ? requested : ["delivered_orders"],
        basis: c.req.query("basis") ?? "order_date",
        likeForLike: likeForLike === "true",
        ...(outletIds ? { outletIds } : namedKeys ? {} : { outletIds: [] }),
        ...(grain ? { grain } : {}),
        ...(compare ? { compare } : {}),
        ...(includeOffers === "true" || includeOffers === "false"
          ? { includeOffers: includeOffers === "true" }
          : {}),
      });
      return c.json(
        await readOwnerMetrics(
          options.prisma,
          scopeOf(c),
          namedKeys ? input : { ...input, keys: [...METRIC_KEYS] },
        ),
      );
    } catch (error) {
      const message = ownerMetricsErrorMessage(error);
      if (message) return agentError(c, 400, "invalid_body", message);
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/payout-reports", async (c) => {
    try {
      const input = IngestPayoutReportSchema.parse(await readJson(c));
      const file = Buffer.from(input.fileBase64, "base64");
      const result = await ingestPayoutReport(
        options.prisma,
        scopeOf(c),
        { ...input, file },
        { retention: payoutRetention(options.objectStorage) },
      );
      const rejected = rejectedFile(c, result);
      if (rejected) return rejected;
      return c.json(result);
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/metric-reports", async (c) => {
    try {
      const input = IngestMetricReportSchema.parse(await readJson(c));
      const csv = csvForMetricReport(input);
      const result = await ingestBusinessReport(options.prisma, scopeOf(c), { ...input, csv });
      const rejected = rejectedFile(c, result);
      if (rejected) return rejected;
      return c.json(result);
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  /** One staged file from the fetch job (staging envelope, schemaVersion 1). */
  app.post("/agent/v1/staging-reports", async (c) => {
    try {
      const text = await c.req.text();
      if (!text.trim()) {
        throw new RestaurantAgentError("invalid_body", 400, "Send a JSON body.");
      }
      const result = await ingestStagingReport(options.prisma, scopeOf(c), text);
      if (result.status === "rejected_mismatch") {
        return c.json(
          {
            error: result.reason ?? "The file does not match the requested outlet.",
            code: "file_identity",
            importId: result.importId,
            status: result.status,
          },
          422,
        );
      }
      return c.json(result);
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.put("/agent/v1/metrics", async (c) => {
    try {
      const body = await readJson(c);
      const unknown = unknownMetricKeys(body);
      if (unknown.length > 0) {
        return agentError(c, 400, "unknown_metric_key", unknownMetricKeyMessage(unknown));
      }
      const input = PutMetricsSchema.parse(body);
      return c.json(await upsertMetrics(options.prisma, scopeOf(c), input));
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/reports", async (c) => {
    try {
      const input = CreateReportSchema.parse(await readJson(c));
      if (input.files.length > 0 && !options.objectStorage) {
        return agentError(
          c,
          503,
          "object_storage_unconfigured",
          "File uploads are not configured on this server.",
        );
      }
      const created = await createReport(options.prisma, scopeOf(c), input);
      return c.json(
        {
          reportId: created.reportId,
          uploads: created.files.map((file) =>
            signedUpload(options, scopeOf(c).restaurantId, "reports", created.reportId, file),
          ),
        },
        201,
      );
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.put("/agent/v1/reports/:reportId/files/:name", async (c) => {
    try {
      return await receiveUpload(c, options, "reports");
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/actions", async (c) => {
    try {
      const input = CreateActionSchema.parse(await readJson(c));
      if ((input.evidenceFiles?.length ?? 0) > 0 && !options.objectStorage) {
        return agentError(
          c,
          503,
          "object_storage_unconfigured",
          "File uploads are not configured on this server.",
        );
      }
      const created = await createAction(options.prisma, scopeOf(c), input);
      return c.json(
        {
          ...created.action,
          uploads: created.files.map((file) =>
            signedUpload(
              options,
              scopeOf(c).restaurantId,
              "actions",
              created.action.actionId,
              file,
            ),
          ),
        },
        201,
      );
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.patch("/agent/v1/actions/:actionId", async (c) => {
    try {
      const input = PatchActionSchema.parse(await readJson(c));
      const action = await transitionAction(
        options.prisma,
        scopeOf(c),
        c.req.param("actionId"),
        input,
      );
      return c.json(action);
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/runs", async (c) => {
    try {
      const input = CreateJobRunSchema.parse(await readJson(c));
      const run = await upsertJobRun(options.prisma, scopeOf(c), input);
      return c.json(run);
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/fetch-runs", async (c) => {
    try {
      const input = FetchRunRequestSchema.parse(await readJson(c));
      return c.json(await upsertFetchRun(options.prisma, scopeOf(c), input));
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/outlet-days", async (c) => {
    try {
      const input = OutletDayRequestSchema.parse(await readJson(c));
      return c.json(await recordOutletDay(options.prisma, scopeOf(c), input));
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/ops/runs", async (c) => {
    try {
      const input = OpsRunRequestSchema.parse(await readJson(c));
      if (input.kind !== "daily") {
        return agentError(
          c,
          400,
          "not_available",
          "Only the daily brief is available in this release.",
        );
      }
      if (!input.date || !isIsoDate(input.date)) {
        return agentError(c, 400, "invalid_body", "date must be YYYY-MM-DD.");
      }
      if (!businessDayFinished(input.date, indiaCivilDate(new Date()))) {
        return agentError(c, 409, "not_finished", "That day is not finished.");
      }
      return c.json(
        await runDailyOps(options.prisma, scopeOf(c), { date: input.date, runId: input.runId }),
      );
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.get("/agent/v1/ops/reports/:reportId/workbook", (c) => {
    return agentError(c, 404, "not_available", "This report has no workbook.");
  });

  app.get("/agent/v1/ops/reports/:reportId", async (c) => {
    try {
      return c.json(await readOpsReport(options.prisma, scopeOf(c), c.req.param("reportId")));
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.post("/agent/v1/ops/reports/:reportId/deliveries", async (c) => {
    try {
      const input = OpsDeliveryRequestSchema.parse(await readJson(c));
      await recordOpsDelivery(options.prisma, scopeOf(c), c.req.param("reportId"), input);
      return c.json({ ok: true }, 201);
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.get("/agent/v1/ops/alerts", async (c) => {
    try {
      return c.json(
        await listOpsAlerts(options.prisma, scopeOf(c), {
          ...(c.req.query("status") ? { status: c.req.query("status") } : {}),
          ...(c.req.query("severity") ? { severity: c.req.query("severity") } : {}),
          ...(c.req.query("outletId") ? { outletId: c.req.query("outletId") } : {}),
        }),
      );
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  app.put("/agent/v1/actions/:actionId/files/:name", async (c) => {
    try {
      return await receiveUpload(c, options, "actions");
    } catch (error) {
      return agentFailure(c, error);
    }
  });

  return app;
}

function scopeOf(c: Context<AgentEnv>) {
  return {
    restaurantId: c.get("restaurantId"),
    spaceId: c.get("spaceId"),
    userId: c.get("userId"),
  };
}

function signedUpload(
  options: RestaurantAgentRouteOptions,
  restaurantId: string,
  kind: "reports" | "actions",
  parentId: string,
  file: { name: string; contentType: string },
) {
  const exp = Date.now() + UPLOAD_TTL_MS;
  const sig = uploadSignature(options.uploadSecret, {
    restaurantId,
    kind,
    parentId,
    fileName: file.name,
    contentType: file.contentType,
    exp,
  });
  const url = new URL(
    `/agent/v1/${kind}/${parentId}/files/${encodeURIComponent(file.name)}`,
    options.publicBaseUrl,
  );
  url.searchParams.set("exp", String(exp));
  url.searchParams.set("sig", sig);
  return {
    name: file.name,
    contentType: file.contentType,
    method: "PUT" as const,
    uploadUrl: url.toString(),
    expiresAt: new Date(exp).toISOString(),
  };
}

async function receiveUpload(
  c: Context<AgentEnv>,
  options: RestaurantAgentRouteOptions,
  kind: "reports" | "actions",
) {
  if (!options.objectStorage) {
    return agentError(
      c,
      503,
      "object_storage_unconfigured",
      "File uploads are not configured on this server.",
    );
  }
  const parentId = c.req.param(kind === "reports" ? "reportId" : "actionId");
  const name = c.req.param("name");
  if (!parentId || !name) return agentError(c, 404, "not_found", "File not found");
  const scope = scopeOf(c);
  const file =
    kind === "reports"
      ? await reportFileForUpload(options.prisma, scope, parentId, name)
      : await actionFileForUpload(options.prisma, scope, parentId, name);
  if (!file) return agentError(c, 404, "not_found", "File not found");
  const exp = Number(c.req.query("exp"));
  const sig = c.req.query("sig") ?? "";
  if (!Number.isSafeInteger(exp) || exp < Date.now()) {
    return agentError(c, 403, "forbidden", "This upload link has expired.");
  }
  if (
    !uploadSignatureMatches(
      options.uploadSecret,
      {
        restaurantId: scope.restaurantId,
        kind,
        parentId,
        fileName: file.name,
        contentType: file.contentType,
        exp,
      },
      sig,
    )
  ) {
    return agentError(c, 403, "forbidden", "This upload link is not valid.");
  }
  const declared = c.req.header("content-length");
  if (declared && Number(declared) > MAX_UPLOAD_BYTES) {
    return agentError(c, 413, "invalid_body", "File is larger than 20 MB.");
  }
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    return agentError(c, 413, "invalid_body", "File is larger than 20 MB.");
  }
  await options.objectStorage.put(file.storageKey, yieldOnce(bytes));
  if (kind === "reports") {
    await markReportFileUploaded(options.prisma, scope, parentId, name, bytes.byteLength);
  } else {
    await markActionFileUploaded(options.prisma, scope, parentId, name, bytes.byteLength);
  }
  return c.json({ name, sizeBytes: bytes.byteLength });
}

function payoutRetention(storage: ObjectStorage | undefined) {
  if (!storage) return undefined;
  return {
    async put(input: { sha256: string; parserVersion: string; body: Uint8Array }) {
      await storage.put(`payouts/${input.parserVersion}/${input.sha256}`, yieldOnce(input.body));
    },
  };
}

async function* yieldOnce(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  yield bytes;
}

async function readJson(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) {
    throw new RestaurantAgentError("invalid_body", 400, "Send a JSON body.");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new RestaurantAgentError("invalid_body", 400, "Send a JSON body.");
  }
}

const AGENT_STATUSES = [400, 401, 403, 404, 409, 413, 422, 423, 503] as const;
type AgentHttpStatus = (typeof AGENT_STATUSES)[number];

function isAgentStatus(status: number): status is AgentHttpStatus {
  return (AGENT_STATUSES as readonly number[]).includes(status);
}

function agentError(c: Context, status: AgentHttpStatus, code: string, error: string) {
  return c.json({ error, code }, status);
}

function agentFailure(c: Context, error: unknown) {
  if (isSchemaError(error)) {
    const issue = error.issues[0];
    const path = issue?.path.map(String).join(".");
    const message = issue
      ? path
        ? `${path}: ${issue.message}`
        : issue.message
      : "Invalid request";
    return agentError(c, 400, "invalid_body", message);
  }
  const known = error instanceof RestaurantAgentError ? error : outletFailure(error);
  if (known && isAgentStatus(known.status)) {
    return agentError(c, known.status, known.code, known.message);
  }
  throw error;
}

function rejectedFile(
  c: Context,
  result: { status: string; reason: string | null; fetchId: string },
) {
  if (
    result.status !== "rejected_mismatch" &&
    result.status !== "parse_failed" &&
    result.status !== "missing_platform_id"
  ) {
    return null;
  }
  const layout = "layoutChanged" in result && result.layoutChanged === true;
  return c.json(
    {
      error: result.reason ?? "The file does not match the requested outlet.",
      code: layout ? "layout_changed" : "file_identity",
      fetchId: result.fetchId,
      status: result.status,
      ...("labels" in result && result.labels ? { labels: result.labels } : {}),
    },
    422,
  );
}

function isSchemaError(
  error: unknown,
): error is { issues: Array<{ path: Array<PropertyKey>; message: string }> } {
  if (!(error instanceof Error) || error.name !== "ZodError") return false;
  const issues = (error as { issues?: unknown }).issues;
  return Array.isArray(issues);
}

function csvForMetricReport(input: IngestMetricReportInput): string {
  if (input.format !== "xlsx") {
    if (!input.csv) {
      throw new RestaurantAgentError(
        "invalid_body",
        400,
        "Send the CSV, or the workbook and its hash.",
      );
    }
    return input.csv;
  }
  const fileBase64 = input.fileBase64;
  const rawSha256 = input.rawSha256;
  if (!fileBase64 || !rawSha256) {
    throw new RestaurantAgentError(
      "invalid_body",
      400,
      "Send the CSV, or the workbook and its hash.",
    );
  }
  const bytes = Buffer.from(fileBase64, "base64");
  if (bytes.length > MAX_SWIGGY_WORKBOOK_BYTES) {
    throw new RestaurantAgentError("file_too_large", 413, "The workbook is larger than 10 MB.");
  }
  const actual = createHash("sha256").update(bytes).digest();
  const expected = Buffer.from(rawSha256, "hex");
  if (expected.length !== actual.length || !timingSafeEqual(actual, expected)) {
    throw new RestaurantAgentError(
      "raw_hash_mismatch",
      400,
      "The file hash does not match the uploaded bytes.",
    );
  }
  const csv = swiggyWorkbookCsv(bytes);
  if (!csv) {
    throw new RestaurantAgentError("invalid_workbook", 400, "This file is not a Swiggy workbook.");
  }
  return csv;
}

function outletFailure(error: unknown): RestaurantAgentError | null {
  const message = error instanceof Error ? error.message : "";
  if (
    message.includes("outlet is not in this restaurant") ||
    message.includes("restaurant space mismatch")
  ) {
    return new RestaurantAgentError(
      "unknown_outlet",
      422,
      "Outlet is not part of this restaurant.",
    );
  }
  return null;
}
