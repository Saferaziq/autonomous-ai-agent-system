-- Migration: Automatic NXA Chat Notifications for Completed Work & Findings Needing Review
-- Project: NXA / UJANG (lhqinxxgwsrduzdcxpox)
-- Zero new tables; strictly isolated from Kas & HRD schemas/tables.

ALTER TABLE public.ujang_settings
  ADD COLUMN IF NOT EXISTS auto_chat_enabled boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_ujang_messages_owner_auto_notify_created
  ON public.ujang_messages (owner_id, created_at DESC)
  WHERE workflow_stage = 'AUTO_NOTIFY';

CREATE INDEX IF NOT EXISTS idx_ujang_conversations_owner_updated
  ON public.ujang_conversations (owner_id, updated_at DESC);

-- Internal trigger-only helper that emits an idempotent assistant message into the
-- owner's latest NXA conversation when work completes or findings require review.
CREATE OR REPLACE FUNCTION public.nxa_emit_auto_chat(
  p_owner_id uuid,
  p_idem_key text,
  p_stage_status text,
  p_content text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_enabled boolean;
  v_conv_id uuid;
  v_stage_status text;
  v_safe_content text;
BEGIN
  IF p_owner_id IS NULL
     OR length(trim(coalesce(p_idem_key, ''))) = 0
     OR length(trim(coalesce(p_content, ''))) = 0 THEN
    RETURN;
  END IF;

  SELECT auto_chat_enabled
  INTO v_enabled
  FROM public.ujang_settings
  WHERE owner_id = p_owner_id
  LIMIT 1;

  IF v_enabled IS FALSE THEN
    RETURN;
  END IF;

  -- Domain isolation guard (Kas / HRD / Adi Sanggoro)
  IF p_content ~* '(^|[^a-z0-9])(kas_entries|hrd_settings|payslips|leave_requests|technician_assets|adi[[:space:]_.-]+sanggoro)([^a-z0-9]|$)' THEN
    RETURN;
  END IF;

  v_safe_content := p_content;
  v_safe_content := regexp_replace(v_safe_content, 'sk-[A-Za-z0-9_-]{12,}', '[REDACTED_KEY]', 'g');
  v_safe_content := regexp_replace(v_safe_content, 'gh[pou]_[A-Za-z0-9_]{12,}', '[REDACTED_GH]', 'g');
  v_safe_content := regexp_replace(v_safe_content, 'sbp_[A-Za-z0-9_]{12,}', '[REDACTED_SB]', 'g');
  v_safe_content := regexp_replace(v_safe_content, 'Bearer [A-Za-z0-9._-]{16,}', 'Bearer [REDACTED]', 'gi');
  v_safe_content := regexp_replace(v_safe_content, 'eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}', '[REDACTED_JWT]', 'g');
  v_safe_content := trim(v_safe_content);

  IF length(v_safe_content) = 0 THEN
    RETURN;
  END IF;

  v_stage_status := upper(trim(coalesce(p_stage_status, 'IN_PROGRESS')));
  IF v_stage_status NOT IN ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'VERIFIED', 'FAILED', 'BLOCKED') THEN
    v_stage_status := 'IN_PROGRESS';
  END IF;

  SELECT id
  INTO v_conv_id
  FROM public.ujang_conversations
  WHERE owner_id = p_owner_id
  ORDER BY updated_at DESC
  LIMIT 1;

  IF v_conv_id IS NULL THEN
    INSERT INTO public.ujang_conversations (
      owner_id, workspace_mode, title, chat_mode, status
    )
    VALUES (
      p_owner_id, 'GENERAL', 'Laporan Otomatis NXA', 'SINGLE', 'ACTIVE'
    )
    RETURNING id INTO v_conv_id;
  END IF;

  INSERT INTO public.ujang_messages (
    owner_id,
    conversation_id,
    role,
    chat_mode,
    workflow_stage,
    stage_status,
    content,
    attachments,
    idempotency_key
  )
  VALUES (
    p_owner_id,
    v_conv_id,
    'assistant',
    'SINGLE',
    'AUTO_NOTIFY',
    v_stage_status,
    left(v_safe_content, 4000),
    '[]'::jsonb,
    left(trim(p_idem_key), 180)
  )
  ON CONFLICT (owner_id, idempotency_key) DO NOTHING;

  IF FOUND THEN
    UPDATE public.ujang_conversations
    SET updated_at = now()
    WHERE id = v_conv_id
      AND owner_id = p_owner_id;
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RETURN;
END;
$$;

-- 1. Dev Goals (`nxa_dev_goals`)
CREATE OR REPLACE FUNCTION public.trg_nxa_auto_chat_dev_goals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_goal_json jsonb;
  v_summary text;
  v_pr_url text;
  v_branch text;
  v_err text;
  v_tool_label text;
  v_heading text;
  v_stage text;
  v_body text;
BEGIN
  IF NEW.status NOT IN ('COMPLETED', 'MERGED', 'READY_REVIEW', 'FAILED') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF left(ltrim(coalesce(NEW.goal, '')), 1) = '{' THEN
    BEGIN
      v_goal_json := NEW.goal::jsonb;
      v_summary := nullif(trim(coalesce(v_goal_json->>'summary', '')), '');
    EXCEPTION WHEN OTHERS THEN
      v_goal_json := NULL;
    END;
  END IF;
  v_summary := coalesce(v_summary, left(regexp_replace(coalesce(NEW.goal, ''), '\s+', ' ', 'g'), 220));
  v_pr_url := nullif(trim(coalesce(NEW.result->>'pr_url', '')), '');
  v_branch := nullif(trim(coalesce(NEW.result->>'branch', '')), '');
  v_err := left(nullif(trim(coalesce(NEW.result->>'error', '')), ''), 240);

  IF NEW.status IN ('COMPLETED', 'MERGED') THEN
    v_tool_label := '[Tool: Auto-Notif • Pekerjaan Selesai]';
    v_heading := '### Dev Goal Selesai (' || NEW.status || ')';
    v_stage := 'COMPLETED';
  ELSIF NEW.status = 'READY_REVIEW' THEN
    v_tool_label := '[Tool: Auto-Notif • Perlu Ditinjau]';
    v_heading := '### Dev Goal Siap Ditinjau (READY_REVIEW)';
    v_stage := 'IN_PROGRESS';
  ELSE
    v_tool_label := '[Tool: Auto-Notif • Perlu Diperhatikan]';
    v_heading := '### Dev Goal Gagal (FAILED)';
    v_stage := 'FAILED';
  END IF;

  v_body := v_tool_label || E'\n' || v_heading || E'\n'
    || '- Target: ' || coalesce(v_summary, 'Dev Goal #' || NEW.id::text) || E'\n'
    || CASE WHEN v_branch IS NOT NULL THEN '- Branch: `' || v_branch || '`' || E'\n' ELSE '' END
    || CASE WHEN v_pr_url IS NOT NULL THEN '- Tautan PR: ' || v_pr_url || E'\n' ELSE '' END
    || CASE WHEN v_err IS NOT NULL THEN '- Catatan / Error: ' || v_err || E'\n' ELSE '' END
    || '- ID Goal: `' || NEW.id::text || '` · Cek tab `#overview` atau `#alerts` untuk detail.';

  PERFORM public.nxa_emit_auto_chat(
    NEW.owner_id,
    'auto-chat:dev_goal:' || NEW.id::text || ':' || NEW.status,
    v_stage,
    v_body
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nxa_auto_chat_dev_goals ON public.nxa_dev_goals;
CREATE TRIGGER trg_nxa_auto_chat_dev_goals
  AFTER INSERT OR UPDATE OF status ON public.nxa_dev_goals
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_nxa_auto_chat_dev_goals();

-- 2. Tasks (`ujang_tasks`)
CREATE OR REPLACE FUNCTION public.trg_nxa_auto_chat_tasks()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_summary text;
  v_body text;
BEGIN
  v_summary := left(regexp_replace(coalesce(nullif(trim(NEW.result_summary), ''), nullif(trim(NEW.verification_note), ''), NEW.objective, ''), '\s+', ' ', 'g'), 240);

  IF NEW.status IN ('COMPLETED', 'VERIFIED', 'WAITING APPROVAL', 'FAILED', 'BLOCKED')
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    IF NEW.status IN ('COMPLETED', 'VERIFIED') THEN
      v_body := '[Tool: Auto-Notif • Pekerjaan Selesai]' || E'\n'
        || '### Tugas Selesai (' || NEW.status || ')' || E'\n'
        || '- Tugas: ' || coalesce(nullif(trim(NEW.title), ''), 'Tugas NXA') || E'\n'
        || '- Agen: ' || coalesce(nullif(trim(NEW.assigned_agent), ''), 'NXA')
        || CASE WHEN length(v_summary) > 0 THEN E'\n- Ringkasan: ' || v_summary ELSE '' END
        || E'\n- ID: `' || NEW.id::text || '`';
      PERFORM public.nxa_emit_auto_chat(NEW.owner_id, 'auto-chat:task:' || NEW.id::text || ':status:' || NEW.status, NEW.status, v_body);
    ELSIF NEW.status = 'WAITING APPROVAL' THEN
      v_body := '[Tool: Auto-Notif • Perlu Ditinjau]' || E'\n'
        || '### Tugas Menunggu Persetujuan' || E'\n'
        || '- Tugas: ' || coalesce(nullif(trim(NEW.title), ''), 'Tugas NXA') || E'\n'
        || '- Agen: ' || coalesce(nullif(trim(NEW.assigned_agent), ''), 'NXA')
        || CASE WHEN length(v_summary) > 0 THEN E'\n- Ringkasan: ' || v_summary ELSE '' END
        || E'\n- Buka `#approvals` untuk menyetujui atau menolak.';
      PERFORM public.nxa_emit_auto_chat(NEW.owner_id, 'auto-chat:task:' || NEW.id::text || ':status:' || NEW.status, 'IN_PROGRESS', v_body);
    ELSE
      v_body := '[Tool: Auto-Notif • Perlu Diperhatikan]' || E'\n'
        || '### Tugas Terhambat / Gagal (' || NEW.status || ')' || E'\n'
        || '- Tugas: ' || coalesce(nullif(trim(NEW.title), ''), 'Tugas NXA') || E'\n'
        || '- Agen: ' || coalesce(nullif(trim(NEW.assigned_agent), ''), 'NXA')
        || CASE WHEN length(v_summary) > 0 THEN E'\n- Catatan: ' || v_summary ELSE '' END
        || E'\n- Cek tab `#alerts` atau `#logs` untuk tindak lanjut.';
      PERFORM public.nxa_emit_auto_chat(NEW.owner_id, 'auto-chat:task:' || NEW.id::text || ':status:' || NEW.status, NEW.status, v_body);
    END IF;
  ELSIF upper(coalesce(NEW.qa_status, '')) IN ('VERIFIED', 'REJECTED')
     AND (TG_OP = 'INSERT' OR OLD.qa_status IS DISTINCT FROM NEW.qa_status) THEN
    IF upper(NEW.qa_status) = 'VERIFIED' THEN
      v_body := '[Tool: Auto-Notif • Perlu Ditinjau]' || E'\n'
        || '### QA Tugas Terverifikasi — Siap Ditinjau' || E'\n'
        || '- Tugas: ' || coalesce(nullif(trim(NEW.title), ''), 'Tugas NXA') || E'\n'
        || '- Agen: ' || coalesce(nullif(trim(NEW.assigned_agent), ''), 'NXA')
        || CASE WHEN length(v_summary) > 0 THEN E'\n- Ringkasan QA: ' || v_summary ELSE '' END
        || E'\n- Cek tab `#qa` atau `#approvals` jika siap dirilis.';
      PERFORM public.nxa_emit_auto_chat(NEW.owner_id, 'auto-chat:task:' || NEW.id::text || ':qa:' || NEW.qa_status, 'VERIFIED', v_body);
    ELSE
      v_body := '[Tool: Auto-Notif • Perlu Diperhatikan]' || E'\n'
        || '### QA Tugas Ditolak (REJECTED)' || E'\n'
        || '- Tugas: ' || coalesce(nullif(trim(NEW.title), ''), 'Tugas NXA') || E'\n'
        || '- Agen: ' || coalesce(nullif(trim(NEW.assigned_agent), ''), 'NXA')
        || CASE WHEN length(v_summary) > 0 THEN E'\n- Temuan QA: ' || v_summary ELSE '' END
        || E'\n- Cek tab `#qa` atau `#alerts`.';
      PERFORM public.nxa_emit_auto_chat(NEW.owner_id, 'auto-chat:task:' || NEW.id::text || ':qa:' || NEW.qa_status, 'FAILED', v_body);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nxa_auto_chat_tasks ON public.ujang_tasks;
CREATE TRIGGER trg_nxa_auto_chat_tasks
  AFTER INSERT OR UPDATE OF status, qa_status ON public.ujang_tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_nxa_auto_chat_tasks();

-- 3. Research Findings / Opportunity Drafts (`nxa_research_notes`)
CREATE OR REPLACE FUNCTION public.trg_nxa_auto_chat_research_notes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_score_val text;
  v_score_lbl text;
  v_draft_id text;
  v_body text;
BEGIN
  IF NEW.opportunity_draft IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.opportunity_draft IS NOT DISTINCT FROM NEW.opportunity_draft THEN
    RETURN NEW;
  END IF;

  v_score_val := nullif(trim(coalesce(NEW.opportunity_draft->'score'->>'value', '')), '');
  v_score_lbl := nullif(trim(coalesce(NEW.opportunity_draft->'score'->>'label', '')), '');
  v_draft_id := coalesce(nullif(trim(coalesce(NEW.opportunity_draft->>'id', '')), ''), 'draft');

  v_body := '[Tool: Auto-Notif • Temuan Perlu Ditinjau]' || E'\n'
    || '### Temuan Peluang Baru Perlu Ditinjau' || E'\n'
    || '- Topik: ' || coalesce(nullif(trim(NEW.topic), ''), 'Riset Peluang NXA') || E'\n'
    || CASE WHEN v_score_val IS NOT NULL THEN '- Skor: ' || v_score_val || '/100' || CASE WHEN v_score_lbl IS NOT NULL THEN ' (' || v_score_lbl || ')' ELSE '' END || E'\n' ELSE '' END
    || '- Task ID: `' || NEW.task_id::text || '`' || E'\n'
    || '- Buka `#opportunities` untuk memberi keputusan Validasi / Tolak / Tambah Bukti.';

  PERFORM public.nxa_emit_auto_chat(
    NEW.owner_id,
    'auto-chat:research:' || NEW.task_id::text || ':' || v_draft_id,
    'IN_PROGRESS',
    v_body
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nxa_auto_chat_research_notes ON public.nxa_research_notes;
CREATE TRIGGER trg_nxa_auto_chat_research_notes
  AFTER INSERT OR UPDATE OF opportunity_draft ON public.nxa_research_notes
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_nxa_auto_chat_research_notes();

-- 4. Approvals (`ujang_approvals`)
CREATE OR REPLACE FUNCTION public.trg_nxa_auto_chat_approvals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_body text;
BEGIN
  IF NEW.status <> 'WAITING APPROVAL' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  v_body := '[Tool: Auto-Notif • Perlu Ditinjau]' || E'\n'
    || '### Permintaan Persetujuan Baru (WAITING APPROVAL)' || E'\n'
    || '- Pemohon: ' || coalesce(nullif(trim(NEW.requester), ''), 'Sistem NXA')
    || ' · Risiko: ' || coalesce(nullif(trim(NEW.risk_level), ''), 'MEDIUM') || E'\n'
    || '- Ringkasan Aksi: ' || left(regexp_replace(coalesce(NEW.action_summary, ''), '\s+', ' ', 'g'), 240) || E'\n'
    || '- Buka `#approvals` untuk menyetujui atau menolak.';

  PERFORM public.nxa_emit_auto_chat(
    NEW.owner_id,
    'auto-chat:approval:' || NEW.id::text || ':WAITING_APPROVAL',
    'BLOCKED',
    v_body
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nxa_auto_chat_approvals ON public.ujang_approvals;
CREATE TRIGGER trg_nxa_auto_chat_approvals
  AFTER INSERT OR UPDATE OF status ON public.ujang_approvals
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_nxa_auto_chat_approvals();

-- 5. QA Runs (`ujang_qa_runs`)
CREATE OR REPLACE FUNCTION public.trg_nxa_auto_chat_qa_runs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_st text;
  v_body text;
BEGIN
  v_st := upper(trim(coalesce(NEW.status, '')));
  IF v_st NOT IN ('FAILED', 'VERIFIED', 'PASSED') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF v_st = 'FAILED' THEN
    v_body := '[Tool: Auto-Notif • Perlu Diperhatikan]' || E'\n'
      || '### Hasil QA Gagal (FAILED)' || E'\n'
      || '- Modul / Suite: ' || coalesce(nullif(trim(NEW.target_module), ''), '-') || ' / ' || coalesce(nullif(trim(NEW.test_suite), ''), '-') || E'\n'
      || '- Hasil: ' || coalesce(NEW.passed_count, 0) || ' lulus, ' || coalesce(NEW.failed_count, 0) || ' gagal' || E'\n'
      || '- Cek `#qa` dan `#alerts` untuk detail kegagalan.';
    PERFORM public.nxa_emit_auto_chat(NEW.owner_id, 'auto-chat:qa:' || NEW.id::text || ':' || v_st, 'FAILED', v_body);
  ELSE
    v_body := '[Tool: Auto-Notif • Pekerjaan Selesai]' || E'\n'
      || '### QA Terverifikasi (' || v_st || ')' || E'\n'
      || '- Modul / Suite: ' || coalesce(nullif(trim(NEW.target_module), ''), '-') || ' / ' || coalesce(nullif(trim(NEW.test_suite), ''), '-') || E'\n'
      || '- Hasil: ' || coalesce(NEW.passed_count, 0) || ' lulus, ' || coalesce(NEW.failed_count, 0) || ' gagal';
    PERFORM public.nxa_emit_auto_chat(NEW.owner_id, 'auto-chat:qa:' || NEW.id::text || ':' || v_st, 'VERIFIED', v_body);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nxa_auto_chat_qa_runs ON public.ujang_qa_runs;
CREATE TRIGGER trg_nxa_auto_chat_qa_runs
  AFTER INSERT OR UPDATE OF status ON public.ujang_qa_runs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_nxa_auto_chat_qa_runs();

-- 6. Unresolved Security Events (`ujang_security_events`)
CREATE OR REPLACE FUNCTION public.trg_nxa_auto_chat_security_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_body text;
BEGIN
  IF coalesce(NEW.resolved, false) = true THEN
    RETURN NEW;
  END IF;
  IF upper(trim(coalesce(NEW.severity, ''))) NOT IN ('WARNING', 'SECURITY_INCIDENT', 'CRITICAL', 'OUTAGE') THEN
    RETURN NEW;
  END IF;

  v_body := '[Tool: Auto-Notif • Perlu Diperhatikan]' || E'\n'
    || '### Temuan Keamanan / Insiden (' || upper(NEW.severity) || ')' || E'\n'
    || '- Kode Event: `' || coalesce(nullif(trim(NEW.event_code), ''), 'SECURITY_EVENT') || '` · Aktor: ' || coalesce(nullif(trim(NEW.actor), ''), 'SISTEM') || E'\n'
    || '- Detail: ' || left(regexp_replace(coalesce(NEW.detail, ''), '\s+', ' ', 'g'), 240) || E'\n'
    || '- Segera periksa tab `#alerts`.';

  PERFORM public.nxa_emit_auto_chat(
    NEW.owner_id,
    'auto-chat:security:' || NEW.id::text,
    'BLOCKED',
    v_body
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nxa_auto_chat_security_events ON public.ujang_security_events;
CREATE TRIGGER trg_nxa_auto_chat_security_events
  AFTER INSERT ON public.ujang_security_events
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_nxa_auto_chat_security_events();

-- 7. Workflow Runs (`ujang_flow_runs`)
CREATE OR REPLACE FUNCTION public.trg_nxa_auto_chat_flow_runs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_st text;
  v_body text;
BEGIN
  v_st := upper(trim(coalesce(NEW.status, '')));
  IF v_st NOT IN ('COMPLETED', 'FAILED') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF v_st = 'COMPLETED' THEN
    v_body := '[Tool: Auto-Notif • Pekerjaan Selesai]' || E'\n'
      || '### Workflow Selesai (' || coalesce(nullif(trim(NEW.name), ''), 'NXA Flow') || ')' || E'\n'
      || '- Step: ' || coalesce(NEW.step, 0) || ' · Percobaan: ' || coalesce(NEW.attempts, 0);
    PERFORM public.nxa_emit_auto_chat(NEW.owner_id, 'auto-chat:flow:' || NEW.id::text || ':' || v_st, 'COMPLETED', v_body);
  ELSE
    v_body := '[Tool: Auto-Notif • Perlu Diperhatikan]' || E'\n'
      || '### Workflow Gagal (' || coalesce(nullif(trim(NEW.name), ''), 'NXA Flow') || ')' || E'\n'
      || '- Step: ' || coalesce(NEW.step, 0) || ' · Percobaan: ' || coalesce(NEW.attempts, 0) || E'\n'
      || '- Periksa `#alerts` dan `#logs`.';
    PERFORM public.nxa_emit_auto_chat(NEW.owner_id, 'auto-chat:flow:' || NEW.id::text || ':' || v_st, 'FAILED', v_body);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nxa_auto_chat_flow_runs ON public.ujang_flow_runs;
CREATE TRIGGER trg_nxa_auto_chat_flow_runs
  AFTER INSERT OR UPDATE OF status ON public.ujang_flow_runs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_nxa_auto_chat_flow_runs();

-- Least-privilege execution hardening: internal emitter & trigger functions never exposed to RPC callers
REVOKE ALL ON FUNCTION public.nxa_emit_auto_chat(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_nxa_auto_chat_dev_goals() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_nxa_auto_chat_tasks() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_nxa_auto_chat_research_notes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_nxa_auto_chat_approvals() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_nxa_auto_chat_qa_runs() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_nxa_auto_chat_security_events() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_nxa_auto_chat_flow_runs() FROM PUBLIC, anon, authenticated;
