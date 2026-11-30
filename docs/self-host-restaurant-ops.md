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
   # Optional. Seconds to wait for a still-running fetch (default 1200).
   # ECOMNOMICS_FETCH_LOCK_WAIT_SECONDS=1200
   ```

3. Enable the timers and confirm they are due at 00:00 UTC and 02:30 UTC:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now rakazo-fetch-nightly.timer rakazo-fetch-retry.timer
   systemctl list-timers rakazo-fetch-nightly.timer rakazo-fetch-retry.timer
   TZ=Asia/Kolkata date
   bash infra/ops/fetch-schedule.sh
   ```

`run-fetch-job.sh` sets `TZ=Asia/Kolkata`, checks that the fetch-job is executable, and starts it
under `infra/ops/runlock.sh` with `--mode nightly` or `--mode retry` (the systemd units pass that
flag). The nightly run and the 08:00 retry share one `flock` on the lock file, so they can never
overlap. The kernel releases the lock when the process exits, including after a crash or reboot; a
live holder can never have the lock stolen. If the other run is still going, `runlock.sh` waits up
to 20 minutes (`RUNLOCK_WAIT_SECONDS`, default 1200) and then exits `75` with a `lock_wait_timeout`
log line. The oneshot fetch services also set `TimeoutStartSec=55m` so a hung run cannot block the
08:00 retry forever. Both fetch timers use `AccuracySec=1s` and `Persistent=false`, so a missed
night never fires late or together with another run at boot.

Swiggy password-only re-login stays inside the 07:55–09:00 IST window in the private fetch-job; the
timer never sends an OTP.

## Staggered side-by-side nights (3-night validation)

For the three side-by-side nights, the server must not collide with the box routines in Swiggy.
Install the drop-ins in `infra/ops/systemd/staggered-side-by-side/` so the server starts at
**05:50 IST** and **08:20 IST** (`00:20 UTC` and `02:50 UTC`) and the fetch job receives
`ECOM_LOGIN_OWNER=0`:

```bash
for unit in rakazo-fetch-nightly.timer rakazo-fetch-retry.timer \
            rakazo-fetch-nightly.service rakazo-fetch-retry.service; do
  sudo install -d "/etc/systemd/system/${unit}.d"
  sudo install -m 644 "infra/ops/systemd/staggered-side-by-side/${unit}.d/override.conf" \
    "/etc/systemd/system/${unit}.d/override.conf"
done
sudo systemctl daemon-reload
sudo systemctl restart rakazo-fetch-nightly.timer rakazo-fetch-retry.timer
systemctl cat rakazo-fetch-nightly.timer rakazo-fetch-retry.timer \
  rakazo-fetch-nightly.service rakazo-fetch-retry.service
```

Confirm the merged units show `00:20:00 UTC`, `02:50:00 UTC`, and `Environment=ECOM_LOGIN_OWNER=0`.
After the three nights, remove those drop-ins, run `daemon-reload`, and restart the timers so the
schedule returns to 05:30 / 08:00 IST before the on-time verification below.

## Three on-time 05:30 IST starts after cutover

After the three staggered side-by-side nights (box and server) and after retiring the box routines,
verify **three straight on-time 05:30 IST starts** on the server before treating the server clock as
the source of truth. An on-time start means the timer fired and the fetch-job began within about
two minutes of 05:30 IST. Record the three journal timestamps (`journalctl -u rakazo-fetch-nightly.service`).
A late start, a skipped night, or a night that only ran at 08:00 does not count toward the three.

## Nightly backup to Google Drive

Install `infra/compose/backup-prod.sh` as in [Backup and restore](./self-host-backups.md). The
supplied `rakazo-backup.timer` fires at **08:30 IST** (`03:00 UTC`, after the 08:00 retry) with
`AccuracySec=1s` and `Persistent=false`, so the snapshot includes that night's rows and a missed
run never fires late at boot. Encrypt with age first (the private key stays off the server). When
`RAKAZO_BACKUP_OFFSITE_REMOTE` or `RAKAZO_BACKUP_UPLOAD_HOOK` is set, the script copies the verified
encrypted snapshot off-site. A failed upload keeps the last good local snapshot and exits non-zero
so the backup alert fires.

For Google Drive, create an rclone remote on the server (OAuth token in rclone's own config, not in
this repository or in a world-readable file):

```bash
rclone config   # type drive, name it gdrive, grant a dedicated Drive account
```

The backup service uses `ProtectSystem=strict` and allows writes to `/var/backups`, `/etc/rakazo`,
and `/root/.config/rclone` (the last path is ignored if it does not exist) so rclone can refresh
Drive OAuth tokens in its config. If `RCLONE_CONFIG` points somewhere else, add that directory in a
systemd drop-in `ReadWritePaths=`.

Then in `/etc/rakazo/backup.env`:

```env
RAKAZO_BACKUP_AGE_RECIPIENTS=age1exampleprimaryrecipient
RAKAZO_BACKUP_OFFSITE_REMOTE=gdrive:Ecomnomics/server-backups
RAKAZO_BACKUP_OFFSITE_KEEP=14
# Optional: RCLONE_CONFIG=/etc/rakazo/rclone.conf
```

A custom uploader can replace rclone in tests or on the host by setting `RAKAZO_BACKUP_UPLOAD_HOOK`
to an executable. The hook receives the verified snapshot directory and the off-site destination.
