import type { OwnerProfile } from "@rakazo/contracts";
import { indiaCivilDate } from "@rakazo/contracts";
import type { MetricsPart, MetricsSource } from "../blocks/source";

/** The clock hour in India (0-23), the one the platforms' morning runs are told in. */
export function indiaHour(now: Date): number {
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hour12: false,
  }).format(now);
  return Number(hour) % 24;
}

/** The numbers source for the real Sales screen: GET /api/v1/restaurants/:id/metrics, same query as the dev page. */
export function ownerMetricsSource(
  restaurantId: string,
  profile: OwnerProfile,
  options: { readOnly?: boolean; fetcher?: typeof fetch; now?: Date } = {},
): MetricsSource {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? new Date();
  const linked = new Set<"zomato" | "swiggy">();
  for (const outlet of profile.outlets) {
    for (const connection of outlet.connections) {
      if (connection.status !== "not_connected") linked.add(connection.platform);
    }
  }
  return {
    context: {
      restaurantName: profile.restaurant.name,
      today: indiaCivilDate(now),
      hourIst: indiaHour(now),
      outlets: profile.outlets.map((outlet) => ({ id: outlet.id, name: outlet.name })),
      platforms: (["zomato", "swiggy"] as const).filter((name) => linked.has(name)),
      moneyWent: null,
    },
    async read(params) {
      const headers = new Headers();
      if (options.readOnly) headers.set("x-owner-view", "readonly");
      const response = await fetcher(
        `/api/v1/restaurants/${restaurantId}/metrics?${params.toString()}`,
        { headers, credentials: "include" },
      );
      if (!response.ok) throw new Error(String(response.status));
      return (await response.json()) as MetricsPart;
    },
  };
}
