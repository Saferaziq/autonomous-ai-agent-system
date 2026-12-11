import test from "node:test";
import assert from "node:assert/strict";
import { validateReadOnlySelect, isAllowedUjangSupabaseProject } from "../api/supabase-admin.js";

test("SQL admin allows only the verified UJANG Supabase project", () => {
  assert.equal(isAllowedUjangSupabaseProject("lhqinxxgwsrduzdcxpox"), true);
  assert.equal(isAllowedUjangSupabaseProject("scjfiaoqzyjrdpurhaoa"), false);
  assert.equal(isAllowedUjangSupabaseProject(""), false);
});

test("SQL admin accepts read-only queries against allowlisted UJANG tables", () => {
  const result = validateReadOnlySelect(
    "SELECT id, title FROM public.ujang_tasks WHERE owner_id = 'owner-test'"
  );
  assert.equal(result.ok, true);
  assert.match(result.sql, /ujang_tasks/);
});

test("SQL admin rejects every known HRD and Cash table", () => {
  const forbiddenTables = [
    "kas_entries",
    "kas_settings",
    "employees",
    "hrd_settings",
    "payslips",
    "leave_requests",
    "technician_assets"
  ];

  for (const table of forbiddenTables) {
    const result = validateReadOnlySelect(`SELECT * FROM public.${table}`);
    assert.equal(result.ok, false, `Expected ${table} to be denied`);
    assert.match(result.reason, /objek terlarang/i);
  }
});

test("SQL admin rejects comma-separated relations in FROM, including qualified Cash tables", () => {
  for (const sql of [
    "SELECT * FROM public.ujang_tasks, public.kas_entries",
    "SELECT t.id FROM public.ujang_tasks t, cash.kas_entries k WHERE k.id = t.id",
    "SELECT * FROM public.ujang_tasks, public.employees"
  ]) {
    const result = validateReadOnlySelect(sql);
    assert.equal(result.ok, false, sql);
    assert.match(result.reason, /comma-separated relations|objek terlarang/i);
  }
});

test("SQL admin rejects a join that mixes UJANG with HRD or Cash data", () => {
  const result = validateReadOnlySelect(
    "SELECT t.id FROM public.ujang_tasks t JOIN public.kas_entries k ON k.id = t.id"
  );
  assert.equal(result.ok, false);
  assert.match(result.reason, /objek terlarang/i);
});

test("SQL admin rejects non-allowlisted schemas and relations", () => {
  for (const sql of [
    "SELECT * FROM hrd.employees",
    "SELECT * FROM cash.kas_entries",
    "SELECT * FROM information_schema.tables"
  ]) {
    assert.equal(validateReadOnlySelect(sql).ok, false, sql);
  }
});

test("SQL admin rejects stacked statements and mutating SQL", () => {
  assert.equal(
    validateReadOnlySelect("SELECT * FROM public.ujang_tasks; SELECT * FROM public.employees").ok,
    false
  );
  assert.equal(
    validateReadOnlySelect("UPDATE public.ujang_tasks SET status = 'DONE'").ok,
    false
  );
});
