#!/usr/bin/env bash
# Offline tests for encrypted backup, upload-hook wiring, retention, and the restore drill.
# Does not talk to Docker, a live database, or a real Drive account.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BACKUP="${ROOT}/infra/compose/backup-prod.sh"
DRILL="${ROOT}/infra/compose/backup-drill.sh"
fail() { echo "FAIL: $*" >&2; exit 1; }

command -v age >/dev/null || { echo "age is required for backup-prod tests" >&2; exit 1; }
command -v age-keygen >/dev/null || { echo "age-keygen is required for backup-prod tests" >&2; exit 1; }

scratch="$(mktemp -d)"
trap 'rm -rf "${scratch}"' EXIT
install -d -m 700 "${scratch}/src" "${scratch}/backups" "${scratch}/offsite"
printf 'fixture-appdata\n' >"${scratch}/src/menu.txt"
printf 'fixture-dump-body\n' >"${scratch}/dump.bin"
age-keygen -o "${scratch}/backup.key" >/dev/null 2>"${scratch}/keygen.err"
recipient="$(awk '/^Public key:/{print $3}' "${scratch}/keygen.err")"
[[ "${recipient}" == age1* ]] || fail "age-keygen did not print a public key"

# Seed a last-good local snapshot that a failed later run must not clobber.
good="${scratch}/backups/20260101T000000Z"
install -d -m 700 "${good}"
printf 'keep-me\n' >"${good}/marker"
printf 'keep-me\n' >"${good}/rakazo.dump.age"
printf 'keep-me\n' >"${good}/appdata.tgz.age"
printf '1\n' >"${good}/SOURCE_SIZE_KB"
(cd "${good}" && sha256sum rakazo.dump.age appdata.tgz.age SOURCE_SIZE_KB >SHA256SUMS)
chmod 600 "${good}"/*

uploads=0
cat >"${scratch}/upload-ok.sh" <<'HOOK'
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

cat >"${scratch}/upload-fail.sh" <<'HOOK'
#!/usr/bin/env bash
echo "upload boom" >&2
exit 1
HOOK
chmod 755 "${scratch}/upload-fail.sh"

run_backup() {
  local hook="$1"
  env -u RAKAZO_BACKUP_OFFSITE_REMOTE \
    RAKAZO_BACKUP_ROOT="${scratch}/backups" \
    RAKAZO_BACKUP_TEST_SOURCE="${scratch}/src" \
    RAKAZO_BACKUP_TEST_DUMP="${scratch}/dump.bin" \
    RAKAZO_BACKUP_AGE_RECIPIENTS="${recipient}" \
    RAKAZO_BACKUP_KEEP=3 \
    RAKAZO_BACKUP_MIN_FREE_GB=1 \
    RAKAZO_BACKUP_MAX_GB=50 \
    RAKAZO_BACKUP_UPLOAD_HOOK="${hook}" \
    RAKAZO_BACKUP_OFFSITE_REMOTE="${scratch}/offsite" \
    bash "${BACKUP}"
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
# Retention still keeps the seeded last-good snapshot (KEEP=3, only two exist).
count="$(find "${scratch}/backups" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | wc -l)"
[[ "${count}" -eq 2 ]] || fail "expected 2 local snapshots, got ${count}"

# Restore-drill in test mode against the new snapshot.
bash "${DRILL}" "${newest}" "${scratch}/backup.key" --test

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
# The new local snapshot (verified before upload) must still be present.
after="$(find "${scratch}/backups" -mindepth 1 -maxdepth 1 -type d -name '20*Z' | wc -l)"
[[ "${after}" -ge 2 ]] || fail "verified local snapshots disappeared after upload failure"

echo "backup-prod tests passed"
