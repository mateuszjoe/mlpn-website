-- One vote per signed-in member and poll. Public aggregate reads are unchanged.
DROP POLICY IF EXISTS poll_votes_public_insert ON public.poll_votes;
REVOKE INSERT, UPDATE, DELETE ON public.poll_votes FROM PUBLIC, anon;
REVOKE UPDATE ON public.poll_votes FROM authenticated;
GRANT SELECT, INSERT, UPDATE(option_id) ON public.poll_votes TO authenticated;
ALTER TABLE public.poll_votes ENABLE ROW LEVEL SECURITY;
CREATE POLICY mlpn_read_my_vote ON public.poll_votes FOR SELECT TO authenticated
    USING (voter_id = (select auth.uid())::text);
CREATE POLICY mlpn_insert_my_vote ON public.poll_votes FOR INSERT TO authenticated
    WITH CHECK (voter_id = (select auth.uid())::text AND EXISTS (
        SELECT 1 FROM public.polls p JOIN public.poll_options o ON o.poll_id = p.id
        WHERE p.id = poll_votes.poll_id AND o.id = poll_votes.option_id
          AND p.is_published AND p.status = 'active' AND p.end_date > now()
    ));
CREATE POLICY mlpn_change_my_vote ON public.poll_votes FOR UPDATE TO authenticated
    USING (voter_id = (select auth.uid())::text)
    WITH CHECK (voter_id = (select auth.uid())::text AND EXISTS (
        SELECT 1 FROM public.polls p JOIN public.poll_options o ON o.poll_id = p.id
        WHERE p.id = poll_votes.poll_id AND o.id = poll_votes.option_id
          AND p.is_published AND p.status = 'active' AND p.end_date > now()
    ));

-- Keep the existing aggregate trigger, with schema-qualified names and serialized recounts.
CREATE OR REPLACE FUNCTION public.update_poll_aggregates()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.poll_id ELSE NEW.poll_id END;
  total integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(target::text, 0));
  SELECT count(*) INTO total FROM public.poll_votes WHERE poll_id = target;
  UPDATE public.poll_options o SET vote_count = counts.n,
    vote_percentage = coalesce(round(counts.n::numeric / nullif(total, 0) * 100, 2), 0)
  FROM (
    SELECT opt.id, count(v.option_id)::integer AS n FROM public.poll_options opt
    LEFT JOIN public.poll_votes v ON v.poll_id = target AND v.option_id = opt.id
    WHERE opt.poll_id = target GROUP BY opt.id
  ) counts WHERE o.id = counts.id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.update_poll_aggregates() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.mlpn_my_votes()
RETURNS TABLE(poll_id uuid, option_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT v.poll_id, v.option_id FROM public.poll_votes v JOIN public.polls p ON p.id = v.poll_id
  WHERE v.voter_id = (select auth.uid())::text AND p.is_published;
$$;

CREATE OR REPLACE FUNCTION public.mlpn_vote(p_poll_id uuid, p_option_id uuid)
RETURNS TABLE(id uuid, vote_count integer)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.poll_votes (poll_id, option_id, voter_id)
  VALUES (p_poll_id, p_option_id, (select auth.uid())::text)
  ON CONFLICT (poll_id, voter_id) DO UPDATE SET option_id = excluded.option_id;
  RETURN QUERY SELECT o.id, o.vote_count::integer FROM public.poll_options o WHERE o.poll_id = p_poll_id;
END;
$$;
REVOKE ALL ON FUNCTION public.mlpn_my_votes(), public.mlpn_vote(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mlpn_my_votes(), public.mlpn_vote(uuid, uuid) TO authenticated;
