import type { OwnerMetricsResponse } from "@rakazo/contracts";
import type { BlocksData } from "./data";
import type { MetricsFilter } from "./filter";
import { metricsSearch } from "./filter";
import type { NamedPlatform } from "./format";

/** One read of the numbers service, cut down to what the blocks draw. */
export type MetricsPart = Pick<
  OwnerMetricsResponse,
  | "platform"
  | "from"
  | "to"
  | "grain"
  | "lagBanner"
  | "lastCompleteDay"
  | "values"
  | "series"
  | "compare"
  | "note"
>;

/** What does not change with the filter: who, where, and the latest payout. */
export type BlocksContext = Pick<
  BlocksData,
  "restaurantName" | "today" | "hourIst" | "outlets" | "platforms" | "moneyWent"
>;

/**
 * Where the page gets numbers. The real screens will read GET
 * /restaurants/:id/metrics with the same query; the dev page swaps in made-up
 * numbers, a saved bundle of real reads, or a local copy of the service.
 */
export interface MetricsSource {
  context: BlocksContext;
  read(params: URLSearchParams): Promise<MetricsPart>;
}

/** Stable name for one read, so a saved bundle can be looked up by what the page asks. */
export function readKey(params: URLSearchParams): string {
  const get = (name: string) => params.get(name) ?? "";
  const outlets = get("outletIds").split(",").filter(Boolean).sort().join("+");
  return [get("platform"), get("from"), get("to"), get("grain"), get("compare"), outlets].join("|");
}

export class NotInSnapshotError extends Error {
  constructor(readonly key: string) {
    super(`The snapshot has no read for ${key}`);
  }
}

/** Reads the page makes for one filter: All, plus each linked platform for the split and the platform pick. */
export async function loadBlocksData(
  filter: MetricsFilter,
  keys: readonly string[],
  source: MetricsSource,
): Promise<BlocksData> {
  const { context } = source;
  const params = (platform: MetricsFilter["platform"]) =>
    metricsSearch({ ...filter, platform }, keys);
  const [all, ...named] = await Promise.all([
    source.read(params("all")),
    ...context.platforms.map((platform) => source.read(params(platform))),
  ]);
  if (!all) throw new Error("The numbers service returned nothing");
  const split: BlocksData["split"] = {};
  context.platforms.forEach((platform: NamedPlatform, index) => {
    const part = named[index];
    if (part) split[platform] = { values: part.values, series: part.series, compare: part.compare };
  });
  return { ...context, metrics: all, split };
}

/** A saved bundle of real reads, keyed by readKey. Made on the box, never in git. */
export interface SnapshotBundle {
  version: 1;
  context: BlocksContext;
  reads: Record<string, MetricsPart>;
}

export function bundleSource(bundle: SnapshotBundle): MetricsSource {
  return {
    context: bundle.context,
    async read(params) {
      const key = readKey(params);
      const part = bundle.reads[key];
      if (!part) throw new NotInSnapshotError(key);
      return part;
    },
  };
}

/** A local copy of the numbers service (box-only script) that answers the same query. */
export async function apiSource(base: string): Promise<MetricsSource> {
  const root = base.replace(/\/$/, "");
  const response = await fetch(`${root}/context`);
  if (!response.ok) throw new Error(`Local API answered ${response.status}`);
  const context = (await response.json()) as BlocksContext;
  return {
    context,
    async read(params) {
      const answer = await fetch(`${root}/metrics?${params.toString()}`);
      if (!answer.ok) throw new Error(`Local API answered ${answer.status}`);
      return (await answer.json()) as MetricsPart;
    },
  };
}

function isUrl(value: string): boolean {
  return value.startsWith("/") || /^https?:\/\//.test(value);
}

/**
 * Dev page only. `?snapshot=<url or /path>` loads a saved bundle,
 * `?api=<base url>` reads a local copy of the service, otherwise made-up numbers.
 */
export async function resolveSource(
  search: string,
  made: () => MetricsSource,
): Promise<MetricsSource> {
  const query = new URLSearchParams(search);
  const snapshot = query.get("snapshot");
  if (snapshot) {
    if (!isUrl(snapshot)) throw new Error("snapshot must be an http(s) address or a /path");
    const response = await fetch(snapshot);
    if (!response.ok) throw new Error(`Snapshot answered ${response.status}`);
    return bundleSource((await response.json()) as SnapshotBundle);
  }
  const api = query.get("api");
  if (api) {
    if (!isUrl(api)) throw new Error("api must be an http(s) address or a /path");
    return apiSource(api);
  }
  return made();
}
