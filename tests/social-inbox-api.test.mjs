import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync(new URL('../api/social-inbox.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261212100000_ujang_social_inbox_agent_workflow_foundation.sql', import.meta.url), 'utf8');

test('social inbox route is owner-authenticated and read-only', () => {
  assert.match(route, /verifyOwnerSession\(req\)/);
  assert.match(route, /req\.method !== 'GET'/);
  assert.match(route, /owner_id: `eq\.\$\{user\.id\}`/);
  assert.doesNotMatch(route, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(route, /method:\s*['"]POST['"]/);
});

test('social inbox exposes only allowlisted UJANG operational resources', () => {
  for (const table of [
    'ujang_social_accounts',
    'ujang_social_conversations',
    'ujang_social_messages',
    'ujang_social_events',
    'ujang_agent_execution_events',
    'ujang_workflow_runs',
    'ujang_workflow_node_runs'
  ]) assert.ok(route.includes(table), `missing route mapping: ${table}`);
  assert.doesNotMatch(route, /from\(['"](?:hrd|employees|kasir|orders)['"]\)/i);
});

test('new operational schema is UJANG-only, owner-RLS protected and idempotent', () => {
  for (const table of [
    'ujang_social_accounts',
    'ujang_social_conversations',
    'ujang_social_messages',
    'ujang_social_events',
    'ujang_agent_execution_events',
    'ujang_workflow_definitions',
    'ujang_workflow_runs',
    'ujang_workflow_node_runs'
  ]) {
    assert.match(migration, new RegExp(`create table if not exists public\\.${table}\\b`));
    assert.match(migration, new RegExp(`'${table}'`));
  }
  assert.match(migration, /enable row level security/);
  assert.match(migration, /auth\.uid\(\)\) = owner_id/);
  assert.match(migration, /unique\(owner_id, provider, external_message_id\)/);
  assert.match(migration, /unique\(owner_id, provider, external_event_id\)/);
});
