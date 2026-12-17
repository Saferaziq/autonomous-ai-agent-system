ALTER TABLE public.ujang_projects
  ADD COLUMN IF NOT EXISTS is_product_offer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS product_name text,
  ADD COLUMN IF NOT EXISTS product_tagline text,
  ADD COLUMN IF NOT EXISTS product_flow text,
  ADD COLUMN IF NOT EXISTS product_advantages text,
  ADD COLUMN IF NOT EXISTS target_audience text,
  ADD COLUMN IF NOT EXISTS pricing_summary text,
  ADD COLUMN IF NOT EXISTS cta_link text,
  ADD COLUMN IF NOT EXISTS synced_to_agents_at timestamptz;

ALTER TABLE public.ujang_agents
  ADD COLUMN IF NOT EXISTS product_context jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.ujang_skills
  ADD COLUMN IF NOT EXISTS product_context jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_ujang_projects_owner_product_offer
  ON public.ujang_projects (owner_id, is_product_offer, created_at DESC);

CREATE OR REPLACE FUNCTION public.sync_nxa_products_to_agents()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_owner uuid := auth.uid();
  v_now timestamptz := now();
  v_products jsonb := '[]'::jsonb;
  v_product_count integer := 0;
  v_agent_count integer := 0;
  v_skill_count integer := 0;
  v_payload jsonb;
  v_guard text := '(^|[^a-z0-9])(kas(ir)?|pos|hrd|asnet|addr|reimbursement|payslips?|employees|leave[[:space:]._-]+requests|technician[[:space:]._-]+assets|(pt[[:space:]._-]+)?adi[[:space:]._-]+sanggoro)($|[^a-z0-9])';
BEGIN
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
  END IF;

  SELECT
    coalesce(jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'name', coalesce(nullif(btrim(p.product_name), ''), p.title),
        'tagline', coalesce(p.product_tagline, ''),
        'description', coalesce(p.description, ''),
        'flow', coalesce(p.product_flow, ''),
        'advantages', coalesce(p.product_advantages, ''),
        'target_audience', coalesce(p.target_audience, ''),
        'pricing_summary', coalesce(p.pricing_summary, ''),
        'selling_price_idr', coalesce(p.selling_price_idr, 0),
        'cta_link', coalesce(p.cta_link, ''),
        'status', coalesce(p.status, 'ACTIVE')
      ) ORDER BY p.created_at DESC
    ), '[]'::jsonb),
    count(*)::integer
  INTO v_products, v_product_count
  FROM public.ujang_projects p
  WHERE p.owner_id = v_owner
    AND p.is_product_offer = true
    AND coalesce(upper(p.status), 'ACTIVE') NOT IN ('ARCHIVED', 'CANCELLED')
    AND coalesce(p.product_name, '') !~* v_guard
    AND coalesce(p.title, '') !~* v_guard
    AND coalesce(p.description, '') !~* v_guard;

  v_payload := jsonb_build_object(
    'synced_at', v_now,
    'product_count', v_product_count,
    'products', v_products
  );

  UPDATE public.ujang_projects
  SET synced_to_agents_at = v_now,
      updated_at = v_now
  WHERE owner_id = v_owner
    AND is_product_offer = true
    AND coalesce(upper(status), 'ACTIVE') NOT IN ('ARCHIVED', 'CANCELLED')
    AND coalesce(product_name, '') !~* v_guard
    AND coalesce(title, '') !~* v_guard;

  UPDATE public.ujang_agents
  SET product_context = v_payload,
      updated_at = v_now
  WHERE owner_id = v_owner;
  GET DIAGNOSTICS v_agent_count = ROW_COUNT;

  UPDATE public.ujang_skills
  SET product_context = v_payload
  WHERE owner_id = v_owner;
  GET DIAGNOSTICS v_skill_count = ROW_COUNT;

  INSERT INTO public.ujang_audit_logs (owner_id, actor, event_type, detail, status)
  VALUES (
    v_owner,
    'NXA_DASHBOARD',
    'RUNTIME_SYNC_PRODUCTS',
    format('Sinkronisasi %s produk penawaran ke %s agen & %s skill', v_product_count, v_agent_count, v_skill_count),
    'EXECUTED'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'synced_products', v_product_count,
    'synced_agents', v_agent_count,
    'synced_skills', v_skill_count,
    'synced_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_nxa_products_to_agents() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_nxa_products_to_agents() TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_nxa_auto_chat_dev_goals_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_status text := upper(coalesce(NEW.status, ''));
  v_old_status text := upper(coalesce(OLD.status, ''));
  v_summary text := left(coalesce(NEW.result->>'summary', ''), 280);
  v_branch text := left(coalesce(NEW.result->>'branch', ''), 80);
  v_hint text := '';
  v_body text;
BEGIN
  IF TG_OP = 'UPDATE' AND v_status = v_old_status THEN
    RETURN NEW;
  END IF;

  IF v_status IN ('COMPLETED', 'MERGED', 'READY_REVIEW', 'FAILED') THEN
    IF v_status = 'FAILED' AND v_summary ~* '403|forbidden' THEN
      v_hint := E'\n- Penyebab: Worker VPS (`nxa-autodev-pilot`) menerima HTTP 403 Forbidden saat memanggil API eksternal (cek API key AI / token GitHub di VPS).';
    END IF;

    v_body := format(
      E'### %s\n- Target: %s\n- ID Goal: `%s`%s%s%s',
      CASE v_status
        WHEN 'COMPLETED' THEN 'Dev Goal Selesai (COMPLETED)'
        WHEN 'MERGED' THEN 'Dev Goal Merged (MERGED)'
        WHEN 'READY_REVIEW' THEN 'Dev Goal Siap Ditinjau (READY_REVIEW)'
        ELSE 'Dev Goal Gagal (FAILED)'
      END,
      left(coalesce(NEW.goal, 'Goal NXA'), 220),
      NEW.id,
      CASE WHEN v_branch <> '' THEN format(E'\n- Branch: `%s`', v_branch) ELSE '' END,
      CASE WHEN v_summary <> '' THEN format(E'\n- Ringkasan: %s', v_summary) ELSE '' END,
      v_hint
    );

    PERFORM public.nxa_emit_auto_chat(
      NEW.owner_id,
      CASE WHEN v_status IN ('COMPLETED', 'MERGED') THEN 'COMPLETED' ELSE 'NEEDS_REVIEW' END,
      format('dev_goal:%s:%s', NEW.id, v_status),
      v_body
    );
  END IF;

  RETURN NEW;
END;
$$;
