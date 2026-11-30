#!/usr/bin/env bash
# Parse infra/ops/fetch-schedule.conf and print the IST/UTC trigger times.
# Used by tests and by operators checking the installed schedule.
set -euo pipefail

CONF="${1:-$(cd "$(dirname "$0")" && pwd)/fetch-schedule.conf}"
[[ -r "${CONF}" ]] || { echo "Cannot read schedule config: ${CONF}" >&2; exit 1; }

TIMEZONE=""
NIGHTLY=""
RETRY=""
NIGHTLY_UTC=""
RETRY_UTC=""
ACCURACY_SEC=""
STALE_SECONDS=""

while IFS= read -r line || [[ -n "${line}" ]]; do
  line="${line%%#*}"
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  [[ -n "${line}" ]] || continue
  key="${line%%=*}"
  value="${line#*=}"
  case "${key}" in
    TIMEZONE|NIGHTLY|RETRY|NIGHTLY_UTC|RETRY_UTC|ACCURACY_SEC|STALE_SECONDS)
      printf -v "${key}" '%s' "${value}"
      ;;
    *)
      echo "Unknown schedule key: ${key}" >&2
      exit 1
      ;;
  esac
done < "${CONF}"

hhmm='^([01][0-9]|2[0-3]):[0-5][0-9]$'
[[ "${TIMEZONE}" == "Asia/Kolkata" ]] || { echo "TIMEZONE must be Asia/Kolkata" >&2; exit 1; }
[[ "${NIGHTLY}" =~ ${hhmm} ]] || { echo "NIGHTLY must be HH:MM" >&2; exit 1; }
[[ "${RETRY}" =~ ${hhmm} ]] || { echo "RETRY must be HH:MM" >&2; exit 1; }
[[ "${NIGHTLY_UTC}" =~ ${hhmm} ]] || { echo "NIGHTLY_UTC must be HH:MM" >&2; exit 1; }
[[ "${RETRY_UTC}" =~ ${hhmm} ]] || { echo "RETRY_UTC must be HH:MM" >&2; exit 1; }
[[ "${ACCURACY_SEC}" =~ ^[1-9][0-9]*$ ]] || { echo "ACCURACY_SEC must be a positive whole number" >&2; exit 1; }
[[ "${STALE_SECONDS}" =~ ^[1-9][0-9]*$ ]] || { echo "STALE_SECONDS must be a positive whole number" >&2; exit 1; }

# IST is UTC+05:30 with no DST. Confirm the UTC counterparts match the IST clocks.
ist_to_utc() {
  local hh="${1%:*}" mm="${1#*:}"
  local minutes=$((10#${hh} * 60 + 10#${mm} - 5 * 60 - 30))
  if ((minutes < 0)); then minutes=$((minutes + 24 * 60)); fi
  printf '%02d:%02d' $((minutes / 60)) $((minutes % 60))
}

expected_nightly="$(ist_to_utc "${NIGHTLY}")"
expected_retry="$(ist_to_utc "${RETRY}")"
[[ "${NIGHTLY_UTC}" == "${expected_nightly}" ]] || {
  echo "NIGHTLY_UTC ${NIGHTLY_UTC} does not match ${NIGHTLY} IST (expected ${expected_nightly})" >&2
  exit 1
}
[[ "${RETRY_UTC}" == "${expected_retry}" ]] || {
  echo "RETRY_UTC ${RETRY_UTC} does not match ${RETRY} IST (expected ${expected_retry})" >&2
  exit 1
}

echo "TIMEZONE=${TIMEZONE}"
echo "NIGHTLY=${NIGHTLY}"
echo "RETRY=${RETRY}"
echo "NIGHTLY_UTC=${NIGHTLY_UTC}"
echo "RETRY_UTC=${RETRY_UTC}"
echo "ACCURACY_SEC=${ACCURACY_SEC}"
echo "STALE_SECONDS=${STALE_SECONDS}"
