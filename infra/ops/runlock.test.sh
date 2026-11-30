#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RUNLOCK="${ROOT}/infra/ops/runlock.sh"
fail() { echo "FAIL: $*" >&2; exit 1; }

scratch="$(mktemp -d)"
holder=""
workers=()
trap 'rm -rf "${scratch}"; kill "${holder}" "${workers[@]}" 2>/dev/null || true' EXIT
lock="${scratch}/job.lock"

# A live holder blocks a second run until wait expires; the second command never starts.
"${RUNLOCK}" "${lock}" -- bash -c "echo holding; sleep 20" >"${scratch}/holder.out" 2>"${scratch}/holder.err" &
holder=$!
for _ in $(seq 1 80); do
  [[ -f "${lock}" ]] && grep -q holding "${scratch}/holder.out" 2>/dev/null && break
  sleep 0.05
done
grep -q holding "${scratch}/holder.out" || fail "holder did not start"

set +e
RUNLOCK_WAIT_SECONDS=0 "${RUNLOCK}" "${lock}" -- echo "should-not-run" >"${scratch}/second.out" 2>"${scratch}/second.err"
second_rc=$?
set -e
[[ "${second_rc}" -eq 75 ]] || fail "overlapping run should exit 75, got ${second_rc}"
grep -q "lock_wait_timeout" "${scratch}/second.err" || fail "timeout error should mention lock_wait_timeout"
if grep -q "should-not-run" "${scratch}/second.out"; then
  fail "overlapping run started the command"
fi

# Distinct timeout after a one-second wait while the holder is still live.
set +e
RUNLOCK_WAIT_SECONDS=1 "${RUNLOCK}" "${lock}" -- echo "should-not-run-either" >"${scratch}/timeout.out" 2>"${scratch}/timeout.err"
timeout_rc=$?
set -e
[[ "${timeout_rc}" -eq 75 ]] || fail "WAIT=1 should exit 75, got ${timeout_rc}"
grep -q "lock_wait_timeout" "${scratch}/timeout.err" || fail "WAIT=1 should log lock_wait_timeout"
if grep -q "should-not-run-either" "${scratch}/timeout.out"; then
  fail "timed-out run started the command"
fi

kill "${holder}" 2>/dev/null || true
wait "${holder}" 2>/dev/null || true
holder=""

# A leftover lock file with no holder is acquired immediately (kernel released it).
"${RUNLOCK}" "${lock}" -- bash -c "echo recovered >${scratch}/recovered.out"
grep -qx recovered "${scratch}/recovered.out" || fail "idle lock file was not acquired"

# Concurrency stress: 12 parallel starts, only one critical section at a time, zero overlap.
active="${scratch}/active"
peak="${scratch}/peak"
log="${scratch}/overlap.log"
printf '0\n' >"${active}"
printf '0\n' >"${peak}"
: >"${log}"
run_one() {
  local id="$1"
  "${RUNLOCK}" "${lock}" -- bash -c '
    id="$1"
    active="$2"
    peak="$3"
    log="$4"
    now=$(date +%s%N)
    n=$(($(cat "${active}") + 1))
    printf "%s\n" "${n}" >"${active}"
    p=$(cat "${peak}")
    if ((n > p)); then printf "%s\n" "${n}" >"${peak}"; fi
    printf "start %s %s\n" "${id}" "${now}" >>"${log}"
    sleep 0.12
    printf "end %s %s\n" "${id}" "$(date +%s%N)" >>"${log}"
    printf "%s\n" "$(($(cat "${active}") - 1))" >"${active}"
  ' bash "${id}" "${active}" "${peak}" "${log}"
}
for i in $(seq 1 12); do
  run_one "${i}" &
  workers+=("$!")
done
for pid in "${workers[@]}"; do
  wait "${pid}" || fail "worker ${pid} failed"
done
workers=()
[[ "$(cat "${peak}")" == "1" ]] || fail "peak concurrent holders was $(cat "${peak}"), expected 1"
starts="$(grep -c '^start ' "${log}")"
ends="$(grep -c '^end ' "${log}")"
[[ "${starts}" -eq 12 && "${ends}" -eq 12 ]] || fail "expected 12 start/end pairs, got ${starts}/${ends}"
# Reconstruct intervals and assert they never overlap.
python3 - "${log}" << 'PY'
import sys
events = []
for line in open(sys.argv[1]):
    kind, ident, ts = line.split()
    events.append((int(ts), 1 if kind == "start" else -1, ident))
events.sort()
depth = 0
for _, delta, _ in events:
    depth += delta
    if depth > 1:
        raise SystemExit("overlapping critical sections")
    if depth < 0:
        raise SystemExit("unbalanced start/end")
if depth != 0:
    raise SystemExit("unbalanced start/end at end of log")
PY

echo "runlock tests passed"
