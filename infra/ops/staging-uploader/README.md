# Staging uploader (offers first)

Sends the fetch job's staged files (`<staging>/<platform>/<report>/<outletId>/*.json`) to the app's
`POST /agent/v1/staging-reports`. The private fetch job is not in this repository and is not changed:
this is a separate, standard-library-only script that only reads `staging/`, never logs in, never starts a
browser and never takes the fetch lock. It needs app commit `e1c3a824e` or later (the route and four migrations).

## What it does

- **Sends** `offers` and `offers_daily` for **Zomato** only. `ads_daily`, `items_daily` and `payout_estimate` are off until
  listed in `reports`; Swiggy files are counted as "not in yet" and never sent (no error, no alert, nothing marked covered).
- **Re-runs are safe.** It remembers accepted files (`state.json`, keyed by file path + `rowsSha256`). If that memory is lost, the
  app answers `skipped` for identical rows. A changed file is sent again and the app supersedes the changed rows; an older file
  than one already stored is `stale`.
- **Retries** a down app at 10 s, 30 s, then 90 s (4 tries per file), then stops that run (files stay in `staging/`, state is `pending`,
  an alert file is written, exit code 3). The next run picks them up. 401 / hold (423) / refused files are not hammered.
- **Routes by outlet:** each restaurant has its own token file and outlet list; a file is sent only with the token of the restaurant
  that lists its outlet. Unlisted outlets are reported, never sent with a guessed token.
- **Prunes** accepted files (plus their `.csv`/`.raw` twins) 30 days after acceptance. Unsent, refused or changed files are never pruned.
- **Token:** read from a `KEY=VALUE` file (`ECOM_AGENT_TOKEN=...`, the same format the fetch job's `token_env` file uses), sent only as
  `Authorization: Bearer`, never logged (logs are scrubbed). `https` is required except for localhost.

## Server setup (Engineer)

1. Copy `staging_uploader.py` next to the fetch job (anywhere readable); copy `uploader.example.json`, fill it in (no secrets in it).
2. Token files: `chmod 600`, one per restaurant, owned by the fetch-job user. A shared login with several restaurants: list each
   restaurant with its own `tokenFile` and `outletIds`.
3. Environment (all optional except the first):

| Variable                  | Meaning                                                                                              |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| `ECOM_UPLOADER=on`        | Enable flag. Anything else = switched off (exit 0). `--dry-run` works without it.                    |
| `ECOM_UPLOADER_CONFIG`    | Path to the JSON config (or `--config`).                                                             |
| `ECOM_API`                | App base URL (overrides `apiBase`).                                                                  |
| `ECOM_STAGING_DIR`        | Staging folder (overrides `stagingDir`).                                                             |
| `ECOM_UPLOADER_REPORTS`   | Comma list, default `offers,offers_daily`. Add `ads_daily,items_daily` later, after one clean night. |
| `ECOM_UPLOADER_PLATFORMS` | Comma list, default `zomato`. Add `swiggy` only when Swiggy access is back.                          |

4. Run once by hand (after the app update): `ECOM_UPLOADER=on python3 staging_uploader.py --config uploader.json`.
   First look without sending: `python3 staging_uploader.py --config uploader.json --dry-run`.
5. Schedule it **after** the nightly (05:50) and retry (08:20) runs, outside 05:30–08:45 (for example 09:30 and 16:00 IST). It is
   idempotent and holds its own lock, so extra runs are harmless. Only run it once the app is on `e1c3a824e` or later.
6. Files written: `stateDir/state.json`, `uploader.log`, `last-run.json`, and (when something needs a person) `alertsDir/<IST date>-staging-uploader.txt`.
   Exit codes: 0 fine, 2 bad config, 3 something waiting/refused.

Rollback: unset `ECOM_UPLOADER` (or stop the timer). Staged files stay on disk; nothing else changed.

## Read-only row-count checks (run before, after, and after a second run)

Replace `:restaurant_id` with the restaurant's id at run time. These only read.

```sql
SELECT platform, report, status, "rowCount", written, superseded, "periodStart", "periodEnd"
FROM staging_imports WHERE "restaurantId" = :restaurant_id ORDER BY "createdAt";

SELECT platform,
  count(*) FILTER (WHERE "supersededAt" IS NULL) AS current_rows,
  count(*) FILTER (WHERE "supersededAt" IS NOT NULL) AS history_rows
FROM offer_campaign_rows WHERE "restaurantId" = :restaurant_id GROUP BY platform;

SELECT platform,
  count(*) FILTER (WHERE "supersededAt" IS NULL) AS current_rows,
  count(*) FILTER (WHERE "supersededAt" IS NOT NULL) AS history_rows,
  count(DISTINCT date) FILTER (WHERE "supersededAt" IS NULL) AS days
FROM offer_daily_rows WHERE "restaurantId" = :restaurant_id GROUP BY platform;

SELECT platform, report, status, count(*) AS days
FROM staging_coverage_days WHERE "restaurantId" = :restaurant_id GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

SELECT (SELECT count(*) FROM ads_portal_daily WHERE "restaurantId" = :restaurant_id) AS ads,
       (SELECT count(*) FROM item_daily_sales WHERE "restaurantId" = :restaurant_id) AS items,
       (SELECT count(*) FROM payout_estimates WHERE "restaurantId" = :restaurant_id) AS estimates;
```

Pass: Zomato current offer rows match the file's `rowCount` (less any documented overlap skip), Swiggy counts stay at their
before values, a second run is `alreadySent` (no new `staging_imports` row), ads/items/estimates unchanged.

## Tests

`python3 infra/ops/staging-uploader/staging_uploader.test.py` (fake in-memory app, no network, made-up data).
