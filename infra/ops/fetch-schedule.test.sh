#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCHED="${ROOT}/infra/ops/fetch-schedule.sh"
CONF="${ROOT}/infra/ops/fetch-schedule.conf"
UNIT_DIR="${ROOT}/infra/systemd"
fail() { echo "FAIL: $*" >&2; exit 1; }

out="$("${SCHED}" "${CONF}")"
grep -qx "TIMEZONE=Asia/Kolkata" <<<"${out}" || fail "timezone"
grep -qx "NIGHTLY=05:30" <<<"${out}" || fail "nightly IST"
grep -qx "RETRY=08:00" <<<"${out}" || fail "retry IST"
grep -qx "NIGHTLY_UTC=00:00" <<<"${out}" || fail "nightly UTC"
grep -qx "RETRY_UTC=02:30" <<<"${out}" || fail "retry UTC"
grep -qx "ACCURACY_SEC=1" <<<"${out}" || fail "accuracy"

for unit in rakazo-fetch-nightly.timer rakazo-fetch-retry.timer; do
  grep -q "AccuracySec=1s" "${UNIT_DIR}/${unit}" || fail "${unit} AccuracySec"
  grep -q "Persistent=true" "${UNIT_DIR}/${unit}" || fail "${unit} Persistent"
done
grep -Fq "OnCalendar=*-*-* 00:00:00 UTC" "${UNIT_DIR}/rakazo-fetch-nightly.timer" || fail "nightly calendar"
grep -Fq "OnCalendar=*-*-* 02:30:00 UTC" "${UNIT_DIR}/rakazo-fetch-retry.timer" || fail "retry calendar"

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
echo "fetch-schedule tests passed"
