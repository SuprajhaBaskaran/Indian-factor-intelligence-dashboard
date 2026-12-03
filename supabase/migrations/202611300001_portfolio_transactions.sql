-- Staging candidate. Inspect existing columns, grants and owner RLS before applying.
BEGIN;

ALTER TABLE public.portfolios ADD COLUMN IF NOT EXISTS portfolio_version bigint NOT NULL DEFAULT 0;
ALTER TABLE public.portfolio_holdings ADD COLUMN IF NOT EXISTS isin text;
ALTER TABLE public.model_runs ADD COLUMN IF NOT EXISTS snapshot_generation_id text;
ALTER TABLE public.model_runs ADD COLUMN IF NOT EXISTS model_configuration_version text;
ALTER TABLE public.model_runs ADD COLUMN IF NOT EXISTS information_cutoff timestamptz;
ALTER TABLE public.trade_plans ADD COLUMN IF NOT EXISTS portfolio_id uuid REFERENCES public.portfolios(id);
ALTER TABLE public.trade_plans ADD COLUMN IF NOT EXISTS portfolio_version bigint;
ALTER TABLE public.trade_plans ADD COLUMN IF NOT EXISTS snapshot_generation_id text;
ALTER TABLE public.trade_plans ADD COLUMN IF NOT EXISTS model_configuration_version text;
ALTER TABLE public.trade_plans ADD COLUMN IF NOT EXISTS information_cutoff timestamptz;
ALTER TABLE public.trade_plans ADD COLUMN IF NOT EXISTS assessment_generated_at timestamptz;
ALTER TABLE public.trade_plans ADD COLUMN IF NOT EXISTS proposal_key text;
ALTER TABLE public.trade_plans ADD COLUMN IF NOT EXISTS proposal_evidence jsonb;
ALTER TABLE public.trade_plan_items ADD COLUMN IF NOT EXISTS quote_date date;
CREATE UNIQUE INDEX IF NOT EXISTS portfolio_holdings_v3_identity ON public.portfolio_holdings(portfolio_id,symbol);
CREATE UNIQUE INDEX IF NOT EXISTS watchlist_items_v3_identity ON public.watchlist_items(watchlist_id,symbol);
CREATE UNIQUE INDEX IF NOT EXISTS cash_balances_v3_identity ON public.cash_balances(portfolio_id);
CREATE UNIQUE INDEX IF NOT EXISTS trade_plans_v3_proposal ON public.trade_plans(user_id,proposal_key);

CREATE OR REPLACE FUNCTION public.read_portfolio_v3(p_portfolio uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE current_version bigint;
BEGIN
  SELECT portfolio_version INTO STRICT current_version FROM public.portfolios
    WHERE id=p_portfolio AND user_id=auth.uid() FOR SHARE;
  RETURN jsonb_build_object('version',current_version,
    'cash',COALESCE((SELECT amount FROM public.cash_balances WHERE portfolio_id=p_portfolio),0),
    'holdings',COALESCE((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'symbol',symbol,'quantity',quantity,'avgPrice',avg_price,'isin',isin)) ORDER BY symbol)
      FROM public.portfolio_holdings WHERE portfolio_id=p_portfolio),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.replace_portfolio_v3(p_portfolio uuid,p_version bigint,p_cash numeric,p_holdings jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE current_version bigint;
BEGIN
  SELECT portfolio_version INTO STRICT current_version FROM public.portfolios
    WHERE id=p_portfolio AND user_id=auth.uid() FOR UPDATE;
  IF current_version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'portfolio version conflict'; END IF;
  IF p_cash IS NULL OR p_cash::text IN ('NaN','Infinity','-Infinity') OR p_cash<0
    OR jsonb_typeof(p_holdings) IS DISTINCT FROM 'array'
    OR EXISTS (SELECT 1 FROM jsonb_to_recordset(p_holdings) AS r(symbol text,quantity numeric,avg_price numeric,isin text)
      WHERE symbol IS NULL OR symbol !~ '^[A-Z0-9][A-Z0-9&-]{0,29}$' OR symbol ~ '-(EQ|BE|SM|BZ)$'
        OR quantity IS NULL OR quantity<=0 OR quantity<>trunc(quantity) OR quantity>9007199254740991
        OR (avg_price IS NOT NULL AND (avg_price<=0 OR avg_price::text IN ('NaN','Infinity','-Infinity')))
        OR (isin IS NOT NULL AND isin !~ '^IN[A-Z0-9]{9}[0-9]$'))
    OR EXISTS (SELECT 1 FROM jsonb_to_recordset(p_holdings) AS r(isin text) WHERE isin IS NOT NULL GROUP BY isin HAVING count(*)>1)
  THEN RAISE EXCEPTION 'invalid portfolio input'; END IF;
  DELETE FROM public.portfolio_holdings WHERE portfolio_id=p_portfolio;
  INSERT INTO public.portfolio_holdings(portfolio_id,symbol,quantity,avg_price,isin)
    SELECT p_portfolio,symbol,quantity,avg_price,isin
    FROM jsonb_to_recordset(p_holdings) AS r(symbol text,quantity numeric,avg_price numeric,isin text);
  INSERT INTO public.cash_balances(portfolio_id,amount) VALUES(p_portfolio,round(p_cash,2))
    ON CONFLICT(portfolio_id) DO UPDATE SET amount=EXCLUDED.amount;
  UPDATE public.portfolios SET portfolio_version=current_version+1
    WHERE id=p_portfolio AND user_id=auth.uid() RETURNING portfolio_version INTO STRICT current_version;
  RETURN current_version;
END $$;

CREATE OR REPLACE FUNCTION public.replace_watchlist_v3(p_watchlist uuid,p_symbols text[])
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM id FROM public.watchlists WHERE id=p_watchlist AND user_id=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'watchlist unavailable'; END IF;
  IF p_symbols IS NULL OR EXISTS (SELECT 1 FROM unnest(p_symbols) s WHERE s IS NULL OR s !~ '^[A-Z0-9][A-Z0-9&-]{0,29}$')
    THEN RAISE EXCEPTION 'invalid watchlist'; END IF;
  DELETE FROM public.watchlist_items WHERE watchlist_id=p_watchlist;
  INSERT INTO public.watchlist_items(watchlist_id,symbol) SELECT p_watchlist,s FROM (SELECT DISTINCT unnest(p_symbols) s) x;
END $$;

CREATE OR REPLACE FUNCTION public.save_trade_plan_v3(p_portfolio uuid,p_version bigint,p_key text,
 p_snapshot text,p_model_run uuid,p_cutoff timestamptz,p_model_version text,p_generated_at timestamptz,p_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE current_version bigint; saved_id uuid; previous jsonb; signal_day date; evidence jsonb;
BEGIN
  SELECT portfolio_version INTO STRICT current_version FROM public.portfolios
    WHERE id=p_portfolio AND user_id=auth.uid() FOR UPDATE;
  IF p_key IS NULL OR p_key !~ '^[a-f0-9]{64}$' OR p_snapshot IS NULL OR p_snapshot !~ '^[a-f0-9]{32}$'
    OR p_generated_at IS NULL OR p_cutoff IS NULL OR p_generated_at<p_cutoff OR p_generated_at>now()
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items)=0
  THEN RAISE EXCEPTION 'invalid proposal envelope'; END IF;
  evidence := jsonb_build_object('snapshot',p_snapshot,'model_run',p_model_run,'version',p_version,
    'portfolio',p_portfolio,'cutoff',p_cutoff,'model_version',p_model_version,'items',p_items);
  SELECT id,proposal_evidence INTO saved_id,previous FROM public.trade_plans WHERE user_id=auth.uid() AND proposal_key=p_key;
  IF FOUND THEN
    IF previous IS DISTINCT FROM evidence THEN RAISE EXCEPTION 'proposal key conflict'; END IF;
    RETURN saved_id;
  END IF;
  IF current_version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'portfolio version conflict'; END IF;
  SELECT signal_date INTO STRICT signal_day FROM public.model_runs WHERE id=p_model_run
    AND snapshot_generation_id=p_snapshot AND model_configuration_version=p_model_version AND information_cutoff=p_cutoff;
  IF signal_day IS NULL OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS r(symbol text,current_quantity bigint,target_quantity bigint,
      executable_quantity bigint,action text,quote_date date)
    LEFT JOIN public.portfolio_holdings h ON h.portfolio_id=p_portfolio AND h.symbol=r.symbol
    WHERE r.symbol IS NULL OR r.symbol !~ '^[A-Z0-9][A-Z0-9&-]{0,29}$'
      OR r.quote_date IS NULL OR r.quote_date>(p_cutoff AT TIME ZONE 'Asia/Kolkata')::date
      OR r.current_quantity IS DISTINCT FROM COALESCE(h.quantity,0)
      OR r.target_quantity IS NULL OR r.target_quantity<0 OR r.executable_quantity IS NULL OR r.executable_quantity=0
      OR r.executable_quantity < -r.current_quantity OR r.action IS DISTINCT FROM
        CASE WHEN r.executable_quantity>0 THEN CASE WHEN r.current_quantity=0 THEN 'BUY' ELSE 'ADD' END
          ELSE CASE WHEN r.executable_quantity=-r.current_quantity THEN 'SELL' ELSE 'REDUCE' END END)
    OR EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS r(symbol text) GROUP BY symbol HAVING count(*)>1)
  THEN RAISE EXCEPTION 'invalid proposal items or stale holdings'; END IF;
  INSERT INTO public.trade_plans(user_id,model_run_id,action,status,signal_date,portfolio_id,portfolio_version,
    snapshot_generation_id,model_configuration_version,information_cutoff,assessment_generated_at,proposal_key,proposal_evidence)
    VALUES(auth.uid(),p_model_run,'PERSONALIZED','draft',signal_day,p_portfolio,p_version,p_snapshot,p_model_version,
      p_cutoff,p_generated_at,p_key,evidence) RETURNING id INTO saved_id;
  INSERT INTO public.trade_plan_items(trade_plan_id,symbol,current_quantity,target_quantity,executable_quantity,action,reason,quote_date)
    SELECT saved_id,symbol,current_quantity,target_quantity,executable_quantity,action,reason,quote_date
    FROM jsonb_to_recordset(p_items) AS r(symbol text,current_quantity bigint,target_quantity bigint,
      executable_quantity bigint,action text,reason text,quote_date date);
  RETURN saved_id;
END $$;

REVOKE ALL ON FUNCTION public.read_portfolio_v3(uuid), public.replace_portfolio_v3(uuid,bigint,numeric,jsonb),
 public.replace_watchlist_v3(uuid,text[]), public.save_trade_plan_v3(uuid,bigint,text,text,uuid,timestamptz,text,timestamptz,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_portfolio_v3(uuid), public.replace_portfolio_v3(uuid,bigint,numeric,jsonb),
 public.replace_watchlist_v3(uuid,text[]), public.save_trade_plan_v3(uuid,bigint,text,text,uuid,timestamptz,text,timestamptz,jsonb) TO authenticated;
COMMIT;
