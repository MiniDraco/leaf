-- Round 7 — helpers for idempotency and bounded growth.
--
-- 1. processed_webhook_events: dedupe Stripe webhook redeliveries.
--    Stripe retries on any non-2xx (and sometimes on a slow 2xx). Without
--    a dedup key the handler would insert duplicate audit_log rows and
--    duplicate billing-lapse release_signals on every retry.
--
-- 2. webauthn_challenges cleanup: bound the table the same way rate_limits
--    is bounded — a probabilistic prune in a SECURITY DEFINER function.
--    Existing schema has no expiry mechanism, so the table grew forever
--    in practice.
--
-- 3. release_events.recipient_id ON DELETE SET NULL: aligning to the
--    pattern used by posts.recipient_id, so an explicit recipient delete
--    doesn't get blocked by an event row holding a reference.

CREATE TABLE IF NOT EXISTS public.processed_webhook_events (
  provider     TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  event_type   TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (provider, event_id)
);

CREATE INDEX IF NOT EXISTS processed_webhook_events_processed_idx
  ON public.processed_webhook_events(processed_at);

ALTER TABLE public.processed_webhook_events ENABLE ROW LEVEL SECURITY;
-- No policies — operator-only via service role.

-- Probabilistic prune of expired webauthn_challenges. Rows have a 5-minute
-- usable lifetime (enforced in handler code); anything older than an hour
-- is dead weight.
CREATE OR REPLACE FUNCTION public.cleanup_webauthn_challenges(retention_minutes INT DEFAULT 60)
RETURNS INTEGER AS $$
DECLARE
  removed INTEGER;
BEGIN
  DELETE FROM public.webauthn_challenges
   WHERE created_at < NOW() - (retention_minutes || ' minutes')::interval;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Same probabilistic prune of stale webhook-dedup rows after 30 days.
CREATE OR REPLACE FUNCTION public.cleanup_processed_webhook_events(retention_days INT DEFAULT 30)
RETURNS INTEGER AS $$
DECLARE
  removed INTEGER;
BEGIN
  DELETE FROM public.processed_webhook_events
   WHERE processed_at < NOW() - (retention_days || ' days')::interval;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- release_events.recipient_id had no ON DELETE clause. The default
-- NO ACTION blocks a recipient delete if any release_event references it.
-- The user-initiated purge cron worked around this by parallel-deleting,
-- but a manual recipient delete via /api/recipient could still hit the
-- block. SET NULL preserves the audit row (account_id + status + audit
-- timestamps still survive) without keeping the dangling pointer.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'release_events_recipient_id_fkey'
  ) THEN
    ALTER TABLE public.release_events
      DROP CONSTRAINT release_events_recipient_id_fkey;
  END IF;
  ALTER TABLE public.release_events
    ADD CONSTRAINT release_events_recipient_id_fkey
    FOREIGN KEY (recipient_id) REFERENCES public.recipients(id) ON DELETE SET NULL;
END $$;
