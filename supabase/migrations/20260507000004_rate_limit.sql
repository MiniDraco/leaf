-- Rate-limit counters. Keyed by (bucket, identity) where bucket is the
-- endpoint name (e.g. 'recipient.verify', 'account.delete') and identity
-- is whichever proof we have — IP for unauthenticated, user_id for
-- authenticated. Stored as cumulative counts within fixed windows; the
-- consume() function trims expired windows on every call so we don't
-- need a separate cleanup cron.

CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket       TEXT NOT NULL,
  identity     TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, identity, window_start)
);

CREATE INDEX IF NOT EXISTS rate_limits_window_idx
  ON public.rate_limits (window_start);

-- Atomically increment a counter and return whether the caller is over
-- the limit. Uses INSERT…ON CONFLICT for race-free upserts.
CREATE OR REPLACE FUNCTION public.rate_limit_consume(
  p_bucket TEXT,
  p_identity TEXT,
  p_window_seconds INT,
  p_max_per_window INT
) RETURNS TABLE (allowed BOOLEAN, current_count INT, retry_after_seconds INT) AS $$
DECLARE
  v_now          TIMESTAMPTZ := NOW();
  v_window_start TIMESTAMPTZ;
  v_count        INT;
BEGIN
  -- Bucket the timestamp into a fixed window so all callers in the same
  -- N-second slot share a row.
  v_window_start := to_timestamp(
    (extract(epoch FROM v_now)::BIGINT / p_window_seconds) * p_window_seconds
  );

  -- Lazily prune anything older than 2× the longest window we'll ever see.
  -- Probabilistic (~1% of calls) so we don't burn cycles every request.
  IF random() < 0.01 THEN
    DELETE FROM public.rate_limits
     WHERE window_start < v_now - INTERVAL '2 hours';
  END IF;

  INSERT INTO public.rate_limits (bucket, identity, window_start, count)
  VALUES (p_bucket, p_identity, v_window_start, 1)
  ON CONFLICT (bucket, identity, window_start)
  DO UPDATE SET count = public.rate_limits.count + 1
  RETURNING count INTO v_count;

  IF v_count > p_max_per_window THEN
    allowed := FALSE;
    current_count := v_count;
    retry_after_seconds := GREATEST(
      1,
      p_window_seconds - extract(epoch FROM (v_now - v_window_start))::INT
    );
  ELSE
    allowed := TRUE;
    current_count := v_count;
    retry_after_seconds := 0;
  END IF;

  RETURN NEXT;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
