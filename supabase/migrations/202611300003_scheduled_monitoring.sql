BEGIN;
CREATE TABLE public.monitor_preferences_v9 (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  portfolio_id uuid NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  last_evaluated_at timestamptz,
  last_generation text
);
CREATE TABLE public.monitor_runs_v9 (
  id uuid PRIMARY KEY,
  generation text NOT NULL CHECK (generation ~ '^[0-9a-f]{32}$'),
  mode text NOT NULL CHECK (mode IN ('current','stale')),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  status text NOT NULL DEFAULT 'running',
  summary jsonb
);
CREATE UNIQUE INDEX monitor_single_running_v9 ON public.monitor_runs_v9 ((1)) WHERE status='running';
CREATE TABLE public.monitor_receipts_v9 (
  run_id uuid NOT NULL REFERENCES public.monitor_runs_v9(id),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  portfolio_id uuid NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  generation text NOT NULL,
  mode text NOT NULL,
  version bigint NOT NULL,
  persisted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(owner_id, portfolio_id, generation, mode, version)
);
CREATE TABLE public.monitor_attempts_v9 (
  run_id uuid NOT NULL REFERENCES public.monitor_runs_v9(id),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK(status IN ('failed','skipped')),
  attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(run_id,owner_id)
);
ALTER TABLE public.monitor_preferences_v9 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitor_runs_v9 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitor_receipts_v9 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitor_attempts_v9 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.monitor_preferences_v9,public.monitor_runs_v9,public.monitor_receipts_v9,public.monitor_attempts_v9 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.monitor_settings_v9(p_portfolio uuid DEFAULT NULL,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner uuid := auth.uid();
BEGIN
  IF owner IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_enabled IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.portfolios WHERE id=p_portfolio AND user_id=owner)
      THEN RAISE EXCEPTION 'Portfolio unavailable'; END IF;
    INSERT INTO public.monitor_preferences_v9(owner_id,portfolio_id,enabled)
    VALUES(owner,p_portfolio,p_enabled) ON CONFLICT(owner_id) DO UPDATE
      SET enabled=excluded.enabled,portfolio_id=excluded.portfolio_id,
          last_evaluated_at=CASE WHEN monitor_preferences_v9.portfolio_id=excluded.portfolio_id
            THEN monitor_preferences_v9.last_evaluated_at END,
          last_generation=CASE WHEN monitor_preferences_v9.portfolio_id=excluded.portfolio_id
            THEN monitor_preferences_v9.last_generation END;
  END IF;
  RETURN coalesce((SELECT jsonb_build_object('enabled',enabled,'lastEvaluatedAt',last_evaluated_at,'generation',last_generation)
    FROM public.monitor_preferences_v9 WHERE owner_id=owner),'{"enabled":false}'::jsonb);
END $$;

CREATE FUNCTION public.monitor_begin_v9(p_run uuid,p_generation text,p_mode text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.monitor_runs_v9 SET status='interrupted',completed_at=clock_timestamp()
    WHERE status='running' AND started_at < clock_timestamp()-interval '10 minutes';
  INSERT INTO public.monitor_runs_v9(id,generation,mode) VALUES(p_run,p_generation,p_mode) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN -1; END IF;
  RETURN (SELECT count(*) FROM public.monitor_preferences_v9 WHERE enabled);
END $$;

CREATE FUNCTION public.monitor_batch_v9(p_run uuid,p_after uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
SELECT coalesce(jsonb_agg(to_jsonb(batch) ORDER BY batch.owner), '[]'::jsonb) FROM (
 SELECT m.owner_id AS owner, p.id AS "portfolioId", p.portfolio_version AS version,
   coalesce((SELECT amount FROM public.cash_balances WHERE portfolio_id=p.id),0) AS cash,
   coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('symbol',h.symbol,'quantity',h.quantity,
      'avgPrice',h.avg_price,'isin',h.isin)) ORDER BY h.symbol) FROM public.portfolio_holdings h WHERE h.portfolio_id=p.id),'[]'::jsonb) AS holdings,
   coalesce((SELECT risk_preference FROM public.user_preferences WHERE user_id=m.owner_id LIMIT 1),'moderate') AS preference,
   coalesce((SELECT jsonb_agg(i.symbol ORDER BY i.symbol) FROM public.watchlist_items i
     WHERE i.watchlist_id=(SELECT w.id FROM public.watchlists w WHERE w.user_id=m.owner_id ORDER BY w.id LIMIT 1)),'[]'::jsonb) AS watchlist,
   coalesce(inbox.revision,0) AS revision, coalesce(inbox.rows,'[]'::jsonb) AS rows
 FROM public.monitor_preferences_v9 m JOIN public.portfolios p ON p.id=m.portfolio_id AND p.user_id=m.owner_id
 JOIN public.monitor_runs_v9 r ON r.id=p_run AND r.status='running'
 LEFT JOIN public.notification_inbox_v4_state inbox ON inbox.user_id=m.owner_id
 WHERE m.enabled AND (p_after IS NULL OR m.owner_id>p_after)
 AND NOT EXISTS (SELECT 1 FROM public.monitor_receipts_v9 t WHERE t.owner_id=m.owner_id
  AND t.portfolio_id=p.id AND t.version=p.portfolio_version AND t.generation=r.generation AND t.mode=r.mode)
 ORDER BY m.owner_id LIMIT 10
) batch
$$;

CREATE FUNCTION public.monitor_commit_v9(p_run uuid,p_owner uuid,p_portfolio uuid,p_version bigint,p_revision bigint,p_rows jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.monitor_runs_v9;
DECLARE prior jsonb;
BEGIN
  SELECT * INTO STRICT job FROM public.monitor_runs_v9 WHERE id=p_run AND status='running' FOR SHARE;
  PERFORM 1 FROM public.monitor_preferences_v9 WHERE owner_id=p_owner AND portfolio_id=p_portfolio AND enabled FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.portfolios WHERE id=p_portfolio AND user_id=p_owner AND portfolio_version=p_version FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.notification_inbox_v4_state(user_id) VALUES(p_owner) ON CONFLICT DO NOTHING;
  SELECT rows INTO prior FROM public.notification_inbox_v4_state WHERE user_id=p_owner AND revision=p_revision FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array'
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) x GROUP BY x->>'id' HAVING count(*)>1 OR x->>'id' IS NULL)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) x WHERE x->'simulation' IS DISTINCT FROM 'false'::jsonb)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(prior) a LEFT JOIN jsonb_array_elements(p_rows) b ON a->>'id'=b->>'id'
      WHERE (a-ARRAY['status','endedAt']) IS DISTINCT FROM (b-ARRAY['status','endedAt'])
        OR (a->>'status'<>'active' AND a IS DISTINCT FROM b))
    THEN RAISE EXCEPTION 'Invalid inbox transition'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) x
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(prior) y WHERE y->>'id'=x->>'id')
      AND (x->>'snapshotId' IS DISTINCT FROM job.generation OR (x->>'portfolioVersion')::bigint IS DISTINCT FROM p_version))
    THEN RAISE EXCEPTION 'Invalid event provenance'; END IF;
  INSERT INTO public.monitor_receipts_v9(run_id,owner_id,portfolio_id,generation,mode,version)
    VALUES(job.id,p_owner,p_portfolio,job.generation,job.mode,p_version) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.notification_inbox_v4_state SET rows=p_rows,revision=revision+1 WHERE user_id=p_owner AND p_rows IS DISTINCT FROM prior;
  UPDATE public.monitor_preferences_v9 SET last_evaluated_at=clock_timestamp(),last_generation=job.generation WHERE owner_id=p_owner;
  RETURN true;
END $$;

CREATE FUNCTION public.monitor_attempt_v9(p_run uuid,p_owner uuid,p_status text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 INSERT INTO public.monitor_attempts_v9(run_id,owner_id,status)
 SELECT r.id,p.owner_id,p_status FROM public.monitor_runs_v9 r CROSS JOIN public.monitor_preferences_v9 p
 WHERE r.id=p_run AND r.status='running' AND p.owner_id=p_owner AND p_status IN ('failed','skipped')
 ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION public.monitor_finish_v9(p_run uuid,p_status text,p_summary jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 UPDATE public.monitor_runs_v9 SET status=p_status,summary=p_summary,completed_at=clock_timestamp()
 WHERE id=p_run AND status='running' AND p_status IN ('complete','partial','failed')
$$;
REVOKE ALL ON FUNCTION public.monitor_settings_v9(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.monitor_settings_v9(uuid,boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.monitor_begin_v9(uuid,text,text),public.monitor_batch_v9(uuid,uuid),
 public.monitor_commit_v9(uuid,uuid,uuid,bigint,bigint,jsonb),public.monitor_attempt_v9(uuid,uuid,text),public.monitor_finish_v9(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.monitor_begin_v9(uuid,text,text),public.monitor_batch_v9(uuid,uuid),
 public.monitor_commit_v9(uuid,uuid,uuid,bigint,bigint,jsonb),public.monitor_attempt_v9(uuid,uuid,text),public.monitor_finish_v9(uuid,text,jsonb) TO service_role;
COMMIT;
