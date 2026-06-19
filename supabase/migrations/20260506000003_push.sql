-- Web push subscriptions per device per account.
-- Cron handlers in /api/cron/check-ins.js can fan out push notifications by
-- selecting all rows for a given account_id.

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id            BIGSERIAL PRIMARY KEY,
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  endpoint      TEXT NOT NULL,
  p256dh        TEXT NOT NULL,
  auth          TEXT NOT NULL,
  user_agent    TEXT,
  enrolled_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at  TIMESTAMPTZ,
  UNIQUE (endpoint)
);

CREATE INDEX IF NOT EXISTS push_account_idx ON public.push_subscriptions(account_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_self_read ON public.push_subscriptions;
CREATE POLICY push_self_read ON public.push_subscriptions FOR SELECT USING (auth.uid() = account_id);

DROP POLICY IF EXISTS push_self_delete ON public.push_subscriptions;
CREATE POLICY push_self_delete ON public.push_subscriptions FOR DELETE USING (auth.uid() = account_id);
-- Inserts/updates happen via service role from /api/push/subscribe.
