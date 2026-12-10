import { addIsoDays } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { createDb, createOutlet, ensureRestaurant, runAsSystem } from "@rakazo/db";

/** Made-up outlet names. No real restaurant, id, phone or licence number. */
const OUTLET_NAMES = [
  "Alpha Road",
  "Beta Market",
  "Gamma Lane",
  "Delta Square",
  "Echo Park",
  "Foxtrot Street",
  "Golf Avenue",
  "Hotel Circle",
  "India Gate Road",
  "Juliet Plaza",
  "Kilo Bazaar",
  "Lima Corner",
  "Mike Nagar",
  "November Mall",
  "Oscar Colony",
  "Papa Junction",
  "Quebec Lane",
  "Romeo Chowk",
  "Sierra Heights",
  "Tango Point",
  "Uniform Vihar",
  "Victor Enclave",
  "Whiskey Ring",
  "Xray Bagh",
  "Yankee Ganj",
];

export type SeedOptions = {
  userId: string;
  /** Outlets with data. One extra outlet with no data is added when `withEmptyOutlet`. */
  outlets: number;
  today: string;
  name?: string;
  withEmptyOutlet?: boolean;
  /** Days of daily history to store, ending yesterday (Zomato) / three days ago (Swiggy). */
  days?: number;
};

function dayIndex(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}

function weekStart(day: string, weekday: number): string {
  const current = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addIsoDays(day, -((current - weekday + 7) % 7));
}

/**
 * Seeds one made-up restaurant the user owns, with daily facts for both apps
 * (Swiggy two days behind), paid and pending payout weeks, and a few cancelled
 * orders. Returns the restaurant and outlet ids.
 */
export async function seedOverviewRestaurant(
  ownerDb: PrismaClient,
  options: SeedOptions,
): Promise<{ restaurantId: string; outletIds: string[] }> {
  const stamp = `${options.userId.slice(0, 12)}-${options.outlets}-${Date.now()}`;
  const span = options.days ?? 200;
  return runAsSystem("overview live seed", async () => {
    const org = `olv-org-${stamp}`;
    const space = `olv-space-${stamp}`;
    await ownerDb.organization.create({
      data: { id: org, name: "Sample org", slug: org, createdAt: new Date() },
    });
    await ownerDb.member.create({
      data: {
        id: `${org}-m`,
        organizationId: org,
        userId: options.userId,
        role: "owner",
        createdAt: new Date(),
      },
    });
    await ownerDb.space.create({
      data: {
        id: space,
        organizationId: org,
        name: "Sample space",
        createdByUserId: options.userId,
      },
    });
    await ownerDb.spaceMember.create({
      data: {
        id: `${space}-sm`,
        spaceId: space,
        userId: options.userId,
        organizationId: org,
        role: "owner",
        createdAt: new Date(),
      },
    });
    const restaurant = await ensureRestaurant(ownerDb, {
      spaceId: space,
      name: options.name ?? "Sample Tiffin House",
    });
    const outletIds: string[] = [];
    // Platform ids are unique across live outlets, so each seed gets its own made-up range.
    const base = 100_000 + Math.floor(Math.random() * 800_000);
    const total = options.outlets + (options.withEmptyOutlet ? 1 : 0);
    for (let n = 0; n < total; n++) {
      const outlet = await createOutlet(ownerDb, restaurant.id, {
        name: OUTLET_NAMES[n] ?? `Branch ${n + 1}`,
        city: "Testcity",
        zomatoResId: `9${base + n * 2}`,
        swiggyRid: `9${base + n * 2 + 1}`,
      });
      outletIds.push(outlet.id);
    }
    const yesterday = addIsoDays(options.today, -1);
    const swiggyLast = addIsoDays(options.today, -3);
    const rows: unknown[] = [];
    for (let n = 0; n < options.outlets; n++) {
      const outletId = outletIds[n] ?? "";
      const size = 1 + ((n * 7) % 5) * 0.35;
      for (const platform of ["zomato", "swiggy"] as const) {
        const last = platform === "zomato" ? yesterday : swiggyLast;
        for (let back = span; back >= 0; back--) {
          const day = addIsoDays(last, -back);
          const i = dayIndex(day);
          const weekly = 1 + 0.35 * Math.sin((i % 7) * 0.9) + 0.15 * Math.sin(i / 11);
          const orders = Math.max(0, Math.round((platform === "zomato" ? 24 : 18) * size * weekly));
          const aov = platform === "zomato" ? 47_500 + (i % 9) * 900 : 44_000 + (i % 5) * 1_100;
          const values: Array<[string, number]> = [
            [platform === "zomato" ? "ops_sales_paise" : "swiggy_net_sales_paise", orders * aov],
            ["delivered_orders", orders],
            ["discount_paise", Math.round(orders * aov * 0.12)],
          ];
          if (platform === "zomato")
            values.push(["ad_spend_paise", Math.round(orders * aov * 0.08)]);
          for (const [key, value] of values) {
            const start = new Date(`${day}T00:00:00.000Z`);
            rows.push({
              restaurantId: restaurant.id,
              spaceId: space,
              outletId,
              platform,
              granularity: "day",
              periodStart: start,
              periodEnd: new Date(start.getTime() + 86_400_000),
              key,
              value,
              runId: "overview-live-seed",
              source: "fixture",
              capturedAt: new Date(),
              rowRole: "fact",
            });
          }
        }
      }
    }
    for (let i = 0; i < rows.length; i += 5_000) {
      await ownerDb.metricValue.createMany({
        data: rows.slice(i, i + 5_000) as NonNullable<
          Parameters<typeof ownerDb.metricValue.createMany>[0]
        >["data"],
      });
    }

    // Payout weeks: Zomato Monday–Sunday, Swiggy Sunday–Saturday. The newest week is out but unpaid.
    const cycles: unknown[] = [];
    const orders: unknown[] = [];
    const zomatoNewest = addIsoDays(weekStart(yesterday, 1), -7);
    const swiggyNewest = addIsoDays(weekStart(swiggyLast, 0), -7);
    for (let n = 0; n < options.outlets; n++) {
      const outletId = outletIds[n] ?? "";
      const size = 1 + ((n * 7) % 5) * 0.35;
      for (const platform of ["zomato", "swiggy"] as const) {
        const newest = platform === "zomato" ? zomatoNewest : swiggyNewest;
        for (let w = 0; w < 10; w++) {
          const start = addIsoDays(newest, -7 * w);
          const gross = Math.round(
            (platform === "zomato" ? 1_350_000 : 1_250_000) * size * (1 + (w % 3) * 0.05),
          );
          const paid = w > 0;
          const cycleId = `olv-${platform}-${n}-${w}-${stamp}`;
          cycles.push({
            restaurantId: restaurant.id,
            spaceId: space,
            outletId,
            platform,
            cycleId,
            cycleStart: new Date(`${start}T00:00:00.000Z`),
            cycleEnd: new Date(`${addIsoDays(start, 7)}T00:00:00.000Z`),
            settlementStatus: paid ? "settled" : "pending",
            grossSalesPaise: gross,
            commissionPaise: Math.round(gross * 0.18),
            platformFeesPaise: Math.round(gross * 0.03),
            taxesPaise: Math.round(gross * 0.04),
            tdsPaise: Math.round(gross * 0.01),
            tcsPaise: Math.round(gross * 0.005),
            complaintsCancellationChargesPaise: Math.round(gross * 0.004),
            adSpendPaise: platform === "swiggy" ? Math.round(gross * 0.11) : null,
            paidAmountPaise: paid
              ? Math.round(gross * (platform === "zomato" ? 0.445 : 0.36))
              : null,
          });
          if (!paid) continue;
          // A paid week's payout file lists its orders: one delivered order a day here.
          for (let d = 0; d < 7; d++) {
            const day = addIsoDays(start, d);
            orders.push({
              restaurantId: restaurant.id,
              spaceId: space,
              outletId,
              platform,
              platformOrderId: `olv-day-${platform}-${n}-${w}-${d}-${stamp}`,
              orderDate: new Date(`${day}T00:00:00.000Z`),
              cycleId,
              cycleStart: new Date(`${start}T00:00:00.000Z`),
              cycleEnd: new Date(`${addIsoDays(start, 7)}T00:00:00.000Z`),
              settlementStatus: "settled",
              orderStatus: "DELIVERED",
              grossSalesPaise: Math.round(gross / 7),
              commissionPaise: Math.round((gross / 7) * 0.18),
              platformFeesPaise: Math.round((gross / 7) * 0.03),
              taxesPaise: Math.round((gross / 7) * 0.04),
              tdsPaise: Math.round((gross / 7) * 0.01),
              tcsPaise: Math.round((gross / 7) * 0.005),
              complaintsCancellationChargesPaise: Math.round((gross / 7) * 0.004),
              netPayoutPaise: Math.round((gross / 7) * (platform === "zomato" ? 0.58 : 0.52)),
            });
          }
          orders.push({
            restaurantId: restaurant.id,
            spaceId: space,
            outletId,
            platform,
            platformOrderId: `olv-ord-${platform}-${n}-${w}-${stamp}`,
            orderDate: new Date(`${start}T00:00:00.000Z`),
            cycleId,
            cycleStart: new Date(`${start}T00:00:00.000Z`),
            cycleEnd: new Date(`${addIsoDays(start, 7)}T00:00:00.000Z`),
            settlementStatus: "settled",
            orderStatus: "CANCELLED",
            netPayoutPaise: 18_000 + w * 1_000,
          });
        }
      }
    }
    if (cycles.length > 0) {
      await ownerDb.payoutCycle.createMany({
        data: cycles as NonNullable<Parameters<typeof ownerDb.payoutCycle.createMany>[0]>["data"],
      });
      await ownerDb.payoutOrder.createMany({
        data: orders as NonNullable<Parameters<typeof ownerDb.payoutOrder.createMany>[0]>["data"],
      });
    }
    return { restaurantId: restaurant.id, outletIds };
  });
}

/** Opens the migration-role database the e2e harness set up. */
export function seedDatabase() {
  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url) throw new Error("DATABASE_MIGRATION_URL is not set; run through the e2e harness");
  return createDb(url);
}
