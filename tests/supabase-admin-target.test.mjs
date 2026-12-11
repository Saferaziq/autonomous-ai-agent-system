import test from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedUjangSupabaseProject,
  isMatchingUjangSupabaseUrl,
  validateReadOnlySelect
} from "../api/supabase-admin.js";

const UJANG_PROJECT_REF = "lhqinxxgwsrduzdcxpox";

test("Supabase admin accepts only the verified UJANG project", () => {
  assert.equal(isAllowedUjangSupabaseProject(UJANG_PROJECT_REF), true);
  assert.equal(isAllowedUjangSupabaseProject("scjfiaoqzyjrdpurhaoa"), false);
  assert.equal(isAllowedUjangSupabaseProject(""), false);
});

test("Supabase admin requires the URL host to match the UJANG project ref", () => {
  assert.equal(
    isMatchingUjangSupabaseUrl(`https://${UJANG_PROJECT_REF}.supabase.co`, UJANG_PROJECT_REF),
    true
  );
  assert.equal(
    isMatchingUjangSupabaseUrl("https://scjfiaoqzyjrdpurhaoa.supabase.co", UJANG_PROJECT_REF),
    false
  );
  assert.equal(
    isMatchingUjangSupabaseUrl(`http://${UJANG_PROJECT_REF}.supabase.co`, UJANG_PROJECT_REF),
    false
  );
});

test("Supabase admin permits UJANG tables and rejects isolated app tables", () => {
  assert.equal(validateReadOnlySelect("SELECT id FROM public.ujang_tasks").ok, true);
  assert.equal(validateReadOnlySelect("SELECT * FROM public.kas_entries").ok, false);
  assert.equal(validateReadOnlySelect("SELECT * FROM public.employees").ok, false);
  assert.equal(validateReadOnlySelect("SELECT * FROM public.hrd_settings").ok, false);
});

test("Supabase admin rejects writes and stacked SQL statements", () => {
  assert.equal(validateReadOnlySelect("UPDATE public.ujang_tasks SET status = 'DONE'").ok, false);
  assert.equal(validateReadOnlySelect("SELECT id FROM public.ujang_tasks; DELETE FROM public.ujang_tasks").ok, false);
});
