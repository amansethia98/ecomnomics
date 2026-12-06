/**
 * Seeds made-up live Overview restaurants for a user, for the e2e spec and local checks.
 * Run with tsx: overview-live-seed-cli.ts --email=<user email> --outlets=1,3,25 [--today=YYYY-MM-DD]
 * Prints {"restaurants":[{"outlets":n,"restaurantId":"...","outletIds":[...]}]} as JSON.
 */
import { indiaCivilDate } from "@rakazo/contracts";
import { runAsSystem } from "@rakazo/db";
import { seedDatabase, seedOverviewRestaurant } from "./overview-live-seed";

function arg(name: string): string | undefined {
  return process.argv.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3);
}

async function main() {
  const email = arg("email");
  if (!email) throw new Error("--email is required");
  const counts = (arg("outlets") ?? "3").split(",").map(Number);
  const today = arg("today") ?? indiaCivilDate(new Date());
  const { prisma, pool } = seedDatabase();
  try {
    const user = await runAsSystem("overview live seed user", () =>
      prisma.user.findFirst({ where: { email }, select: { id: true } }),
    );
    if (!user) throw new Error("No user with that email");
    const restaurants = [];
    for (const outlets of counts) {
      const seeded = await seedOverviewRestaurant(prisma, {
        userId: user.id,
        outlets,
        today,
        name: outlets === 1 ? "Sample Tiffin House" : `Sample Kitchen Group ${outlets}`,
        withEmptyOutlet: outlets === 3,
      });
      restaurants.push({ outlets, ...seeded });
    }
    process.stdout.write(`${JSON.stringify({ restaurants })}\n`);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
