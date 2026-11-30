BEGIN;
CREATE TABLE IF NOT EXISTS public.notification_inbox_v4_state (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0,
  rows jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(rows)='array')
);
ALTER TABLE public.notification_inbox_v4_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY inbox_v4_owner ON public.notification_inbox_v4_state FOR ALL TO authenticated
  USING (user_id=auth.uid()) WITH CHECK (user_id=auth.uid());
REVOKE ALL ON public.notification_inbox_v4_state FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.notification_inbox_v4(p_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN p_owner=auth.uid() THEN coalesce(
    (SELECT jsonb_build_object('revision',revision,'rows',rows)
      FROM public.notification_inbox_v4_state WHERE user_id=auth.uid()),
    jsonb_build_object('revision',0,'rows','[]'::jsonb)) END
$$;

CREATE FUNCTION public.write_notification_inbox_v4(p_owner uuid,p_revision bigint,p_rows jsonb,p_portfolio_version bigint,p_portfolio uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_revision bigint;
  prior_rows jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_owner IS DISTINCT FROM auth.uid() OR p_revision IS NULL OR p_revision<0 OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid notification payload';
  END IF;
  IF p_portfolio_version IS NOT NULL THEN
    PERFORM 1 FROM public.portfolios
      WHERE id=p_portfolio AND user_id=auth.uid() AND portfolio_version=p_portfolio_version FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Portfolio version changed'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) r
    WHERE jsonb_typeof(r) IS DISTINCT FROM 'object' OR r->'simulation' IS DISTINCT FROM 'false'::jsonb
      OR NOT (r ?& ARRAY['id','key','snapshotId','cutoff','category','subject','detail','observedAt','generatedAt','rule','severity','status','evaluation'])
      OR nullif(r->>'id','') IS NULL OR nullif(r->>'snapshotId','') IS NULL
      OR coalesce(r->>'status','') NOT IN ('active','resolved','superseded')
      OR coalesce(r->>'severity','') NOT IN ('information','review','warning','critical')
      OR jsonb_typeof(r->'evaluation') IS DISTINCT FROM 'object')
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_rows) r GROUP BY r->>'id' HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Invalid event identity';
  END IF;
  INSERT INTO public.notification_inbox_v4_state(user_id) VALUES(auth.uid()) ON CONFLICT DO NOTHING;
  SELECT rows INTO prior_rows FROM public.notification_inbox_v4_state
    WHERE user_id=auth.uid() AND revision=p_revision FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notification revision changed' USING ERRCODE='40001'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(prior_rows) old_event
    LEFT JOIN jsonb_array_elements(p_rows) new_event ON new_event->>'id'=old_event->>'id'
    WHERE new_event IS NULL OR
      (new_event - ARRAY['readAt','acknowledgedAt','deliveredAt','status','endedAt']) IS DISTINCT FROM
      (old_event - ARRAY['readAt','acknowledgedAt','deliveredAt','status','endedAt']) OR
      (old_event->>'status'<>'active' AND (new_event->>'status' IS DISTINCT FROM old_event->>'status'
        OR new_event->>'endedAt' IS DISTINCT FROM old_event->>'endedAt')) OR
      (old_event->>'readAt' IS NOT NULL AND new_event->>'readAt' IS DISTINCT FROM old_event->>'readAt') OR
      (old_event->>'acknowledgedAt' IS NOT NULL AND new_event->>'acknowledgedAt' IS DISTINCT FROM old_event->>'acknowledgedAt') OR
      (old_event->>'deliveredAt' IS NOT NULL AND new_event->>'deliveredAt' IS DISTINCT FROM old_event->>'deliveredAt')
  ) THEN RAISE EXCEPTION 'Invalid notification history transition'; END IF;
  UPDATE public.notification_inbox_v4_state SET revision=revision+1, rows=p_rows
    WHERE user_id=auth.uid() AND revision=p_revision RETURNING revision INTO next_revision;
  IF next_revision IS NULL THEN RAISE EXCEPTION 'Notification revision changed' USING ERRCODE='40001'; END IF;
  RETURN next_revision;
END $$;
REVOKE ALL ON FUNCTION public.notification_inbox_v4(uuid),public.write_notification_inbox_v4(uuid,bigint,jsonb,bigint,uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.notification_inbox_v4(uuid),public.write_notification_inbox_v4(uuid,bigint,jsonb,bigint,uuid) TO authenticated;
COMMIT;
