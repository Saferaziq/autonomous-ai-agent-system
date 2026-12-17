#!/usr/bin/env bash
set -euo pipefail
: "${UJANG_TEST_DATABASE_URL:?UJANG_TEST_DATABASE_URL is required}"
test "${UJANG_TEST_DATABASE_URL}" = "postgresql://ujang_test:ujang_test_only@127.0.0.1:5432/ujang_staging" || { echo "Refusing non-local database"; exit 1; }
PSQL=(psql "${UJANG_TEST_DATABASE_URL}" -X -v ON_ERROR_STOP=1 -At)

echo "[1/6] concurrent claim"
"${PSQL[@]}" -c "INSERT INTO ujang_test.ujang_tasks(id,owner_id,title) VALUES('race-1','owner-1','race')"
("${PSQL[@]}" -c "SELECT ujang_test.claim_task('race-1','worker-a','11111111-1111-4111-8111-111111111111',120)" >/tmp/claim-a) & a=$!
("${PSQL[@]}" -c "SELECT ujang_test.claim_task('race-1','worker-b','22222222-2222-4222-8222-222222222222',120)" >/tmp/claim-b) & b=$!
wait "$a"; wait "$b"
wins=$(cat /tmp/claim-a /tmp/claim-b | grep -xc t || true); test "$wins" -eq 1
echo "PASS concurrency: exactly one claimant"

echo "[2/6] lease expiry reclaim"
"${PSQL[@]}" -c "INSERT INTO ujang_test.ujang_tasks(id,owner_id,title,status,locked_by,lease_expires_at) VALUES('lease-1','owner-1','lease','IN PROGRESS','dead-worker',now()-interval '2 minutes')"
test "$("${PSQL[@]}" -c "SELECT ujang_test.claim_task('lease-1','worker-new','33333333-3333-4333-8333-333333333333',120)")" = t
echo "PASS lease expiry"

echo "[3/6] stale worker guard"
test "$("${PSQL[@]}" -c "SELECT ujang_test.finish_if_current('lease-1','worker-new','11111111-1111-4111-8111-111111111111','COMPLETED')")" = 0
test "$("${PSQL[@]}" -c "SELECT ujang_test.finish_if_current('lease-1','worker-new','33333333-3333-4333-8333-333333333333','UNVERIFIED')")" = 1
echo "PASS stale execution rejected"

echo "[4/6] retry limit"
"${PSQL[@]}" -c "INSERT INTO ujang_test.ujang_tasks(id,owner_id,title) VALUES('retry-1','owner-1','retry')"
r1=$("${PSQL[@]}" -c "SELECT ujang_test.record_retry('retry-1')")
r2=$("${PSQL[@]}" -c "SELECT ujang_test.record_retry('retry-1')")
r3=$("${PSQL[@]}" -c "SELECT ujang_test.record_retry('retry-1')")
r4=$("${PSQL[@]}" -c "SELECT ujang_test.record_retry('retry-1')")
test "$r1" = QUEUED && test "$r2" = QUEUED && test "$r3" = FAILED && test "$r4" = NOOP
echo "PASS retry exhausted at attempt 3"

echo "[5/6] cancel and audit"
"${PSQL[@]}" -c "INSERT INTO ujang_test.ujang_tasks(id,owner_id,title,status,locked_by,lease_expires_at) VALUES('cancel-1','owner-1','cancel','IN PROGRESS','worker-cancel',now()+interval '5 minutes'); INSERT INTO ujang_test.ujang_approvals(task_id,status) VALUES('cancel-1','WAITING')"
test "$("${PSQL[@]}" -c "SELECT ujang_test.cancel_task('cancel-1','owner-1')")" = t
state=$("${PSQL[@]}" -c "SELECT status||':'||COALESCE(locked_by,'NULL')||':'||(SELECT count(*) FROM ujang_test.ujang_audit_logs WHERE task_id='cancel-1' AND action='TASK_CANCELLED') FROM ujang_test.ujang_tasks WHERE id='cancel-1'")
test "$state" = "CANCELLED:NULL:1"
echo "PASS cancel clears lease and writes audit"

echo "[6/6] audit failure rollback"
"${PSQL[@]}" <<'SQL'
CREATE OR REPLACE FUNCTION ujang_test.reject_audit_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'simulated audit failure'; END $$;
CREATE TRIGGER fail_audit BEFORE INSERT ON ujang_test.ujang_audit_logs
FOR EACH ROW WHEN (NEW.task_id='cancel-rollback') EXECUTE FUNCTION ujang_test.reject_audit_insert();
INSERT INTO ujang_test.ujang_tasks(id,owner_id,title,status,locked_by,lease_expires_at)
VALUES('cancel-rollback','owner-1','rollback','IN PROGRESS','worker-x',now()+interval '5 minutes');
SQL
set +e
"${PSQL[@]}" -c "SELECT ujang_test.cancel_task('cancel-rollback','owner-1')" >/tmp/audit-failure 2>&1
rc=$?
set -e
test "$rc" -ne 0
state=$("${PSQL[@]}" -c "SELECT status||':'||COALESCE(locked_by,'NULL') FROM ujang_test.ujang_tasks WHERE id='cancel-rollback'")
test "$state" = "IN PROGRESS:worker-x"
echo "PASS audit failure rolls back cancellation"
echo "ALL POSTGRESQL INTEGRATION CHECKS PASSED"
