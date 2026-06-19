-- Bounce / complaint / unsubscribe suppression list. Populated by the
-- Resend webhook (/api/email/webhook) and read by /api/_lib/email.js
-- before every send. Hard bounces and complaints are permanent
-- suppressions; soft bounces let the address back in after 30 days
-- (handled in lib/email.js).

CREATE TABLE IF NOT EXISTS public.email_suppressions (
  email         TEXT PRIMARY KEY,
  reason        TEXT NOT NULL CHECK (reason IN ('bounce-hard','bounce-soft','complaint','unsubscribe')),
  detail        TEXT,
  recorded_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS email_suppressions_recorded_idx
  ON public.email_suppressions(recorded_at DESC);

-- Operator-only access. Server functions use service role.
ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;
