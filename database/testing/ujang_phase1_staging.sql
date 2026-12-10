-- UJANG-only CI fixture; never a Supabase migration. No KAS/HRD objects.
DROP SCHEMA IF EXISTS ujang_test CASCADE;
CREATE SCHEMA ujang_test;
CREATE TABLE ujang_test.ujang_tasks (
 id text PRIMARY KEY, owner_id text NOT NULL, title text NOT NULL,
 status text NOT NULL DEFAULT 'QUEUED', execution_id uuid, locked_by text,
 lease_expires_at timestamptz, retry_count integer NOT NULL DEFAULT 0 CHECK(retry_count BETWEEN 0 AND 3),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ujang_test.ujang_approvals (
 id bigserial PRIMARY KEY, task_id text NOT NULL REFERENCES ujang_test.ujang_tasks(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'WAITING'
);
CREATE TABLE ujang_test.ujang_audit_logs (
 id bigserial PRIMARY KEY, task_id text NOT NULL, action text NOT NULL,
 detail jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION ujang_test.claim_task(p_task_id text,p_worker text,p_execution_id uuid,p_lease_seconds integer DEFAULT 60)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE changed integer;
BEGIN
 UPDATE ujang_test.ujang_tasks SET status='IN PROGRESS',execution_id=p_execution_id,locked_by=p_worker,
 lease_expires_at=now()+make_interval(secs=>p_lease_seconds),updated_at=now()
 WHERE id=p_task_id AND status IN ('QUEUED','IN PROGRESS') AND (locked_by IS NULL OR lease_expires_at<=now());
 GET DIAGNOSTICS changed=ROW_COUNT;
 RETURN changed=1;
END $$;
CREATE OR REPLACE FUNCTION ujang_test.finish_if_current(p_task_id text,p_worker text,p_execution_id uuid,p_status text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE changed integer;
BEGIN
 UPDATE ujang_test.ujang_tasks SET status=p_status,locked_by=NULL,lease_expires_at=NULL,updated_at=now()
 WHERE id=p_task_id AND locked_by=p_worker AND execution_id=p_execution_id;
 GET DIAGNOSTICS changed=ROW_COUNT;
 RETURN changed;
END $$;
CREATE OR REPLACE FUNCTION ujang_test.record_retry(p_task_id text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE next_status text;
BEGIN
 UPDATE ujang_test.ujang_tasks SET retry_count=retry_count+1,
 status=CASE WHEN retry_count+1>=3 THEN 'FAILED' ELSE 'QUEUED' END,
 locked_by=NULL,lease_expires_at=NULL,updated_at=now()
 WHERE id=p_task_id AND retry_count<3 RETURNING status INTO next_status;
 RETURN COALESCE(next_status,'NOOP');
END $$;
CREATE OR REPLACE FUNCTION ujang_test.cancel_task(p_task_id text,p_owner text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE changed integer;
BEGIN
 UPDATE ujang_test.ujang_tasks SET status='CANCELLED',locked_by=NULL,lease_expires_at=NULL,updated_at=now()
 WHERE id=p_task_id AND owner_id=p_owner AND status NOT IN ('COMPLETED','CANCELLED');
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RETURN false; END IF;
 UPDATE ujang_test.ujang_approvals SET status='REJECTED' WHERE task_id=p_task_id AND status='WAITING';
 INSERT INTO ujang_test.ujang_audit_logs(task_id,action,detail)
 VALUES(p_task_id,'TASK_CANCELLED',jsonb_build_object('owner_id',p_owner));
 RETURN true;
END $$;
