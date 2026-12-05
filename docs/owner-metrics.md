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
- **hidden** — `offline_time_hours` and `offline_time_minutes` stay off the default Home / Kitchen list (`ownerScreen: false`). The `/metrics` API returns them when the client asks.

Weeks on this service are Monday–Sunday (`grain=week_mon_sun`). `week_sun_sat` remains as a labelled cross-check only. A custom range may be at most 400 days. `to` is exclusive.

### Comparisons

Optional query parameter `compare`:

- `previous_period` — the equally long period that ends where the requested period starts.
- `wow` — the same civil dates shifted back seven days (7–20 Nov compares with 30 Oct–13 Nov).
- `mom` — the previous calendar month when the range is exactly one month; otherwise the same dates one calendar month earlier (a day the earlier month lacks clamps to its last day).
- `same_weekday` — the same civil dates shifted back seven days.

A comparison period with no data is not zero: its figure is `null`, and `delta`, `deltaPct` and `contribution` are `null` too, so a client shows no change instead of a change from nothing.

The response includes a `compare` block with `kind`, `from`, `to`, and `values` built by the same rollup. There is no comparison block when `compare` is omitted.

`lastCompleteDay` is the last civil day in the requested window that has a stored figure. A late day _with_ a stored figure counts as complete; only an unstored late or missing day is incomplete. The service does not silently replace the requested window with that day. Headline tiles use a separate `headline` block: the last seven complete days that have sales, ending at `lastCompleteDay`. Trailing pending or unstored days stay out of that headline window.

A weekly series (`grain=week_mon_sun` or `week_sun_sat`) marks each bucket with `daysInWeek` and `isPartialWeek` (true when the bucket has fewer than 7 civil days, so a 3–4 day edge week is not mistaken for a full week). A week that has not finished yet as of `today` stays in the trend as a part week, cut at `today` (or at the query `to`, whichever comes first), so the columns add up to the window the cards total; its `isPartialWeek` is true and clients label it "so far".

### Data health on every value

Every value has a `health` field: `fresh`, `late`, `missing`, `restated`, `mixed`, or `empty`.

- A missing or late day with no stored figure is `null`, never `0`.
- A genuine `0` on a `fresh` or `restated` day stays `0`.
- `empty` means there are no stored rows in the loaded window (not that the restaurant has never had a fetch).
- `lagBanner` is computed from the requested window and `today`, even when `data_health_days` is empty or every stored `lag_banner` flag is `false`. It is `true` on Swiggy and All reads when the window includes `today`, `today - 1d` (the 48-hour / two-calendar-day lag), or `today - 2d` if Swiggy's latest stored day is behind `today - 2d` and that day is in the window. It is `false` on Swiggy and All when the window is outside that lag and Swiggy data through `today - 2d` is complete. It is `null` only on a Zomato-only read. It is metadata only; drawing a banner is Stage 5.
- `restated` is true when a later fetch replaced a stored day in the window.

Inactive outlets are left out of the default outlet list. An explicit request for an inactive or unknown outlet returns 422.

### Funnel rates

The three conversion rates (`impressions_to_menu_pct`, `menu_to_cart_pct`, `cart_to_orders_pct`) are rebuilt only from comparable days. A day is dropped from **all three** rates when it is impossible or inconsistent: `carts === 0` while `delivered_orders > 0`, funnel orders (`swiggy_funnel_orders` or Zomato `placed_orders`) are `0` while `delivered_orders > 0`, or funnel orders exceed carts. A genuine quiet day (`delivered === 0`, `carts === 0`, and funnel orders `0`) is kept, so it still feeds `impressions_to_menu_pct` and `menu_to_cart_pct`. A missing funnel field is `null`, never a stored `0`. On ingest, a Swiggy (or Zomato) day with `delivered_orders > 0` must not save lagged or missing funnel counts as `0`; those fields are stored as `null` and treated as late or missing.

### Offers

`includeOffers=true` adds an `offers` array from `offer_campaign_rows`, sliced to the requested `[from, to)` window (a comparison load does not leak earlier offer rows). Each row includes `outletId`. Missing cells stay `null`, never `0`. Offer **orders** on both the metric values and the offer rows must be a whole number and must not exceed delivered orders; an impossible figure is returned as `not_available`, not invented.

Live column names for Zomato Track offers and Swiggy Coupon Performance are confirmed in a later mapping session (outside this PR). Until then the parser keeps using generic English aliases.

### Money check

`GET /api/v1/restaurants/:restaurantId/payments` is the money-check contract. Home and bots later read the same payload, including the `summary` block. There is no second numbers service and no payments screen in this PR. Query `outletId` to scope one outlet; omit it or pass `all` to include every active outlet. Query `cycle` to select one cycle id.

Q29 stays locked to the placed day (`Order Date`). Swiggy Toing and train orders stay inside that restaurant's Swiggy totals and are also listed on `categories`. `utrLast4` is four characters or `null`. A full bank reference is never returned.

Each item in `payouts` has:

- `expectedPaise` — the file net after adjustments: `netPayoutPaise` minus the sum of stored adjustment rows for that cycle. `null` when the file net is missing.
- `paidAmountPaise` — the bank figure from the payout file. For Zomato this is Payout Breakup **Amount Settled** (the Total column, F59). When any order is still `Pending` or `Partial`, or any `Unsettled Amount` is greater than `0`, paid is left `null` even if Amount Settled prints or recovers as `0`. That avoids a false `short_paid` on an unsettled Monday-night file (or a mid-cycle workbook that still carries unsettled amounts into the next payout day). A genuine numeric `0` in that cell is kept as `0` only on a fully settled cycle with no outstanding unsettled amount (`settlementStatus` is `settled` and unsettled is `0`) and is not overwritten. When the cell is blank or an unevaluated formula (including a stale cached `0` on a formula cell) on a settled file, paid is recovered from Zomato's own F59 = D59 + E59 formula, not from a raw sum of settled order payouts. The recovery sums rupee amounts first, then rounds once to paise (half away from zero); rounding each order to paise first would drift (for example ₹64,692.21 instead of the exact F59 ₹64,692.12). D59 (Delivered) is `sum(DELIVERED & Settled order-level payouts) + sum(DELIVERED Partial/Pending payouts − Unsettled Amount) + Total Additions − Total Ads & miscellaneous services − Total Hyperpure − Total deductions`, using the Addition Deductions **Adjusted amount** column. The Total-deductions term matches the exact label `Total deductions` (it does not use `Total Deductions (A) + (B) + (C)`, which would double-count ads). E59 applies the same settlement math to `CANCELLED`, `REJECTED`, and `TIMEDOUT`, so settled cancellation refunds sit in paid, just as they sit in stored cycle `netPayoutPaise` (the sum of order-level payouts, including those refunds). Expected is that net minus adjustment rows (ads and other deductions). When outstanding/unsettled amounts are `0`, expected and paid reconcile; using D59 alone as paid would drift from expected by the cancellation-refund amount. Zomato's Order Level sheet has no separate per-order bank-paid column (it has Settlement status, Settlement date, Bank UTR, and Unsettled Amount). There is no paid figure that exists only in the payout list UI; the workbook carries it, just often only as that formula. This recovery is **Zomato-only**. Swiggy uses the annexure's summary total payout and does not run the D59/F59 fallback. `null` when that figure is not in yet, and `null` while the cycle is still pending. This is the only paid amount used for the check (the file-net fallback used on `bankBasis: "net"` is not treated as paid).
- `deltaPaise` — `paidAmountPaise - expectedPaise`. `null` when either figure is missing, when the payout window is still open, or when status is `pending_settlement`.
- `status` — `matched`, `short_paid`, `overpaid`, `pending_settlement`, or `cannot_tell`.
- `reason` — a plain-English sentence when status is not an exact `matched` figure. `null` on an exact match. When status is `matched` within the ₹1 (100 paise) rounding tolerance and `deltaPaise` is not `0`, the reason is "Matched within ₹1 rounding difference."
- `utrLast4` — four characters, or `null`.
- `bankBasis` — `paid`, `net`, or `missing`, same meaning as before.

Status rules, in order:

1. `pending_settlement` — "This payout window is still open." when cycle `to` (exclusive) is after `today`.
2. `pending_settlement` — "This payout has not settled yet." when `settlementStatus` is `pending`, `unsettled`, or `processing` (whether or not a paid figure was stored), or when outstanding unsettled amounts are still greater than `0`. A pending cycle that stored or recovered paid as `0` stays `pending_settlement`, not `short_paid`.
3. `pending_settlement` — "This payout usually settles in a few days. The file is not in yet." when the cycle has already closed (`to` is not after `today`) but it is still inside the settlement grace window: `today` is before the later of `to` plus 4 days and the known `settlementDate` (when one is stored). This is for a recently closed cycle whose payout file is not due yet.
4. `cannot_tell` — "A payout column is still waiting to be stored." when `pendingFields` still includes a net or paid column.
5. `cannot_tell` — "This cycle has no orders and no payout figures yet." when `orderCount` is `0` and both expected and paid are `null`.
6. `cannot_tell` — "The payout file is not in yet." when both expected and paid are `null`, and the cycle is past the settlement grace window (the file is overdue).
7. `cannot_tell` — "The file's expected net is missing, so paid cannot be checked." when expected is `null` and paid is present.
8. `cannot_tell` — "The bank or settled figure is not in yet." when paid is `null` and expected is present, and the cycle is past the settlement grace window.
9. `cannot_tell` — "The expected net is a charge (negative), so a ₹0 payment cannot be checked as overpaid." when `expectedPaise` is negative and `paidAmountPaise` is `0`. This is not `overpaid`.
10. `matched` — paid equals expected, or `Math.abs(deltaPaise)` is at most 100 paise (₹1). An exact match has `reason` `null`. A nonzero delta inside the tolerance has the rounding reason above, never "Paid is ₹0 less than expected." or "Paid is ₹0 more than expected." A zero-order cycle where both figures are `0` is an exact match.
11. `short_paid` — "Paid is ₹X less than expected." when paid is more than 100 paise below expected. `deltaPaise` is negative. 101 paise short is `short_paid`; 100 paise short is `matched`.
12. `overpaid` — "Paid is ₹X more than expected." when paid is more than 100 paise above expected. `deltaPaise` is positive. 101 paise over is `overpaid`; 100 paise over is `matched`.

`moneyWent` is the "where your money went" breakdown for the selected cycle. Lines, in order: `commission`, `fees`, `taxes`, `tds`, `tcs`, `ads`, `discounts`, `gst`, `complaints`, `adjustments`, `unallocated`. Missing amounts stay `null`, never a stand-in zero. `complaints` is the locked complaints-and-cancellation amount (`complaintsCancellationChargesPaise` / `complaintsPaise`) labelled "Complaints and cancellations". In current Zomato workbooks that is **Customer Compensation/Recoupment** on Order Level (and the matching Payout Breakup line), not the "Government charges" line that now carries the (C) marker, and never the wider "Other order level deductions" bucket (D). That wider D line is included on `adjustments` ("Other adjustments").

`gst` uses "GST collected", "− GST", or "GST" from `gstKind`. Collected GST is shown for information and is **not** deducted in the gross-to-expected walk (it is not a payout deduction). When `gstKind` is `deduction`, GST is subtracted with the other deductions. `unallocated` is the remainder that makes this identity hold when both gross sales and expected are present:

`expectedPaise` = `grossSalesPaise` − (discounts + commission + fees + taxes + TDS + TCS + ads + deducted GST + complaints) − other adjustments + `unallocated`.

Expected is already the file net minus every stored adjustment row, so other adjustments are subtracted in this walk, not added. Ads appear only on the ads line (the cycle ads figure or an ads adjustment row, not both). An ads adjustment is not counted again as "other adjustments".

If gross or expected is missing, `unallocated` is `null`.

`nextPayout` is `{ isEstimate: true, paise, nextDate, settledCyclesUsed, streams }` or `null`. The estimate is computed **per (platform, outlet) stream**, then summed for a combined multi-outlet or multi-platform read. A stream qualifies only when it has at least two **closed-window** (`to` is not after `today`) cycles with a bank `paidAmountPaise` greater than `0`. ₹0 paid cycles and still-open cycles are excluded and do not drag down or inflate another stream. A stream with fewer than two qualifying cycles is omitted from the sum. Each qualifying stream's `paise` is the rounded average of its newest up to four qualifying paid amounts.

`nextDate` is **not** a hardcoded Thursday for every platform, and it is **not** the latest closed cycle end plus a full cadence (that would turn a cycle that closed on 29 Nov into 6 Dec). Each stream's cadence is still measured from **all closed cycles** on that stream (including a ₹0 paid week), not only the bank-settled paid ones, so a ₹0 week does not turn a 7-day cadence into 14 days. Cadence is the spacing between the exclusive ends of the newest two closed cycles, or that latest closed cycle's own length, falling back to 7 days if the spacing cannot be measured.

The stream's `nextDate` is the next expected **settlement** date after the latest closed cycle end: a stored `settlementDate` when present, otherwise that exclusive `to` plus the measured settlement lag (median of `settlementDate - to` on closed cycles that have a settlement date, falling back to 2 days). If that date is before `today`, it is stepped forward by one cadence at a time until it is on or after `today`. On the due day itself (for example `today` is 1 Dec and the cycle is due 1 Dec) the date is left as 1 Dec, not stepped to 8 Dec. A cycle ending 29 Nov with a 2-day settlement lag therefore has `nextDate` 1 Dec, not 6 Dec. The top-level `nextDate` is the soonest of those stream dates. `streams` lists each contributing stream with `outletId`, `platform`, `paise`, `nextDate`, `settledCyclesUsed`, and `cadenceDays`. `settledCyclesUsed` on the top-level object is the sum of the stream counts.

Typical Zomato and Swiggy restaurant payouts are often weekly (and often land on a Thursday), but this estimate always follows the restaurant's own stored cycle dates rather than assuming a weekday. `summary.nextPayout` is the same object, for Home and bots that only need the single figure. `summary` also counts `matchedCount`, `shortPaidCount`, `overpaidCount`, `pendingSettlementCount`, and `cannotTellCount` over the loaded payouts. `nextPayout` is `null` when no stream qualifies.

`weeks` covers the last 12 weeks: `from` is `today` minus 84 days, `to` is `today` plus one day (exclusive). Every `rows` entry is a stored `kind: "cycle"` or a `kind: "missing"` placeholder, each with a `status` and a `reason` when not an exact `matched`. The coverage start for each (platform, outlet) stream is the later of the 12-week window start and that stream's **actual earliest stored cycle**, including a cycle older than 12 weeks (the read keeps that earliest date as the anchor even when the cycle itself sits outside the window). Leading missing weeks after that anchor and mid-range holes that are past the settlement grace window are `cannot_tell` with "The payout file is not in yet." A recently closed trailing week still inside the settlement grace window (closed, but `today` is before the later of `to` plus 4 days and the known settlement date) is `pending_settlement` with "This payout usually settles in a few days. The file is not in yet." A still-open trailing week (`to` after `today`) is `pending_settlement` with "This payout window is still open." Weeks before a stream's first stored cycle are not invented.

Missing rows cover only genuinely uncovered days. A 1-day seam (one cycle ending on 11 Oct and the next starting on 12 Oct, or exclusive ends that meet on the same day) is not a gap and must not emit a week-long missing row that overlaps a real cycle.

When there are no stored payouts and no earlier anchor in the range, `rows` is empty, `allReconciled` is `true`, and `emptyReason` is "No stored payouts in this range yet." Otherwise `emptyReason` is `null` and `allReconciled` is `true` only when every row is `matched`. The payments read loads every cycle that overlaps the 12-week window (no fixed row cap) plus the earliest stored cycle date per stream, so three or more outlets on both platforms over 12 weeks are not truncated.

`categories` lists channels on the selected cycle, including Swiggy `Toing` and `TRAIN_ORDER`, with `orders`, `grossSalesPaise`, and `netPayoutPaise`. Those orders remain inside the cycle totals.

Inactive outlets are left out of the default outlet list, same as `/metrics`. An explicit request for an inactive or unknown outlet returns 422 with `unknown_outlet` and "Outlet is not part of this restaurant." Reads run as the signed-in member in that restaurant's tenant, so another restaurant's cycles are not visible.

Existing `breakdown` and `deductions` arrays stay on the response for the selected cycle. They are not a second source of truth for the money check; `moneyWent`, `payouts[].status`, `nextPayout`, `weeks`, and `summary` are.
