# Restaurant fetch and backup on the production host

Exact-time restaurant fetch and the nightly encrypted backup on the always-on server. The private
fetch-job is installed on the host as an operator file; it is not in this repository and must not
be committed with restaurant credentials or data.

## Exact-time fetch (05:30 and 08:00 IST)

The schedule lives in `infra/ops/fetch-schedule.conf`. Nightly fetch is **05:30** and the retry is
**08:00**, both in `Asia/Kolkata` (IST, no daylight-saving shift). Those civil times are **00:00 UTC**
and **02:30 UTC**. The systemd timers use the UTC equivalents and `AccuracySec=1s`, so a host clock
set to UTC still fires at the IST minute.

1. Install the private fetch-job on the server (outside this checkout) and point at its entrypoint.
   Copy the runner to `/usr/local/sbin/ecomnomics-fetch`:

   ```bash
   sudo install -m 755 infra/ops/run-fetch-job.sh /usr/local/sbin/ecomnomics-fetch
   sudo install -m 755 infra/ops/runlock.sh /usr/local/sbin/ecomnomics-runlock
   ```

   Edit `run-fetch-job.sh` on the host only if you need a different path to `runlock.sh`, or keep
   both scripts in `/usr/local/sbin` and adjust the runner's `HERE` by installing them together,
   or install the `infra/ops` directory and point `ExecStart` at `infra/ops/run-fetch-job.sh`.

   A simple layout is to keep the repo checkout at `/srv/rakazo` and install units that call the
   checkout copies:

   ```bash
   sudo install -m 644 infra/systemd/rakazo-fetch-nightly.service \
     infra/systemd/rakazo-fetch-nightly.timer \
     infra/systemd/rakazo-fetch-retry.service \
     infra/systemd/rakazo-fetch-retry.timer \
     /etc/systemd/system/
   ```

   Then either copy the runner to `/usr/local/sbin/ecomnomics-fetch` (the unit default) or drop in
   a service override whose `ExecStart` is `/srv/rakazo/infra/ops/run-fetch-job.sh`.

2. Create a root-owned `/etc/ecomnomics/fetch.env` (mode `0600`) with no secrets in git:

   ```env
   TZ=Asia/Kolkata
   ECOMNOMICS_FETCH_JOB=/opt/ecomnomics/fetch-job/run.sh
   ECOMNOMICS_FETCH_LOCK=/var/lock/ecomnomics-fetch.lock
   ECOMNOMICS_FETCH_LOCK_STALE_SECONDS=3600
   ```

3. Enable the timers and confirm they are due at 00:00 UTC and 02:30 UTC:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now rakazo-fetch-nightly.timer rakazo-fetch-retry.timer
   systemctl list-timers rakazo-fetch-nightly.timer rakazo-fetch-retry.timer
   TZ=Asia/Kolkata date
   bash infra/ops/fetch-schedule.sh
   ```

`run-fetch-job.sh` sets `TZ=Asia/Kolkata` and starts the job under `infra/ops/runlock.sh`. The
nightly run and the 08:00 retry share one lock, so they can never overlap. A leftover lock from a
crash is taken over when the process is gone, the machine has rebooted (boot id changed), or the
lock is older than 60 minutes.

Swiggy password-only re-login stays inside the 07:55–09:00 IST window in the private fetch-job; the
timer never sends an OTP.

## Three on-time 05:30 IST starts after cutover

After the three staggered side-by-side nights (box and server) and after retiring the box routines,
verify **three straight on-time 05:30 IST starts** on the server before treating the server clock as
the source of truth. An on-time start means the timer fired and the fetch-job began within about
two minutes of 05:30 IST. Record the three journal timestamps (`journalctl -u rakazo-fetch-nightly.service`).
A late start, a skipped night, or a night that only ran at 08:00 does not count toward the three.

## Nightly backup to Google Drive

Install `infra/compose/backup-prod.sh` as in [Backup and restore](./self-host-backups.md). Schedule
it after the fetch so the snapshot includes that night's rows. Encrypt with age first (the private
key stays off the server). When `RAKAZO_BACKUP_OFFSITE_REMOTE` or `RAKAZO_BACKUP_UPLOAD_HOOK` is set,
the script copies the verified encrypted snapshot off-site. A failed upload keeps the last good
local snapshot and exits non-zero so the backup alert fires.

For Google Drive, create an rclone remote on the server (OAuth token in rclone's own config, not in
this repository or in a world-readable file):

```bash
rclone config   # type drive, name it gdrive, grant a dedicated Drive account
```

Then in `/etc/rakazo/backup.env`:

```env
RAKAZO_BACKUP_AGE_RECIPIENTS=age1exampleprimaryrecipient
RAKAZO_BACKUP_OFFSITE_REMOTE=gdrive:Ecomnomics/server-backups
RAKAZO_BACKUP_OFFSITE_KEEP=14
# Optional: RCLONE_CONFIG=/etc/rakazo/rclone.conf
```

A custom uploader can replace rclone in tests or on the host by setting `RAKAZO_BACKUP_UPLOAD_HOOK`
to an executable. The hook receives the verified snapshot directory and the off-site destination.
