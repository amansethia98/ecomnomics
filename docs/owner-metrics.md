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

### Money check

`GET /api/v1/restaurants/:restaurantId/payments` is the money-check contract. Home and bots later read the same payload, including the `summary` block. There is no second numbers service and no payments screen in this PR. Query `outletId` to scope one outlet; omit it or pass `all` to include every active outlet. Query `cycle` to select one cycle id.

Q29 stays locked to the placed day (`Order Date`). Swiggy Toing and train orders stay inside that restaurant's Swiggy totals and are also listed on `categories`. `utrLast4` is four characters or `null`. A full bank reference is never returned.

Each item in `payouts` has:

- `expectedPaise` — the file net after adjustments: `netPayoutPaise` minus the sum of stored adjustment rows for that cycle. `null` when the file net is missing.
- `paidAmountPaise` — the bank figure from the payout file. `null` when that figure is not in yet. This is the only paid amount used for the check (the file-net fallback used on `bankBasis: "net"` is not treated as paid).
- `deltaPaise` — `paidAmountPaise - expectedPaise`. `null` when either figure is missing, or when the payout window is still open.
- `status` — `matched`, `short_paid`, `overpaid`, `pending_settlement`, or `cannot_tell`.
- `reason` — a plain-English sentence when status is not `matched`. `null` only on `matched`.
- `utrLast4` — four characters, or `null`.
- `bankBasis` — `paid`, `net`, or `missing`, same meaning as before.

Status rules, in order:

1. `pending_settlement` — "This payout window is still open." when cycle `to` (exclusive) is after `today`.
2. `pending_settlement` — "This payout has not settled yet." when `settlementStatus` is `pending`, `unsettled`, or `processing`, and `paidAmountPaise` is `null`.
3. `cannot_tell` — "A payout column is still waiting to be stored." when `pendingFields` still includes a net or paid column.
4. `cannot_tell` — "This cycle has no orders and no payout figures yet." when `orderCount` is `0` and both expected and paid are `null`.
5. `cannot_tell` — "The payout file is not in yet." when both expected and paid are `null`.
6. `cannot_tell` — "The file's expected net is missing, so paid cannot be checked." when expected is `null` and paid is present.
7. `cannot_tell` — "The bank or settled figure is not in yet." when paid is `null` and expected is present.
8. `matched` — paid equals expected (including a zero-order cycle where both are `0`). `deltaPaise` is `0` and `reason` is `null`.
9. `short_paid` — "Paid is ₹X less than expected." when paid is below expected. `deltaPaise` is negative.
10. `overpaid` — "Paid is ₹X more than expected." when paid is above expected. `deltaPaise` is positive.

`moneyWent` is the "where your money went" breakdown for the selected cycle. Lines, in order: `commission`, `fees`, `taxes`, `tds`, `tcs`, `ads`, `discounts`, `gst`, `complaints`, `adjustments`. Missing amounts stay `null`, never a stand-in zero. `complaints` is the locked line-C amount (`complaintsCancellationChargesPaise` / `complaintsPaise`) labelled "Complaints and cancellations". The wider Zomato "Other order level deductions" line (D) is not added to complaints; it is included on `adjustments` ("Other adjustments"). `gst` uses "GST collected", "− GST", or "GST" from `gstKind`.

`nextPayout` is `{ isEstimate: true, paise, nextDate, settledCyclesUsed }` or `null`. It is omitted (`null`) when fewer than two cycles have a bank `paidAmountPaise`. When present, `paise` is the rounded average of the newest up to four of those paid amounts, and `nextDate` is the next Thursday after `today` (if `today` is Thursday, the Thursday of the following week). `summary.nextPayout` is the same object, for Home and bots that only need the single figure. `summary` also counts `matchedCount`, `shortPaidCount`, `overpaidCount`, `pendingSettlementCount`, and `cannotTellCount` over the loaded payouts.

`weeks` covers the last 12 weeks: `from` is `today` minus 84 days, `to` is `today` plus one day (exclusive). Every `rows` entry is a stored `kind: "cycle"` or a `kind: "missing"` placeholder, each with a `status` and a `reason` when not `matched`. Mid-range and trailing gaps after the first stored cycle for that outlet and platform are `cannot_tell` with "The payout file is not in yet." Weeks before a restaurant's first stored cycle are not invented. When there are no stored payouts in the range, `rows` is empty, `allReconciled` is `true`, and `emptyReason` is "No stored payouts in this range yet." Otherwise `emptyReason` is `null` and `allReconciled` is `true` only when every row is `matched`.

`categories` lists channels on the selected cycle, including Swiggy `Toing` and `TRAIN_ORDER`, with `orders`, `grossSalesPaise`, and `netPayoutPaise`. Those orders remain inside the cycle totals.

Inactive outlets are left out of the default outlet list, same as `/metrics`. An explicit request for an inactive or unknown outlet returns 422 with `unknown_outlet` and "Outlet is not part of this restaurant." Reads run as the signed-in member in that restaurant's tenant, so another restaurant's cycles are not visible.

Existing `breakdown` and `deductions` arrays stay on the response for the selected cycle. They are not a second source of truth for the money check; `moneyWent`, `payouts[].status`, `nextPayout`, `weeks`, and `summary` are.
