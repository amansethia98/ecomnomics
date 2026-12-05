import { useEffect, useRef, useState } from "react";
import type { BlocksData } from "../blocks/data";
import type { MetricsFilter } from "../blocks/filter";
import type { MetricsSource } from "../blocks/source";
import { loadBlocksData, NotInSnapshotError } from "../blocks/source";
import { CORE_KEYS, mergeParts, OPTIONAL_KEYS, salesSource } from "./sales-model";

/**
 * The reads for one Sales filter: the core figures, then the derived ones in a
 * read of their own that is allowed to fail, so a service without them still
 * draws the screen and just leaves those cards out.
 */
export async function loadSalesData(
  filter: MetricsFilter,
  source: MetricsSource,
): Promise<BlocksData> {
  const shaped = salesSource(source);
  const [core, extra] = await Promise.all([
    loadBlocksData(filter, CORE_KEYS, shaped),
    loadBlocksData(filter, OPTIONAL_KEYS, shaped).catch(() => null),
  ]);
  if (!extra) return core;
  const split: BlocksData["split"] = {};
  for (const name of core.platforms) {
    const base = core.split[name];
    if (base) split[name] = mergeParts(base, extra.split[name]);
  }
  return { ...core, metrics: mergeParts(core.metrics, extra.metrics), split };
}

/** Loads on every filter change; a choice the source cannot answer goes back to the last one that read. */
export function useSalesData(
  source: MetricsSource,
  filter: MetricsFilter,
  setFilter: (next: MetricsFilter) => void,
) {
  const [data, setData] = useState<BlocksData | null>(null);
  const [problem, setProblem] = useState<"snapshot" | "read" | null>(null);
  const good = useRef(filter);
  const keepNotice = useRef(false);
  useEffect(() => {
    let live = true;
    loadSalesData(filter, source).then(
      (loaded) => {
        if (!live) return;
        setData(loaded);
        good.current = filter;
        if (keepNotice.current) keepNotice.current = false;
        else setProblem(null);
      },
      (error: unknown) => {
        if (!live) return;
        setProblem(error instanceof NotInSnapshotError ? "snapshot" : "read");
        if (good.current !== filter) {
          keepNotice.current = true;
          setFilter(good.current);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [filter, source, setFilter]);
  return { data, problem };
}
