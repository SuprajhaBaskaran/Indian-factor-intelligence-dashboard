BEGIN;
CREATE FUNCTION public.admin_service_status_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE worker jsonb;
DECLARE last_evaluation timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role::text='admin'
  ) THEN
    RAISE EXCEPTION 'Administrator role required' USING ERRCODE='42501';
  END IF;
  SELECT jsonb_build_object('status', status, 'generation',generation,'startedAt',started_at,'completedAt',completed_at)
    INTO worker FROM public.monitor_runs_v9 ORDER BY started_at DESC LIMIT 1;
  SELECT max(last_evaluated_at) INTO last_evaluation FROM public.monitor_preferences_v9;
  RETURN jsonb_build_object(
    'portfolioRpc',pg_catalog.to_regprocedure('public.read_portfolio_v3(uuid)') IS NOT NULL,
    'inboxRpc',pg_catalog.to_regprocedure('public.notification_inbox_v4(uuid)') IS NOT NULL,
    'workerRun',worker,'lastEvaluation',last_evaluation
  );
END $$;
REVOKE ALL ON FUNCTION public.admin_service_status_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_service_status_v1() TO authenticated;

CREATE FUNCTION public.monitor_history_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE account uuid := auth.uid();
BEGIN
  IF account IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('generation',r.generation,
    'mode',r.mode,'evaluatedAt',r.persisted_at) ORDER BY r.persisted_at DESC)
    FROM (SELECT generation,mode,persisted_at FROM public.monitor_receipts_v9
      WHERE owner_id=account ORDER BY persisted_at DESC,run_id DESC LIMIT 10) r), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.monitor_history_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.monitor_history_v1() TO authenticated;
COMMIT;
