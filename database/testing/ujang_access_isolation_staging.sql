-- Disposable CI-only access-control fixture.
-- Uses synthetic schemas and roles; never targets or modifies Supabase/Production.
DO $$
BEGIN
  CREATE ROLE ujang_abos_test_role NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE ROLE hrd_app_test_role NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE ROLE cash_app_test_role NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DROP SCHEMA IF EXISTS ujang_isolation_test CASCADE;
DROP SCHEMA IF EXISTS hrd_isolation_test CASCADE;
DROP SCHEMA IF EXISTS cash_isolation_test CASCADE;
CREATE SCHEMA ujang_isolation_test;
CREATE SCHEMA hrd_isolation_test;
CREATE SCHEMA cash_isolation_test;

CREATE TABLE ujang_isolation_test.ujang_tasks (id text PRIMARY KEY, payload text NOT NULL);
CREATE TABLE hrd_isolation_test.employees (id text PRIMARY KEY, payload text NOT NULL);
CREATE TABLE cash_isolation_test.kas_entries (id text PRIMARY KEY, payload text NOT NULL);

INSERT INTO ujang_isolation_test.ujang_tasks VALUES ('ujang-fixture', 'synthetic');
INSERT INTO hrd_isolation_test.employees VALUES ('hrd-fixture', 'synthetic');
INSERT INTO cash_isolation_test.kas_entries VALUES ('cash-fixture', 'synthetic');

REVOKE ALL ON SCHEMA ujang_isolation_test, hrd_isolation_test, cash_isolation_test FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ujang_isolation_test, hrd_isolation_test, cash_isolation_test FROM PUBLIC;

GRANT USAGE ON SCHEMA ujang_isolation_test TO ujang_abos_test_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ujang_isolation_test.ujang_tasks TO ujang_abos_test_role;
GRANT USAGE ON SCHEMA hrd_isolation_test TO hrd_app_test_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON hrd_isolation_test.employees TO hrd_app_test_role;
GRANT USAGE ON SCHEMA cash_isolation_test TO cash_app_test_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON cash_isolation_test.kas_entries TO cash_app_test_role;

ALTER TABLE ujang_isolation_test.ujang_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE hrd_isolation_test.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_isolation_test.kas_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY ujang_role_owns_ujang_fixture ON ujang_isolation_test.ujang_tasks
  FOR ALL TO ujang_abos_test_role USING (true) WITH CHECK (true);
CREATE POLICY hrd_role_owns_hrd_fixture ON hrd_isolation_test.employees
  FOR ALL TO hrd_app_test_role USING (true) WITH CHECK (true);
CREATE POLICY cash_role_owns_cash_fixture ON cash_isolation_test.kas_entries
  FOR ALL TO cash_app_test_role USING (true) WITH CHECK (true);
