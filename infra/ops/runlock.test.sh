#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RUNLOCK="${ROOT}/infra/ops/runlock.sh"
fail() { echo "FAIL: $*" >&2; exit 1; }

scratch="$(mktemp -d)"
holder=""
trap 'rm -rf "${scratch}"; kill "${holder}" 2>/dev/null || true' EXIT
lock="${scratch}/job.lock"
boot="${scratch}/boot_id"
echo "boot-one" >"${boot}"
export RUNLOCK_BOOT_ID_FILE="${boot}"
export RUNLOCK_STALE_SECONDS=3600

"${RUNLOCK}" "${lock}" -- bash -c "echo holding; sleep 20" >"${scratch}/holder.out" 2>"${scratch}/holder.err" &
holder=$!
for _ in $(seq 1 50); do
  [[ -f "${lock}.holding/lock" ]] && break
  sleep 0.05
done
[[ -f "${lock}.holding/lock" ]] || fail "holder did not acquire the lock"

set +e
"${RUNLOCK}" "${lock}" -- echo "should-not-run" >"${scratch}/second.out" 2>"${scratch}/second.err"
second_rc=$?
set -e
[[ "${second_rc}" -eq 75 ]] || fail "overlapping run should exit 75, got ${second_rc}"
grep -q "Another run already holds" "${scratch}/second.err" || fail "overlap error message"
if grep -q "should-not-run" "${scratch}/second.out"; then
  fail "overlapping run started the command"
fi

kill "${holder}" 2>/dev/null || true
wait "${holder}" 2>/dev/null || true
holder=""

# Stale / dead PID: a leftover lock from a process that is gone is taken over.
rm -rf -- "${lock}.holding"
mkdir -p "${lock}.holding"
cat >"${lock}.holding/lock" <<DEAD
pid=999999
boot_id=boot-one
started_at=$(date +%s)
DEAD
"${RUNLOCK}" "${lock}" -- bash -c "echo recovered >${scratch}/recovered.out"
grep -qx recovered "${scratch}/recovered.out" || fail "stale lock was not taken over"
[[ ! -d "${lock}.holding" ]] || fail "lock should be released after a successful run"

# Stale because the boot id changed (reboot), even if a pid might look live.
mkdir -p "${lock}.holding"
cat >"${lock}.holding/lock" <<REBOOT
pid=1
boot_id=boot-old
started_at=$(date +%s)
REBOOT
"${RUNLOCK}" "${lock}" -- bash -c "echo rebooted >${scratch}/reboot.out"
grep -qx rebooted "${scratch}/reboot.out" || fail "reboot-stale lock was not taken over"

echo "runlock tests passed"
