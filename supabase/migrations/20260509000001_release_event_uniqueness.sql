-- Round 6 (2026-05-09): cron tick concurrency safety.
--
-- If the release-delivery cron is invoked twice while the first run is still
-- in flight (overlapping execution, manual trigger during a slow tick), both
-- workers can pull the same pending account and both insert release_events
-- rows for the same (account, recipient). The recipient then receives two
-- copies of the release email — confusing at best, evidence of a bug at
-- worst.
--
-- A partial unique index on (account_id, recipient_id) limited to "active"
-- statuses prevents the duplicate insert at the DB level. Refused/expired
-- events are excluded so a recovery resend is still possible.

CREATE UNIQUE INDEX IF NOT EXISTS release_events_one_active_per_recipient
  ON public.release_events (account_id, recipient_id)
  WHERE status IN ('initiated', 'verified', 'delivered', 'opened');
