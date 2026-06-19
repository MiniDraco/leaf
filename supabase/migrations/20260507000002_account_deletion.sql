-- Account deletion grace period. When a user requests deletion (POST
-- /api/account/delete), we set scheduled_purge_at to NOW() + 24h instead
-- of doing it immediately. The daily `purge-accounts` cron runs through
-- expired rows. The user can cancel any time before purge by signing
-- in again — the dashboard checks this column on load.

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS scheduled_purge_at    TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS accounts_scheduled_purge_idx
  ON public.accounts (scheduled_purge_at)
  WHERE scheduled_purge_at IS NOT NULL;
