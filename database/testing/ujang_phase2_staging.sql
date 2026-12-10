-- Ephemeral UJANG-only Phase 2 CI fixture. Never run against Production.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;

DROP TABLE IF EXISTS public.ujang_audit_logs CASCADE;
DROP TABLE IF EXISTS public.ujang_qa_runs CASCADE;
DROP TABLE IF EXISTS public.ujang_task_steps CASCADE;
DROP TABLE IF EXISTS public.ujang_agent_capabilities CASCADE;
DROP TABLE IF EXISTS public.ujang_agents CASCADE;

CREATE TABLE public.ujang_agents (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  role text NOT NULL,
  status text NOT NULL DEFAULT 'STANDBY'
);

CREATE TABLE public.ujang_agent_capabilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  agent_id uuid NOT NULL REFERENCES public.ujang_agents(id),
  capability_code text NOT NULL,
  description text NOT NULL DEFAULT '',
  verified boolean DEFAULT false,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.ujang_task_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  task_id uuid NOT NULL,
  step_no integer NOT NULL,
  step_id text NOT NULL,
  execution_id text NOT NULL,
  step_status text NOT NULL DEFAULT 'PLANNED'
    CHECK (step_status IN ('PLANNED','IN_PROGRESS','COMPLETED','VERIFIED','FAILED','BLOCKED')),
  idempotency_key text NOT NULL,
  input_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  output_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  checkpoint_version integer NOT NULL DEFAULT 1,
  resume_position integer NOT NULL DEFAULT 1,
  attempt_count integer NOT NULL DEFAULT 0,
  max_retries integer NOT NULL DEFAULT 3,
  verified_by text,
  verified_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_id, task_id, step_no),
  UNIQUE(owner_id, idempotency_key)
);

CREATE TABLE public.ujang_qa_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  target_module text NOT NULL,
  test_suite text NOT NULL,
  passed_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  evidence text NOT NULL DEFAULT '',
  status text NOT NULL,
  execution_id text NOT NULL,
  test_cases jsonb NOT NULL DEFAULT '[]'::jsonb,
  artifact_url text NOT NULL,
  tested_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.ujang_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  actor text NOT NULL,
  event_type text NOT NULL,
  detail text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ujang_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ujang_agent_capabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ujang_task_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ujang_qa_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ujang_audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY ujang_agents_owner_select ON public.ujang_agents
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);

CREATE POLICY ujang_agent_capabilities_owner_select ON public.ujang_agent_capabilities
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY ujang_agent_capabilities_owner_insert ON public.ujang_agent_capabilities
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id);
CREATE POLICY ujang_agent_capabilities_owner_update ON public.ujang_agent_capabilities
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = owner_id)
  WITH CHECK ((SELECT auth.uid()) = owner_id);

CREATE POLICY ujang_qa_runs_owner_select ON public.ujang_qa_runs
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY ujang_qa_runs_owner_insert ON public.ujang_qa_runs
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id);

CREATE POLICY ujang_audit_logs_owner_select ON public.ujang_audit_logs
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = owner_id);
CREATE POLICY ujang_audit_logs_owner_insert ON public.ujang_audit_logs
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = owner_id);

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT ON public.ujang_agents TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ujang_agent_capabilities TO authenticated;
GRANT SELECT, INSERT ON public.ujang_qa_runs TO authenticated;
GRANT SELECT, INSERT ON public.ujang_audit_logs TO authenticated;
GRANT ALL ON public.ujang_task_steps TO anon, authenticated;

INSERT INTO public.ujang_agents(id, owner_id, role, status)
VALUES (
  '22222222-2222-4222-8222-222222222222',
  '11111111-1111-4111-8111-111111111111',
  'Riset web, GitHub & verifikasi sumber',
  'STANDBY'
);
