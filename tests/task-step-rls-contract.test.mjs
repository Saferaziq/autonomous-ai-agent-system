import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../database/policies/ujang_task_steps_owner_rls.sql", import.meta.url), "utf8").toLowerCase();

test("task-step table keeps RLS enabled and removes anonymous access", () => {
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.ujang_task_steps from anon/);
  assert.match(sql, /revoke all on table public\.ujang_task_steps from public/);
  assert.match(sql, /grant select, insert, update on table public\.ujang_task_steps to authenticated/);
});

test("task-step Owner policies constrain select, insert, and update with auth.uid()", () => {
  assert.match(sql, /for select\s+to authenticated\s+using \(\(select auth\.uid\(\)\) = owner_id\)/);
  assert.match(sql, /for insert\s+to authenticated\s+with check \(\(select auth\.uid\(\)\) = owner_id\)/);
  assert.match(sql, /for update\s+to authenticated\s+using \(\(select auth\.uid\(\)\) = owner_id\)\s+with check \(\(select auth\.uid\(\)\) = owner_id\)/);
  assert.doesNotMatch(sql, /for delete/);
});
