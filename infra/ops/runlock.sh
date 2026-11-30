#!/usr/bin/env bash
# Exclusive run lock using flock(1) on a lock file descriptor. The kernel
# releases the lock when this process exits, including on crash or reboot.
# A live holder can never have the lock stolen.
#
# Usage: runlock.sh LOCK_PATH -- command [args...]
#
# Waits up to RUNLOCK_WAIT_SECONDS (default 1200, twenty minutes) for the lock.
# On timeout, prints a lock_wait_timeout line and exits 75 (EX_TEMPFAIL).
set -euo pipefail

if [[ "${1:-}" == "" || "${2:-}" != "--" || "${3:-}" == "" ]]; then
  echo "usage: runlock.sh LOCK_PATH -- command [args...]" >&2
  exit 2
fi

LOCK="$1"
shift 2
WAIT="${RUNLOCK_WAIT_SECONDS:-1200}"
[[ "${WAIT}" =~ ^[0-9]+$ ]] || {
  echo "RUNLOCK_WAIT_SECONDS must be a whole number of seconds" >&2
  exit 2
}

umask 077
lock_dir="$(dirname -- "${LOCK}")"
mkdir -p -- "${lock_dir}"

# Open (or create) the lock file and hold it on fd 9 for the life of this
# process. Inherited across the command; closed automatically on exit.
exec 9>>"${LOCK}"
if ! flock -w "${WAIT}" 9; then
  echo "lock_wait_timeout: another run still holds ${LOCK}" >&2
  exit 75
fi

trap 'exit 143' TERM
trap 'exit 130' INT
"$@"
