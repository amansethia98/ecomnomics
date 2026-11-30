#!/usr/bin/env bash
# Start the operator-installed restaurant fetch-job at the exact IST times, under
# runlock so the nightly 05:30 run and the 08:00 retry can never overlap.
#
# The private fetch-job is not in this repository. Install it on the server and
# set ECOMNOMICS_FETCH_JOB to its entrypoint in /etc/ecomnomics/fetch.env.
# Do not put restaurant credentials or the private job in the public checkout.
#
# Usage: run-fetch-job.sh --mode nightly|retry
set -euo pipefail

export TZ="${TZ:-Asia/Kolkata}"
JOB="${ECOMNOMICS_FETCH_JOB:-}"
LOCK="${ECOMNOMICS_FETCH_LOCK:-/var/lock/ecomnomics-fetch.lock}"
WAIT="${ECOMNOMICS_FETCH_LOCK_WAIT_SECONDS:-1200}"

MODE=""
if [[ "${1:-}" == "--mode" ]]; then
  MODE="${2:-}"
  shift 2
  case "${MODE}" in
    nightly|retry) ;;
    *)
      echo "usage: run-fetch-job.sh --mode nightly|retry" >&2
      exit 2
      ;;
  esac
else
  echo "usage: run-fetch-job.sh --mode nightly|retry" >&2
  exit 2
fi

if [[ -z "${JOB}" ]]; then
  echo "ECOMNOMICS_FETCH_JOB is not set. Install the fetch-job on this host and point that variable at its entrypoint." >&2
  exit 1
fi
if [[ ! -x "${JOB}" ]]; then
  echo "ECOMNOMICS_FETCH_JOB is not an executable file: ${JOB}" >&2
  exit 1
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
if [[ -n "${ECOMNOMICS_RUNLOCK:-}" ]]; then
  RUNLOCK="${ECOMNOMICS_RUNLOCK}"
elif [[ -x "${HERE}/runlock.sh" ]]; then
  RUNLOCK="${HERE}/runlock.sh"
elif [[ -x "${HERE}/ecomnomics-runlock" ]]; then
  RUNLOCK="${HERE}/ecomnomics-runlock"
else
  echo "runlock.sh was not found next to this runner. Install it alongside, or set ECOMNOMICS_RUNLOCK." >&2
  exit 1
fi
export RUNLOCK_WAIT_SECONDS="${WAIT}"
exec "${RUNLOCK}" "${LOCK}" -- "${JOB}" --mode "${MODE}" "$@"
