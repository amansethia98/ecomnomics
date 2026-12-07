// `pnpm --filter @rakazo/api db:backfill-payout-parts [--dry-run]`: fill item total and
// packaging on payout orders stored before those columns existed, from the kept payout files.
// Reads object storage only; writes only rows whose two values rebuild the stored gross.
import { parseArgs } from "node:util";
import {
  objectStorageConfigFromEnv,
  S3ObjectStorage,
  unwrapEnvFromKeyManager,
} from "@rakazo/adapters";
import { loadRootEnv } from "@rakazo/core/node/load-root-env";
import {
  backfillPayoutOrderParts,
  createDb,
  databaseUrls,
  formatPayoutPartsSummary,
  payoutPartsParser,
  prismaPayoutPartsStore,
} from "@rakazo/db";

loadRootEnv();
await unwrapEnvFromKeyManager();

const USAGE = "Usage: backfill-payout-parts [--dry-run]";
let dryRun = false;
try {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" } } });
  dryRun = values["dry-run"] === true;
} catch {
  process.stderr.write(`${USAGE}\n`);
  process.exit(2);
}

const storageConfig = objectStorageConfigFromEnv();
if (!storageConfig) throw new Error("Set OBJECT_STORAGE_BUCKET and its credentials first");
const storage = new S3ObjectStorage(storageConfig);
const urls = databaseUrls(process.env);
const owner = createDb(urls.migrationUrl, { applicationName: "payout-parts-backfill" });

async function readKept(key: string): Promise<Uint8Array | null> {
  try {
    const chunks: Uint8Array[] = [];
    for await (const chunk of storage.get(key)) chunks.push(chunk);
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

try {
  const summary = await backfillPayoutOrderParts({
    store: prismaPayoutPartsStore(owner.prisma),
    readFile: readKept,
    parse: await payoutPartsParser(owner.prisma),
    dryRun,
    log: (line) => process.stdout.write(`${line}\n`),
  });
  process.stdout.write(`${formatPayoutPartsSummary(summary, dryRun)}\n`);
} catch (error) {
  process.stderr.write(
    `backfill-payout-parts failed: ${error instanceof Error ? error.message : "unknown error"}\n`,
  );
  process.exitCode = 1;
} finally {
  await owner.prisma.$disconnect();
  await owner.pool.end();
}
