# Owner metrics read

`GET /api/v1/restaurants/:restaurantId/metrics`

The signed-in owner of a restaurant reads one total, and a series when `grain` is set. `GET /agent/v1/metrics` calls this same read. Omit `keys` there to return every dictionary key. The agent token is not accepted on the owner route.

Dates are civil dates in Asia/Kolkata. `to` is exclusive. `platform` is `zomato`, `swiggy`, or `all`. `basis` is `order_date` or `settlement_date`. Omit `outletIds` to include every outlet. A range longer than 400 days is rejected. More than 100 keys is rejected.

`order_date` sums business metrics and payout keys by the day the order was placed (Q29 is locked to that placed day, the `Order Date` column). Both platforms' Order Level sheets only carry `Order Date`; there is no delivery timestamp column. Daily business reports group by that same date. Adjustments are spread across the days of their own period and returned on `adjustments`. They are not added into the order totals. `settlement_date` sums settled payout orders by settlement date. `settlements` lists each settlement with the last four characters of the bank reference. `gap` is the bridge between the two views: orders that settled in this window but were placed earlier, orders placed in this window that are still pending, and the adjustments.

A value is `provisional` when its days fall in the last 7 days, a settlement in it is still pending, or Swiggy's lag banner is on. `lagBanner` is that banner. It is null when the read is not for Swiggy. `restated` is true when a stored day in that period was replaced by a later fetch. A day with no stored fetch and no figure is a missing date. It is not counted as zero. Each restaurant, platform and civil day also has a stored health row: `fresh` on the first store, `restated` when a later file replaces the numbers, `late` for a Swiggy day still inside the 48-hour lag or clamped off the requested window, or `missing` for an older day with no file. The Swiggy lag banner is set on late days.

`all` adds a key across Zomato and Swiggy only when that key is marked cross-platform. Every other key comes back once per platform. An outlet that joined during the range is included, and `note` names it and the dates it does not cover. `likeForLike=true` drops those outlets from the total. Swiggy train and Toing orders stay inside the Swiggy totals (they are not another outlet) and are also listed on `categories`.

```json
{
  "basis": "order_date",
  "platform": "all",
  "from": "2026-01-01",
  "to": "2026-01-03",
  "grain": "day",
  "likeForLike": false,
  "provisional": false,
  "lagBanner": false,
  "outlets": [
    {
      "id": "outlet_north",
      "name": "North",
      "partial": false,
      "partialDates": [],
      "included": true
    }
  ],
  "note": null,
  "values": [
    {
      "key": "delivered_orders",
      "platform": "all",
      "unit": "count",
      "kind": "sum",
      "accuracy": "exact",
      "value": 5,
      "status": "ok",
      "coverageDays": 2,
      "expectedDays": 2,
      "missingDates": [],
      "partialDates": [],
      "provisional": false,
      "restated": false
    }
  ],
  "series": [
    {
      "from": "2026-01-01",
      "to": "2026-01-02",
      "restated": false,
      "provisional": false,
      "values": [
        {
          "key": "delivered_orders",
          "platform": "all",
          "unit": "count",
          "kind": "sum",
          "accuracy": "exact",
          "value": 2,
          "status": "ok",
          "coverageDays": 1,
          "expectedDays": 1,
          "missingDates": [],
          "partialDates": [],
          "provisional": false,
          "restated": false
        }
      ],
      "adjustments": { "amountPaise": 34, "byDate": [{ "date": "2026-01-01", "amountPaise": 34 }] }
    }
  ],
  "adjustments": {
    "amountPaise": 67,
    "byDate": [
      { "date": "2026-01-01", "amountPaise": 34 },
      { "date": "2026-01-02", "amountPaise": 33 }
    ]
  },
  "gap": {
    "settledFromEarlierPaise": 0,
    "notYetSettledPaise": 0,
    "adjustmentsPaise": 67
  },
  "settlements": [],
  "categories": [
    {
      "platform": "swiggy",
      "category": "train",
      "orders": 1,
      "grossSalesPaise": 30,
      "netPayoutPaise": 10
    }
  ]
}
```

## Stage 2 numbers service (this PR)

The same `GET /api/v1/restaurants/:restaurantId/metrics` and `GET /agent/v1/metrics` read is the only numbers service. Screens, Excel downloads, and bots in later stages must use it. They must not write their own SQL.

### Shown metrics and addability

`OWNER_SHOWN_METRIC_KEYS` lists the thirty figures later owner screens will show. Each key has one "can it be added?" rule from its dictionary kind:

- **sum** — add across days (and across platforms only when the key is marked cross-platform).
- **rebuild** — rates, averages (including AOV), and similar figures are rebuilt from their parts. They are never added or simple-averaged.
- **window_only** — figures the platform only publishes for a matching day, week, or month (for example Swiggy New / Repeat / Dormant customers). A custom range returns `not_available`.
- **hidden** — `offline_time_hours` is not returned on the owner or agent `/metrics` read, even if the client asks for it. `ownerMetricLoadKeys` drops it before load on both paths.

Weeks on this service are Monday–Sunday (`grain=week_mon_sun`). `week_sun_sat` remains as a labelled cross-check only. A custom range may be at most 400 days. `to` is exclusive.

### Comparisons

Optional query parameter `compare`:

- `wow` — the equally long period that ends where the requested period starts.
- `mom` — the previous calendar month when the range is exactly one month; otherwise the equally long period ending at `from`.
- `same_weekday` — the same civil dates shifted back seven days.

The response includes a `compare` block with `kind`, `from`, `to`, and `values` built by the same rollup. There is no comparison block when `compare` is omitted.

`lastCompleteDay` is the last civil day in the requested window that has a stored figure. A late day _with_ a stored figure counts as complete; only an unstored late or missing day is incomplete. The service does not silently replace the requested window with that day. Headline tiles use a separate `headline` block: the last seven complete days that have sales, ending at `lastCompleteDay`. Trailing pending or unstored days stay out of that headline window.

A weekly series (`grain=week_mon_sun` or `week_sun_sat`) marks each bucket with `daysInWeek` and `isPartialWeek` (true when the bucket has fewer than 7 civil days, so a 3–4 day edge week is not mistaken for a full week). A week that has not finished yet as of `today` (the week's natural exclusive end is after today) is left out of the trend, including when the query `to` equals today and that last bucket is clipped.

### Data health on every value

Every value has a `health` field: `fresh`, `late`, `missing`, `restated`, `mixed`, or `empty`.

- A missing or late day with no stored figure is `null`, never `0`.
- A genuine `0` on a `fresh` or `restated` day stays `0`.
- `empty` means there are no stored rows in the loaded window (not that the restaurant has never had a fetch).
- `lagBanner` is `true` when any included Swiggy day is still inside the 48-hour lag or was clamped off the partner window, `null` on a Zomato-only read, and otherwise `false`. It is metadata only; drawing a banner is Stage 5.
- `restated` is true when a later fetch replaced a stored day in the window.

Inactive outlets are left out of the default outlet list. An explicit request for an inactive or unknown outlet returns 422.

### Offers

`includeOffers=true` adds an `offers` array from `offer_campaign_rows`, sliced to the requested `[from, to)` window (a comparison load does not leak earlier offer rows). Each row includes `outletId`. Missing cells stay `null`, never `0`. Offer **orders** on both the metric values and the offer rows must be a whole number and must not exceed delivered orders; an impossible figure is returned as `not_available`, not invented.

Live column names for Zomato Track offers and Swiggy Coupon Performance are confirmed in a later mapping session (outside this PR). Until then the parser keeps using generic English aliases.

### What the next PR (money check) will add

This PR does not finish payment reconciliation. `GET /api/v1/restaurants/:restaurantId/payments` still marks cycles as `pending_check`. The next Stage 2 PR will add expected vs paid, a short-paid flag, "where your money went," a next-payout estimate, and a reconcile-or-reason result for the last 12 weeks. Q29 stays locked to the placed day (`Order Date`).
