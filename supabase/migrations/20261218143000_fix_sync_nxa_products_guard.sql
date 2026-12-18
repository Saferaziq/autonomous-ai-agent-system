-- Archive legacy incomplete duplicate stub of NexaFlow Kasir (missing tagline/flow/advantages)
UPDATE public.ujang_projects
SET status = 'ARCHIVED',
    updated_at = now()
WHERE id = 'c3921e44-bbac-4adb-8d4e-cbc17e5edbb6'::uuid
  AND owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'::uuid
  AND is_product_offer = true
  AND product_tagline IS NULL
  AND product_flow IS NULL
  AND product_advantages IS NULL;

-- Fix sync_nxa_products_to_agents() so Owner-approved NexaFlow marketing products
-- (e.g. NexaFlow Kasir, NexaFlow Karyawan & HRD) sync to ujang_agents & ujang_skills,
-- while still blocking internal entities (ASNET/ADDR/Adi Sanggoro) and isolated DB table names.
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
  v_guard text := '(^|[^a-z0-9])(asnet|addr|kas_entries|hrd_settings|payslips?|employees|leave[[:space:]._-]+requests|technician[[:space:]._-]+assets|(pt[[:space:]._-]+)?adi[[:space:]._-]+sanggoro)($|[^a-z0-9])';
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
    AND coalesce(title, '') !~* v_guard
    AND coalesce(description, '') !~* v_guard;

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
