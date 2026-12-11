#!/usr/bin/env bash
set -euo pipefail
: "${UJANG_TEST_DATABASE_URL:?UJANG_TEST_DATABASE_URL is required}"
test "${UJANG_TEST_DATABASE_URL}" = "postgresql://ujang_test:ujang_test_only@127.0.0.1:5432/ujang_staging" || {
  echo "Refusing non-local database"; exit 1;
}
PSQL=(psql "${UJANG_TEST_DATABASE_URL}" -X -v ON_ERROR_STOP=1 -At)

assert_allowed() {
  local role="$1" sql="$2"
  if ! "${PSQL[@]}" -c "SET ROLE ${role}; ${sql}" >/dev/null; then
    echo "FAIL expected allowed: role=${role} sql=${sql}" >&2
    exit 1
  fi
}
assert_denied() {
  local role="$1" sql="$2"
  if "${PSQL[@]}" -c "SET ROLE ${role}; ${sql}" >/tmp/ujang-isolation-denied 2>&1; then
    echo "FAIL expected denied: role=${role} sql=${sql}" >&2
    exit 1
  fi
}

echo "[1/3] Each application role can perform CRUD only in its own synthetic domain"
for statement in \
  "SELECT * FROM ujang_isolation_test.ujang_tasks" \
  "INSERT INTO ujang_isolation_test.ujang_tasks(id,payload) VALUES ('ujang-own','allowed')" \
  "UPDATE ujang_isolation_test.ujang_tasks SET payload='allowed'" \
  "DELETE FROM ujang_isolation_test.ujang_tasks"; do
  assert_allowed ujang_abos_test_role "${statement}"
done
for statement in \
  "SELECT * FROM hrd_isolation_test.employees" \
  "INSERT INTO hrd_isolation_test.employees(id,payload) VALUES ('hrd-own','allowed')" \
  "UPDATE hrd_isolation_test.employees SET payload='allowed'" \
  "DELETE FROM hrd_isolation_test.employees"; do
  assert_allowed hrd_app_test_role "${statement}"
done
for statement in \
  "SELECT * FROM cash_isolation_test.kas_entries" \
  "INSERT INTO cash_isolation_test.kas_entries(id,payload) VALUES ('cash-own','allowed')" \
  "UPDATE cash_isolation_test.kas_entries SET payload='allowed'" \
  "DELETE FROM cash_isolation_test.kas_entries"; do
  assert_allowed cash_app_test_role "${statement}"
done

echo "[2/3] NexaFlow/UJANG cannot SELECT, INSERT, UPDATE, or DELETE HRD and Cash fixtures"
for table in hrd_isolation_test.employees cash_isolation_test.kas_entries; do
  assert_denied ujang_abos_test_role "SELECT * FROM ${table}"
  assert_denied ujang_abos_test_role "INSERT INTO ${table}(id,payload) VALUES ('blocked','blocked')"
  assert_denied ujang_abos_test_role "UPDATE ${table} SET payload='blocked'"
  assert_denied ujang_abos_test_role "DELETE FROM ${table}"
done

echo "[3/3] HRD and Cash roles cannot CRUD UJANG or each other's fixtures"
for role in hrd_app_test_role cash_app_test_role; do
  assert_denied "${role}" "SELECT * FROM ujang_isolation_test.ujang_tasks"
  assert_denied "${role}" "INSERT INTO ujang_isolation_test.ujang_tasks(id,payload) VALUES ('blocked','blocked')"
  assert_denied "${role}" "UPDATE ujang_isolation_test.ujang_tasks SET payload='blocked'"
  assert_denied "${role}" "DELETE FROM ujang_isolation_test.ujang_tasks"
done
for role in ujang_abos_test_role cash_app_test_role; do
  assert_denied "${role}" "SELECT * FROM hrd_isolation_test.employees"
  assert_denied "${role}" "INSERT INTO hrd_isolation_test.employees(id,payload) VALUES ('blocked','blocked')"
  assert_denied "${role}" "UPDATE hrd_isolation_test.employees SET payload='blocked'"
  assert_denied "${role}" "DELETE FROM hrd_isolation_test.employees"
done
for role in ujang_abos_test_role hrd_app_test_role; do
  assert_denied "${role}" "SELECT * FROM cash_isolation_test.kas_entries"
  assert_denied "${role}" "INSERT INTO cash_isolation_test.kas_entries(id,payload) VALUES ('blocked','blocked')"
  assert_denied "${role}" "UPDATE cash_isolation_test.kas_entries SET payload='blocked'"
  assert_denied "${role}" "DELETE FROM cash_isolation_test.kas_entries"
done

echo "PASS synthetic cross-domain role and RLS isolation checks"
