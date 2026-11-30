#!/usr/bin/env bash
# Exclusive run lock for the restaurant fetch (and any other oneshot that must
# not overlap). A second run is refused while the holder is alive. A leftover
# lock from a crashed process, a reboot (boot id changed), or a lock older than
# RUNLOCK_STALE_SECONDS is taken over.
#
# Usage: runlock.sh LOCK_PATH -- command [args...]
set -euo pipefail

if [[ "${1:-}" == "" || "${2:-}" != "--" || "${3:-}" == "" ]]; then
  echo "usage: runlock.sh LOCK_PATH -- command [args...]" >&2
  exit 2
fi

LOCK="$1"
shift 2
STALE_SECONDS="${RUNLOCK_STALE_SECONDS:-3600}"
[[ "${STALE_SECONDS}" =~ ^[1-9][0-9]*$ ]] || {
  echo "RUNLOCK_STALE_SECONDS must be a positive whole number" >&2
  exit 2
}
BOOT_ID_FILE="${RUNLOCK_BOOT_ID_FILE:-/proc/sys/kernel/random/boot_id}"
if [[ -r "${BOOT_ID_FILE}" ]]; then
  BOOT_ID="$(tr -d "[:space:]" <"${BOOT_ID_FILE}")"
else
  BOOT_ID="unknown"
fi

LOCK_DIR="${LOCK}.holding"
META="${LOCK_DIR}/lock"

meta_field() {
  awk -F= -v key="$1" '$1 == key { print $2; exit }' "${META}"
}

is_live() {
  local pid boot started now
  [[ -f "${META}" ]] || return 1
  pid="$(meta_field pid)"
  boot="$(meta_field boot_id)"
  started="$(meta_field started_at)"
  [[ "${pid}" =~ ^[1-9][0-9]*$ ]] || return 1
  now="$(date +%s)"
  if [[ -n "${started}" && "${started}" =~ ^[0-9]+$ ]]; then
    if ((now - started > STALE_SECONDS)); then return 1; fi
  fi
  if [[ -n "${boot}" && "${BOOT_ID}" != "unknown" && "${boot}" != "${BOOT_ID}" ]]; then
    return 1
  fi
  kill -0 "${pid}" 2>/dev/null
}

write_meta() {
  umask 077
  mkdir -p "${LOCK_DIR}"
  cat >"${META}.tmp" <<META
pid=$$
boot_id=${BOOT_ID}
started_at=$(date +%s)
META
  mv "${META}.tmp" "${META}"
}

acquire() {
  if mkdir "${LOCK_DIR}" 2>/dev/null; then
    write_meta
    return 0
  fi
  if is_live; then
    echo "Another run already holds ${LOCK}" >&2
    return 75
  fi
  # Stale: process gone, boot id changed, or the lock is older than STALE_SECONDS.
  rm -rf -- "${LOCK_DIR}"
  if mkdir "${LOCK_DIR}" 2>/dev/null; then
    write_meta
    return 0
  fi
  echo "Another run already holds ${LOCK}" >&2
  return 75
}

release() {
  rm -rf -- "${LOCK_DIR}"
}

acquire || exit $?
trap release EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
"$@"
