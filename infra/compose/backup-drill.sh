#!/usr/bin/env bash
# Prove an encrypted snapshot restores, on a machine that holds the age identity.
# Decrypted data is streamed into the checks and never written to disk.
set -euo pipefail
SNAPSHOT="${1:?usage: backup-drill.sh SNAPSHOT_DIR AGE_IDENTITY_FILE [--test]}"
IDENTITY="${2:?usage: backup-drill.sh SNAPSHOT_DIR AGE_IDENTITY_FILE [--test]}"
TEST_MODE=0
if [[ "${3:-}" == "--test" || "${RAKAZO_BACKUP_DRILL_TEST:-}" == "1" ]]; then
  TEST_MODE=1
fi
for tool in age sha256sum tar; do
  command -v "${tool}" >/dev/null || { echo "${tool} is required" >&2; exit 1; }
done
if [[ "${TEST_MODE}" -eq 0 ]]; then
  command -v pg_restore >/dev/null || { echo "pg_restore is required" >&2; exit 1; }
fi

(cd "${SNAPSHOT}" && sha256sum --check --quiet SHA256SUMS)
# Read each stream to its end so age authenticates every chunk.
if [[ "${TEST_MODE}" -eq 1 ]]; then
  # Test mode: the dump may be a stand-in. Require a non-empty decrypted stream;
  # use pg_restore --list when the payload looks like a Postgres custom dump.
  dump_ok=0
  age --decrypt -i "${IDENTITY}" "${SNAPSHOT}/rakazo.dump.age" | {
    IFS= read -r -n 5 header || true
    [[ -n "${header}" ]] || exit 1
    if [[ "${header}" == "PGDMP" ]] && command -v pg_restore >/dev/null; then
      { printf '%s' "${header}"; cat; } | pg_restore --list >/dev/null
    else
      cat >/dev/null
    fi
  }
  dump_ok=$?
  ((dump_ok == 0)) || { echo "database dump did not decrypt or was empty" >&2; exit 1; }
else
  age --decrypt -i "${IDENTITY}" "${SNAPSHOT}/rakazo.dump.age" \
    | { pg_restore --list >/dev/null && cat >/dev/null; }
fi
age --decrypt -i "${IDENTITY}" "${SNAPSHOT}/appdata.tgz.age" \
  | { tar -tzf - >/dev/null && cat >/dev/null; }
echo "Backup ${SNAPSHOT} decrypts and verifies"
