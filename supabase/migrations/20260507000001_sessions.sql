-- Trusted devices / active sessions per account.
-- The frontend writes a row on sign-in (settings.html "Trusted devices" reads
-- from this), and the cleanup cron prunes anything inactive for 60+ days.
--
-- We do not store the Supabase JWT itself — only enough to render the list
-- and let the user revoke a specific device (which forces re-auth on the
-- next API call by the deletion of the row).

CREATE TABLE IF NOT EXISTS public.sessions (
  id            TEXT PRIMARY KEY,
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  device_name   TEXT,
  os            TEXT,
  browser       TEXT,
  user_agent    TEXT,
  ip            INET,
  location      TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sessions_account_seen_idx
  ON public.sessions (account_id, last_seen_at DESC);

ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;

-- Account holders can list and delete their own sessions; inserts/updates
-- happen through service-role calls (frontend posts to /api/sessions/touch).
DROP POLICY IF EXISTS sessions_self_read ON public.sessions;
CREATE POLICY sessions_self_read ON public.sessions FOR SELECT
  USING (auth.uid() = account_id);

DROP POLICY IF EXISTS sessions_self_delete ON public.sessions;
CREATE POLICY sessions_self_delete ON public.sessions FOR DELETE
  USING (auth.uid() = account_id);

-- Optional housekeeping function — call from the daily purge cron.
-- Drops sessions inactive for more than 60 days.
CREATE OR REPLACE FUNCTION public.cleanup_stale_sessions(retention_days INT DEFAULT 60)
RETURNS INTEGER AS $$
DECLARE
  removed INTEGER;
BEGIN
  DELETE FROM public.sessions
  WHERE last_seen_at < NOW() - (retention_days || ' days')::interval;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
