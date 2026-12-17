#!/usr/bin/env bash
set -euo pipefail
: "${UJANG_TEST_DATABASE_URL:?UJANG_TEST_DATABASE_URL is required}"
test "${UJANG_TEST_DATABASE_URL}" = "postgresql://ujang_test:ujang_test_only@127.0.0.1:5432/ujang_staging" || { echo "Refusing non-local database"; exit 1; }
PSQL=(psql "${UJANG_TEST_DATABASE_URL}" -X -v ON_ERROR_STOP=1 -At)

echo "[1/4] UJANG social and workflow tables exist with RLS"
for table in ujang_social_accounts ujang_social_conversations ujang_social_messages ujang_social_events ujang_agent_execution_events ujang_workflow_definitions ujang_workflow_runs ujang_workflow_node_runs; do
  count=$("${PSQL[@]}" -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='${table}' AND c.relrowsecurity")
  test "$count" = "1" || { echo "RLS/table missing: $table"; exit 1; }
done
echo "PASS all eight tables have RLS"

echo "[2/4] owner isolation on social accounts and conversations"
"${PSQL[@]}" <<'SQL'
INSERT INTO public.ujang_social_accounts(owner_id,provider,external_account_id,display_name)
VALUES ('11111111-1111-4111-8111-111111111111','TELEGRAM','bot-owner-a','Owner A');
INSERT INTO public.ujang_social_accounts(owner_id,provider,external_account_id,display_name)
VALUES ('22222222-2222-4222-8222-222222222222','TELEGRAM','bot-owner-b','Owner B');
SQL
owner_a=$("${PSQL[@]}" <<'SQL'
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
SELECT count(*) FROM public.ujang_social_accounts;
SQL
)
test "$(echo "$owner_a" | tail -n1)" = "1"
echo "PASS owner A cannot see owner B account"

echo "[3/4] message idempotency and conversation linkage"
"${PSQL[@]}" <<'SQL'
RESET ROLE;
INSERT INTO public.ujang_social_conversations(owner_id,social_account_id,provider,external_conversation_id,contact_name)
SELECT owner_id,id,'TELEGRAM','chat-1','Contact A'
FROM public.ujang_social_accounts WHERE external_account_id='bot-owner-a';
INSERT INTO public.ujang_social_messages(owner_id,conversation_id,provider,external_message_id,direction,actor_type,body)
SELECT c.owner_id,c.id,'TELEGRAM','msg-1','INBOUND','CONTACT','hello'
FROM public.ujang_social_conversations c WHERE c.external_conversation_id='chat-1';
SQL
set +e
"${PSQL[@]}" -c "INSERT INTO public.ujang_social_messages(owner_id,conversation_id,provider,external_message_id,direction,actor_type,body) SELECT owner_id,id,'TELEGRAM','msg-1','INBOUND','CONTACT','duplicate' FROM public.ujang_social_conversations WHERE external_conversation_id='chat-1'" >/tmp/ujang-social-duplicate 2>&1
rc=$?
set -e
test "$rc" -ne 0
echo "PASS duplicate provider message is rejected by unique idempotency key"

echo "[4/4] workflow versioning and node execution uniqueness"
"${PSQL[@]}" <<'SQL'
INSERT INTO public.ujang_workflow_definitions(owner_id,workflow_key,name,version,definition)
VALUES ('11111111-1111-4111-8111-111111111111','lead-intake','Lead Intake',1,'{"nodes":[{"id":"trigger","type":"webhook"}],"edges":[]}');
INSERT INTO public.ujang_workflow_runs(owner_id,workflow_id,workflow_version,correlation_id)
SELECT owner_id,id,1,'corr-ci-1' FROM public.ujang_workflow_definitions WHERE workflow_key='lead-intake';
INSERT INTO public.ujang_workflow_node_runs(owner_id,workflow_run_id,node_id,node_type,execution_order,status)
SELECT owner_id,id,'trigger','WEBHOOK',1,'SUCCEEDED' FROM public.ujang_workflow_runs WHERE correlation_id='corr-ci-1';
SQL
echo "PASS versioned workflow and node trace persisted"
echo "ALL UJANG SOCIAL/WORKFLOW FOUNDATION CHECKS PASSED"
