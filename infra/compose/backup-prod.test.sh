#!/usr/bin/env bash
# Offline tests for encrypted backup, upload-hook wiring, retention, failed dumps,
# and the restore drill. Production scripts stay clean: this harness stubs docker
# (and pg_restore) on PATH. It does not talk to a live database or Drive account.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BACKUP="${ROOT}/infra/compose/backup-prod.sh"
DRILL="${ROOT}/infra/compose/backup-drill.sh"
fail() { echo "FAIL: $*" >&2; exit 1; }

command -v age >/dev/null || { echo "age is required for backup-prod tests" >&2; exit 1; }
command -v age-keygen >/dev/null || { echo "age-keygen is required for backup-prod tests" >&2; exit 1; }

scratch="$(mktemp -d)"
trap 'rm -rf "${scratch}"' EXIT
install -d -m 700 "${scratch}/src" "${scratch}/backups" "${scratch}/offsite" "${scratch}/bin" "${scratch}/deploy"
printf 'fixture-appdata\n' >"${scratch}/src/menu.txt"
printf 'fixture-dump-body\n' >"${scratch}/dump.bin"
# Dummy compose/env so a mistaken real docker would still stay inside the scratch tree.
: >"${scratch}/deploy/.env"
install -d "${scratch}/deploy/infra/compose"
: >"${scratch}/deploy/infra/compose/docker-compose.prod.yml"
age-keygen -o "${scratch}/backup.key" >/dev/null 2>"${scratch}/keygen.err"
recipient="$(awk '/^Public key:/{print $3}' "${scratch}/keygen.err")"
[[ "${recipient}" == age1* ]] || fail "age-keygen did not print a public key"

# Stub docker: locate /data and stream a fixture dump / verifier without a live stack.
cat >"${scratch}/bin/docker" << 'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "inspect" ]]; then
  printf '%s\n' "${FAKE_APPDATA:?}"
  exit 0
fi
if [[ "${1:-}" == "compose" ]]; then
  if [[ " $* " == *" ps "* ]]; then
    printf 'fake-api-container\n'
    exit 0
  fi
  if [[ " $* " == *" exec "* ]]; then
    if [[ "$*" == *pg_dump* ]]; then
      if [[ "${FAIL_DUMP:-}" == 1 ]]; then
        echo "pg_dump failed" >&2
        exit 2
      fi
      if [[ "${EMPTY_DUMP:-}" == 1 ]]; then
        exit 0
      fi
      cat "${FAKE_DUMP:?}"
      exit 0
    fi
    if [[ "$*" == *pg_restore* ]]; then
      if ! IFS= read -r -n 1 chunk; then
        exit 1
      fi
      cat >/dev/null
      exit 0
    fi
  fi
fi
echo "unexpected docker invocation: $*" >&2
exit 90
STUB
chmod 755 "${scratch}/bin/docker"

# Stub pg_restore for the production restore drill (no --test switch).
cat >"${scratch}/bin/pg_restore" << 'STUB'
#!/usr/bin/env bash
set -euo pipefail
if ! IFS= read -r -n 1 chunk; then
  exit 1
fi
cat >/dev/null
exit 0
STUB
chmod 755 "${scratch}/bin/pg_restore"

export PATH="${scratch}/bin:${PATH}"
export FAKE_APPDATA="${scratch}/src"
export FAKE_DUMP="${scratch}/dump.bin"
# Prefer the stubs over any real docker/pg_restore further down PATH.
command -v docker | grep -q "${scratch}/bin/docker" || fail "docker stub not first on PATH"
command -v pg_restore | grep -q "${scratch}/bin/pg_restore" || fail "pg_restore stub not first on PATH"

seed_snapshot() {
  local dir="$1"
  install -d -m 700 "${dir}"
  printf 'keep-me\n' >"${dir}/marker"
  printf 'keep-me\n' >"${dir}/rakazo.dump.age"
  printf 'keep-me\n' >"${dir}/appdata.tgz.age"
  printf '1\n' >"${dir}/SOURCE_SIZE_KB"
  (cd "${dir}" && sha256sum rakazo.dump.age appdata.tgz.age SOURCE_SIZE_KB >SHA256SUMS)
  chmod 600 "${dir}"/*
}

# Seed a last-good local snapshot that a failed later run must not clobber.
good="${scratch}/backups/20260101T000000Z"
seed_snapshot "${good}"

cat >"${scratch}/upload-ok.sh" << 'HOOK'
#!/usr/bin/env bash
set -euo pipefail
snapshot="${1:?}"
dest="${2:?}"
[[ -f "${snapshot}/SHA256SUMS" ]] || exit 1
[[ -s "${snapshot}/rakazo.dump.age" ]] || exit 1
[[ -s "${snapshot}/appdata.tgz.age" ]] || exit 1
install -d -m 700 "${dest}/$(basename "${snapshot}")"
cp -a "${snapshot}/." "${dest}/$(basename "${snapshot}")/"
echo "upload-ok" >>"${dest}/log"
HOOK
chmod 755 "${scratch}/upload-ok.sh"

cat >"${scratch}/upload-fail.sh" << 'HOOK'
#!/usr/bin/env bash
echo "upload boom" >&2
exit 1
HOOK
chmod 755 "${scratch}/upload-fail.sh"

run_backup() {
  env -u RAKAZO_BACKUP_OFFSITE_REMOTE \
    RAKAZO_DEPLOY_DIR="${scratch}/deploy" \
    RAKAZO_BACKUP_ROOT="${scratch}/backups" \
    RAKAZO_BACKUP_AGE_RECIPIENTS="${recipient}" \
    RAKAZO_BACKUP_KEEP="${RAKAZO_BACKUP_KEEP:-3}" \
    RAKAZO_BACKUP_MIN_FREE_GB=1 \
    RAKAZO_BACKUP_MAX_GB=50 \
    RAKAZO_BACKUP_UPLOAD_HOOK="${1}" \
    RAKAZO_BACKUP_OFFSITE_REMOTE="${scratch}/offsite" \
    FAIL_DUMP="${FAIL_DUMP:-}" \
    EMPTY_DUMP="${EMPTY_DUMP:-}" \
    bash "${BACKUP}"
}

snapshot_count() {
  find "${scratch}/backups" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | wc -l
}

# Happy path: encrypt, verify, call the hook, keep last good + new snapshot.
run_backup "${scratch}/upload-ok.sh"
newest="$(find "${scratch}/backups" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | tail -n 1)"
[[ -n "${newest}" && "${newest}" != "${good}" ]] || fail "happy path did not write a new snapshot"
[[ -f "${newest}/SHA256SUMS" ]] || fail "missing SHA256SUMS"
[[ -s "${newest}/rakazo.dump.age" ]] || fail "empty dump archive"
header="$(head -n 1 "${newest}/rakazo.dump.age")"
[[ "${header}" == "age-encryption.org/v1" ]] || fail "dump is not an age file"
[[ -d "${good}" && -f "${good}/marker" ]] || fail "last good snapshot was removed on success"
grep -q keep-me "${good}/marker" || fail "last good snapshot was clobbered on success"
[[ -f "${scratch}/offsite/$(basename "${newest}")/SHA256SUMS" ]] || fail "hook did not receive the snapshot"
count="$(snapshot_count)"
[[ "${count}" -eq 2 ]] || fail "expected 2 local snapshots, got ${count}"

# Restore-drill against the new snapshot, using the stubbed pg_restore on PATH.
bash "${DRILL}" "${newest}" "${scratch}/backup.key"

# Upload failure: exit non-zero and do not delete or clobber the last good local backup.
# Stamps are second-resolution; wait so this run cannot reuse the happy-path directory.
sleep 1
set +e
run_backup "${scratch}/upload-fail.sh" >"${scratch}/fail.out" 2>"${scratch}/fail.err"
fail_rc=$?
set -e
[[ "${fail_rc}" -ne 0 ]] || fail "failed upload should exit non-zero"
grep -q "Off-site copy failed: upload" "${scratch}/fail.err" || fail "missing upload failure message"
[[ -d "${good}" && -f "${good}/marker" ]] || fail "last good snapshot was deleted after upload failure"
grep -q keep-me "${good}/marker" || fail "last good snapshot was clobbered after upload failure"
after="$(snapshot_count)"
[[ "${after}" -ge 2 ]] || fail "verified local snapshots disappeared after upload failure"

# Empty dump: non-zero exit, last good snapshot stays, no new verified snapshot.
before_empty="$(snapshot_count)"
sleep 1
set +e
EMPTY_DUMP=1 run_backup "${scratch}/upload-ok.sh" >"${scratch}/empty.out" 2>"${scratch}/empty.err"
empty_rc=$?
set -e
[[ "${empty_rc}" -ne 0 ]] || fail "empty dump should exit non-zero"
grep -q "database dump failed" "${scratch}/empty.err" || fail "missing empty-dump failure message"
[[ -d "${good}" && -f "${good}/marker" ]] || fail "last good snapshot was deleted after empty dump"
grep -q keep-me "${good}/marker" || fail "last good snapshot was clobbered after empty dump"
# A failed run must not publish SHA256SUMS for a new stamp.
empty_verified="$(find "${scratch}/backups" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -exec test -f '{}/SHA256SUMS' ';' -print | wc -l)"
[[ "${empty_verified}" -eq "${before_empty}" ]] || fail "empty dump published or removed a verified snapshot"

# Failed dump (pg_dump exits 2): same guarantees.
sleep 1
set +e
FAIL_DUMP=1 run_backup "${scratch}/upload-ok.sh" >"${scratch}/dumpfail.out" 2>"${scratch}/dumpfail.err"
dumpfail_rc=$?
set -e
[[ "${dumpfail_rc}" -ne 0 ]] || fail "failed dump should exit non-zero"
grep -q "database dump failed" "${scratch}/dumpfail.err" || fail "missing failed-dump message"
[[ -d "${good}" && -f "${good}/marker" ]] || fail "last good snapshot was deleted after failed dump"
grep -q keep-me "${good}/marker" || fail "last good snapshot was clobbered after failed dump"

# Retention actually prunes snapshots above the keep limit.
# Seed three older verified stamps plus the existing ones, then take a new snapshot with KEEP=2.
seed_snapshot "${scratch}/backups/20260102T000000Z"
seed_snapshot "${scratch}/backups/20260103T000000Z"
seed_snapshot "${scratch}/backups/20260104T000000Z"
sleep 1
RAKAZO_BACKUP_KEEP=2 run_backup "${scratch}/upload-ok.sh"
kept=()
while IFS= read -r dir; do
  kept+=("$(basename "${dir}")")
done < <(find "${scratch}/backups" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort)
[[ "${#kept[@]}" -eq 2 ]] || fail "KEEP=2 should leave 2 snapshots, got ${#kept[@]}: ${kept[*]}"
# Newest stamp plus the previous remaining snapshot; the 20260101-04 seeds must not all survive.
[[ "${kept[0]}" != "20260101T000000Z" ]] || fail "oldest snapshot was not pruned"
[[ "${kept[1]}" != "20260101T000000Z" ]] || fail "oldest snapshot was not pruned"
# The just-written snapshot is the newest name in the list.
newest_after="$(find "${scratch}/backups" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | sort | tail -n 1)"
[[ -f "${newest_after}/SHA256SUMS" ]] || fail "newest snapshot after prune is not verified"

echo "backup-prod tests passed"
