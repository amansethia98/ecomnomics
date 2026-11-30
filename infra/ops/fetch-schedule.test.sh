#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCHED="${ROOT}/infra/ops/fetch-schedule.sh"
CONF="${ROOT}/infra/ops/fetch-schedule.conf"
UNIT_DIR="${ROOT}/infra/systemd"
RUNNER="${ROOT}/infra/ops/run-fetch-job.sh"
DROPIN="${ROOT}/infra/ops/systemd/staggered-side-by-side"
fail() { echo "FAIL: $*" >&2; exit 1; }

out="$("${SCHED}" "${CONF}")"
grep -qx "TIMEZONE=Asia/Kolkata" <<<"${out}" || fail "timezone"
grep -qx "NIGHTLY=05:30" <<<"${out}" || fail "nightly IST"
grep -qx "RETRY=08:00" <<<"${out}" || fail "retry IST"
grep -qx "NIGHTLY_UTC=00:00" <<<"${out}" || fail "nightly UTC"
grep -qx "RETRY_UTC=02:30" <<<"${out}" || fail "retry UTC"
grep -qx "ACCURACY_SEC=1" <<<"${out}" || fail "accuracy"

for unit in rakazo-fetch-nightly.timer rakazo-fetch-retry.timer rakazo-backup.timer; do
  grep -q "AccuracySec=1s" "${UNIT_DIR}/${unit}" || fail "${unit} AccuracySec"
  grep -q "Persistent=false" "${UNIT_DIR}/${unit}" || fail "${unit} Persistent=false"
  if grep -q "Persistent=true" "${UNIT_DIR}/${unit}"; then
    fail "${unit} must not set Persistent=true"
  fi
done
grep -Fq "OnCalendar=*-*-* 00:00:00 UTC" "${UNIT_DIR}/rakazo-fetch-nightly.timer" || fail "nightly calendar"
grep -Fq "OnCalendar=*-*-* 02:30:00 UTC" "${UNIT_DIR}/rakazo-fetch-retry.timer" || fail "retry calendar"
grep -Fq "OnCalendar=*-*-* 03:00:00 UTC" "${UNIT_DIR}/rakazo-backup.timer" || fail "backup calendar 08:30 IST / 03:00 UTC"
if grep -q "RandomizedDelaySec" "${UNIT_DIR}/rakazo-backup.timer"; then
  fail "backup timer must fire exactly, without RandomizedDelaySec"
fi

for unit in rakazo-fetch-nightly.service rakazo-fetch-retry.service; do
  grep -Fq "TimeoutStartSec=55m" "${UNIT_DIR}/${unit}" || fail "${unit} TimeoutStartSec"
done
grep -Fq "ExecStart=/usr/local/sbin/ecomnomics-fetch --mode nightly" \
  "${UNIT_DIR}/rakazo-fetch-nightly.service" || fail "nightly --mode"
grep -Fq "ExecStart=/usr/local/sbin/ecomnomics-fetch --mode retry" \
  "${UNIT_DIR}/rakazo-fetch-retry.service" || fail "retry --mode"

# rclone may refresh OAuth tokens; ProtectSystem=strict must allow those config dirs.
grep -q "ProtectSystem=strict" "${UNIT_DIR}/rakazo-backup.service" || fail "backup ProtectSystem"
grep -Fq "ReadWritePaths=/var/backups /etc/rakazo -/root/.config/rclone" \
  "${UNIT_DIR}/rakazo-backup.service" || fail "backup ReadWritePaths for rclone config"

# Staggered side-by-side drop-ins: 05:50 / 08:20 IST and ECOM_LOGIN_OWNER=0.
grep -Fq "OnCalendar=*-*-* 00:20:00 UTC" \
  "${DROPIN}/rakazo-fetch-nightly.timer.d/override.conf" || fail "staggered nightly 00:20 UTC"
grep -Fq "OnCalendar=*-*-* 02:50:00 UTC" \
  "${DROPIN}/rakazo-fetch-retry.timer.d/override.conf" || fail "staggered retry 02:50 UTC"
for unit in rakazo-fetch-nightly.service rakazo-fetch-retry.service; do
  grep -Fxq "Environment=ECOM_LOGIN_OWNER=0" \
    "${DROPIN}/${unit}.d/override.conf" || fail "${unit} drop-in ECOM_LOGIN_OWNER=0"
done
# Clearing the original OnCalendar is required for a systemd drop-in replacement.
grep -Fxq "OnCalendar=" "${DROPIN}/rakazo-fetch-nightly.timer.d/override.conf" || fail "nightly OnCalendar reset"
grep -Fxq "OnCalendar=" "${DROPIN}/rakazo-fetch-retry.timer.d/override.conf" || fail "retry OnCalendar reset"

scratch="$(mktemp -d)"
trap 'rm -rf "${scratch}"' EXIT
sed "s/NIGHTLY=05:30/NIGHTLY=99:99/" "${CONF}" >"${scratch}/bad.conf"
if "${SCHED}" "${scratch}/bad.conf" >/dev/null 2>"${scratch}/err"; then
  fail "invalid HH:MM should be rejected"
fi
grep -q "NIGHTLY must be HH:MM" "${scratch}/err" || fail "invalid time error"

sed "s/NIGHTLY_UTC=00:00/NIGHTLY_UTC=05:30/" "${CONF}" >"${scratch}/wrong.conf"
if "${SCHED}" "${scratch}/wrong.conf" >/dev/null 2>"${scratch}/err2"; then
  fail "mismatched UTC counterpart should be rejected"
fi

# run-fetch-job.sh: refuse a non-executable job, require --mode, pass it through.
cat >"${scratch}/job.sh" << 'JOB'
#!/usr/bin/env bash
printf '%s\n' "$*" >"${JOB_OUT}"
JOB
chmod 644 "${scratch}/job.sh"
export ECOMNOMICS_FETCH_JOB="${scratch}/job.sh"
export ECOMNOMICS_FETCH_LOCK="${scratch}/fetch.lock"
export ECOMNOMICS_RUNLOCK="${ROOT}/infra/ops/runlock.sh"
export TZ=Asia/Kolkata
set +e
"${RUNNER}" --mode nightly >"${scratch}/nox.out" 2>"${scratch}/nox.err"
nox_rc=$?
set -e
[[ "${nox_rc}" -ne 0 ]] || fail "non-executable job should be rejected"
grep -q "not an executable file" "${scratch}/nox.err" || fail "missing executable-bit error"

chmod 755 "${scratch}/job.sh"
export JOB_OUT="${scratch}/job.args"
"${RUNNER}" --mode nightly
grep -qx -- "--mode nightly" "${JOB_OUT}" || fail "nightly mode was not passed to the job"
"${RUNNER}" --mode retry
grep -qx -- "--mode retry" "${JOB_OUT}" || fail "retry mode was not passed to the job"
set +e
"${RUNNER}" --mode sideways >"${scratch}/badmode.out" 2>"${scratch}/badmode.err"
bad_rc=$?
"${RUNNER}" >"${scratch}/nomode.out" 2>"${scratch}/nomode.err"
no_rc=$?
set -e
[[ "${bad_rc}" -eq 2 && "${no_rc}" -eq 2 ]] || fail "--mode must be required and validated"

echo "fetch-schedule tests passed"
