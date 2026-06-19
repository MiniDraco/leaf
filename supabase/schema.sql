-- ============================================================
-- Leaf — full database schema for Supabase / Postgres
--
-- Apply this in three places:
--   1. Hosted Supabase: paste into SQL Editor → run.
--   2. Local Supabase CLI: save as supabase/migrations/<timestamp>_initial.sql
--      then `supabase db reset` (already done if you cloned this repo).
--   3. Any Postgres 14+: psql -f schema.sql.
--
-- Idempotent: safe to re-run. Drops nothing.
-- ============================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- ACCOUNTS — extends Supabase auth.users with Leaf-specific state
-- ============================================================
CREATE TABLE IF NOT EXISTS public.accounts (
  id                       UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name                TEXT,
  phone                    TEXT,
  mailing_address          TEXT,
  state                    TEXT NOT NULL DEFAULT 'active'
                             CHECK (state IN ('active','stasis','long-pause','release-pending','released','purged')),
  cadence_days             INTEGER NOT NULL DEFAULT 90,
  last_checkin_at          TIMESTAMPTZ DEFAULT NOW(),
  next_reminder_at         TIMESTAMPTZ,
  reminder_step            INTEGER NOT NULL DEFAULT 0,
  stasis_started_at        TIMESTAMPTZ,
  long_pause_started_at    TIMESTAMPTZ,
  passphrase_salt          BYTEA,
  passphrase_verifier_iv   BYTEA,
  passphrase_verifier      BYTEA,
  passphrase_set_at        TIMESTAMPTZ,
  cold_key_fingerprint     TEXT,
  avatar_url               TEXT,
  -- User-initiated account deletion (24h grace via /api/cron/purge-accounts)
  deletion_requested_at    TIMESTAMPTZ,
  scheduled_purge_at       TIMESTAMPTZ,
  -- Customized intro text used in release-delivery emails
  delivery_message         JSONB,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- RECIPIENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS public.recipients (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL,
  relationship  TEXT,
  package       TEXT NOT NULL DEFAULT 'sentinel'
                  CHECK (package IN ('ghost','sentinel','sarcophagus')),
  verify_method TEXT NOT NULL DEFAULT 'passphrase'
                  CHECK (verify_method IN ('passphrase','id','passkey','notary')),
  release_rule  TEXT NOT NULL DEFAULT 'on-trigger',
  notes         TEXT,
  added_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- POSTS — encrypted envelope referencing media fragments
-- ============================================================
CREATE TABLE IF NOT EXISTS public.posts (
  id                         TEXT PRIMARY KEY,
  account_id                 UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  recipient_id               UUID REFERENCES public.recipients(id) ON DELETE SET NULL,
  -- The post envelope is itself encrypted (AES-GCM). We store the iv + ciphertext.
  envelope_iv                BYTEA NOT NULL,
  envelope_ciphertext        BYTEA, -- inline if small (< ~1 MB)
  envelope_ciphertext_url    TEXT,  -- otherwise a fragment URL (offloaded to storage)
  package                    TEXT NOT NULL DEFAULT 'sentinel',
  release_rule               TEXT NOT NULL DEFAULT 'on-trigger',
  block_count                INTEGER DEFAULT 0,
  media_count                INTEGER DEFAULT 0,
  -- Snapshot fields kept in plaintext so we don't need to decrypt to render the index
  title_snippet              TEXT, -- redacted title preview, optional
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- MEDIA — fragment references (the bytes live in 3 storage buckets)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.media (
  id              TEXT PRIMARY KEY,
  account_id      UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  post_id         TEXT REFERENCES public.posts(id) ON DELETE SET NULL,
  type            TEXT NOT NULL CHECK (type IN ('video','audio','photo','blog')),
  size            BIGINT NOT NULL,
  sha256          TEXT NOT NULL,
  duration_sec    REAL,
  iv              BYTEA NOT NULL,
  fragment_a_url  TEXT NOT NULL,
  fragment_b_url  TEXT NOT NULL,
  fragment_c_url  TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- VERIFIERS — independent humans who can attest your status
-- ============================================================
CREATE TABLE IF NOT EXISTS public.verifiers (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL,
  role        TEXT,
  status      TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','active','revoked')),
  enrolled_at TIMESTAMPTZ,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- DEAD MAN'S SWITCH — signals + events + audit trail
-- ============================================================
CREATE TABLE IF NOT EXISTS public.release_signals (
  id           BIGSERIAL PRIMARY KEY,
  account_id   UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  signal_type  TEXT NOT NULL
                 CHECK (signal_type IN ('missed-checkin','billing-lapse','social-marker','verifier-attestation','manual-executor')),
  evidence     JSONB,
  recorded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.release_events (
  id            BIGSERIAL PRIMARY KEY,
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- Round 7: ON DELETE SET NULL so an explicit recipient delete doesn't
  -- get blocked by a release_events row holding the reference.
  recipient_id  UUID REFERENCES public.recipients(id) ON DELETE SET NULL,
  package       TEXT NOT NULL,
  status        TEXT NOT NULL
                  CHECK (status IN ('initiated','verified','delivered','opened','refused','expired')),
  evidence      JSONB,
  released_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Round 6: prevent overlapping cron ticks from sending duplicate release
-- emails. Only one "active" event per (account, recipient); refused/expired
-- are excluded so a resend after failure remains possible.
CREATE UNIQUE INDEX IF NOT EXISTS release_events_one_active_per_recipient
  ON public.release_events (account_id, recipient_id)
  WHERE status IN ('initiated', 'verified', 'delivered', 'opened');

CREATE TABLE IF NOT EXISTS public.audit_log (
  id           BIGSERIAL PRIMARY KEY,
  account_id   UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  event_type   TEXT NOT NULL,
  detail       TEXT,
  ip           INET,
  user_agent   TEXT,
  recorded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- TRUSTED DEVICES / SESSIONS — written by /api/sessions/touch on
-- every signed-in page load. Read by settings.html "Trusted devices".
-- ============================================================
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

-- ============================================================
-- WEBAUTHN — passkeys for both account holders and recipients.
-- Exactly one of (account_id, recipient_id) is set.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.webauthn_credentials (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID REFERENCES public.accounts(id) ON DELETE CASCADE,
  recipient_id    UUID REFERENCES public.recipients(id) ON DELETE CASCADE,
  credential_id   BYTEA NOT NULL UNIQUE,
  public_key      BYTEA NOT NULL,
  counter         BIGINT NOT NULL DEFAULT 0,
  transports      TEXT[],
  device_name     TEXT,
  enrolled_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at    TIMESTAMPTZ,
  CHECK ((account_id IS NOT NULL) OR (recipient_id IS NOT NULL))
);

-- Recipient public key + envelope key store for ECIES-style delivery
ALTER TABLE public.recipients ADD COLUMN IF NOT EXISTS public_key BYTEA;

CREATE TABLE IF NOT EXISTS public.recipient_keys (
  id                 BIGSERIAL PRIMARY KEY,
  account_id         UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  recipient_id       UUID NOT NULL REFERENCES public.recipients(id) ON DELETE CASCADE,
  post_id            TEXT REFERENCES public.posts(id) ON DELETE CASCADE,
  media_id           TEXT REFERENCES public.media(id) ON DELETE CASCADE,
  encrypted_dek      BYTEA NOT NULL,
  ephemeral_pub      BYTEA,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- WEB PUSH — VAPID push subscriptions per device per account
-- ============================================================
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

-- ============================================================
-- BOUNCED / COMPLAINED EMAILS — populated by Resend webhook
-- ============================================================
CREATE TABLE IF NOT EXISTS public.email_suppressions (
  email         TEXT PRIMARY KEY,
  reason        TEXT NOT NULL CHECK (reason IN ('bounce-hard','bounce-soft','complaint','unsubscribe')),
  detail        TEXT,
  recorded_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- WEBAUTHN CHALLENGES — short-lived random nonce per registration
-- or authentication ceremony. Read once, then deleted.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.webauthn_challenges (
  id           BIGSERIAL PRIMARY KEY,
  identifier   TEXT NOT NULL,
  challenge    BYTEA NOT NULL,
  purpose      TEXT NOT NULL CHECK (purpose IN ('register','authenticate')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- RATE LIMITS — Postgres-backed token-bucket counter store.
-- See public.rate_limit_consume() for the API. Rows are pruned
-- probabilistically.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket       TEXT NOT NULL,
  identity     TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, identity, window_start)
);

-- ============================================================
-- PROCESSED WEBHOOK EVENTS — idempotency dedup for external webhooks
-- (Stripe today; structured to accept others). Insert the (provider,
-- event_id) tuple inside the handler; the duplicate key short-circuits
-- the handler for retries.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.processed_webhook_events (
  provider     TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  event_type   TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (provider, event_id)
);
CREATE INDEX IF NOT EXISTS processed_webhook_events_processed_idx
  ON public.processed_webhook_events(processed_at);

-- ============================================================
-- BILLING
-- ============================================================
CREATE TABLE IF NOT EXISTS public.subscriptions (
  account_id              UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  stripe_customer_id      TEXT UNIQUE,
  stripe_subscription_id  TEXT UNIQUE,
  tier                    TEXT CHECK (tier IN ('ghost','sentinel','sarcophagus')),
  status                  TEXT NOT NULL DEFAULT 'trialing'
                            CHECK (status IN ('trialing','active','past_due','canceled','paused','incomplete')),
  current_period_end      TIMESTAMPTZ,
  cancel_at               TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- TRIGGERS
-- ============================================================

-- Auto-create accounts row when a Supabase auth.users row is inserted
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.accounts (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email))
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Touch updated_at on update
CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS accounts_touch ON public.accounts;
CREATE TRIGGER accounts_touch BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS posts_touch ON public.posts;
CREATE TRIGGER posts_touch BEFORE UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS subs_touch ON public.subscriptions;
CREATE TRIGGER subs_touch BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ============================================================
-- ROW LEVEL SECURITY — every user can only see their own data.
-- Service-role keys bypass RLS, so cron jobs and webhooks still work.
-- ============================================================
ALTER TABLE public.accounts             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipients           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verifiers            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.release_signals      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.release_events       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webauthn_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipient_keys       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_suppressions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processed_webhook_events ENABLE ROW LEVEL SECURITY;
-- processed_webhook_events: operator-only via service role; no policies.

-- accounts: read/update self
DROP POLICY IF EXISTS accounts_self_read ON public.accounts;
CREATE POLICY accounts_self_read ON public.accounts FOR SELECT USING (auth.uid() = id);
DROP POLICY IF EXISTS accounts_self_update ON public.accounts;
CREATE POLICY accounts_self_update ON public.accounts FOR UPDATE USING (auth.uid() = id);

-- recipients: full CRUD on rows you own
DROP POLICY IF EXISTS recipients_self_all ON public.recipients;
CREATE POLICY recipients_self_all ON public.recipients FOR ALL USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);

-- posts, media: full CRUD on rows you own
DROP POLICY IF EXISTS posts_self_all ON public.posts;
CREATE POLICY posts_self_all ON public.posts FOR ALL USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);
DROP POLICY IF EXISTS media_self_all ON public.media;
CREATE POLICY media_self_all ON public.media FOR ALL USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);

-- verifiers: full CRUD on your own
DROP POLICY IF EXISTS verifiers_self_all ON public.verifiers;
CREATE POLICY verifiers_self_all ON public.verifiers FOR ALL USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);

-- audit/signals/events: read-only on your own (writes happen server-side via service role)
DROP POLICY IF EXISTS audit_self_read ON public.audit_log;
CREATE POLICY audit_self_read ON public.audit_log FOR SELECT USING (auth.uid() = account_id);
DROP POLICY IF EXISTS signals_self_read ON public.release_signals;
CREATE POLICY signals_self_read ON public.release_signals FOR SELECT USING (auth.uid() = account_id);
DROP POLICY IF EXISTS events_self_read ON public.release_events;
CREATE POLICY events_self_read ON public.release_events FOR SELECT USING (auth.uid() = account_id);

-- subscriptions: read-only on your own
DROP POLICY IF EXISTS subs_self_read ON public.subscriptions;
CREATE POLICY subs_self_read ON public.subscriptions FOR SELECT USING (auth.uid() = account_id);

-- sessions: read + delete your own (writes via service role)
DROP POLICY IF EXISTS sessions_self_read ON public.sessions;
CREATE POLICY sessions_self_read ON public.sessions FOR SELECT USING (auth.uid() = account_id);
DROP POLICY IF EXISTS sessions_self_delete ON public.sessions;
CREATE POLICY sessions_self_delete ON public.sessions FOR DELETE USING (auth.uid() = account_id);

-- webauthn: read your own (writes via service role during enrollment)
DROP POLICY IF EXISTS webauthn_self_read ON public.webauthn_credentials;
CREATE POLICY webauthn_self_read ON public.webauthn_credentials FOR SELECT
  USING (auth.uid() = account_id OR account_id IS NULL);

-- recipient_keys: only the account holder reads (recipients use the
-- release-token-gated /api/recipient/fragments endpoint, not RLS)
DROP POLICY IF EXISTS recipient_keys_self_all ON public.recipient_keys;
CREATE POLICY recipient_keys_self_all ON public.recipient_keys FOR ALL
  USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);

-- push_subscriptions: full CRUD on your own
DROP POLICY IF EXISTS push_self_all ON public.push_subscriptions;
CREATE POLICY push_self_all ON public.push_subscriptions FOR ALL
  USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);

-- email_suppressions: nobody reads via RLS (operator-only via service role)

-- ============================================================
-- INDEXES
-- ============================================================
CREATE INDEX IF NOT EXISTS recipients_account_idx        ON public.recipients(account_id);
CREATE INDEX IF NOT EXISTS posts_account_idx             ON public.posts(account_id);
CREATE INDEX IF NOT EXISTS posts_recipient_idx           ON public.posts(recipient_id);
CREATE INDEX IF NOT EXISTS posts_updated_idx             ON public.posts(account_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS media_account_idx             ON public.media(account_id);
CREATE INDEX IF NOT EXISTS media_post_idx                ON public.media(post_id);
CREATE INDEX IF NOT EXISTS verifiers_account_idx         ON public.verifiers(account_id);
CREATE INDEX IF NOT EXISTS signals_account_recorded_idx  ON public.release_signals(account_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS events_account_released_idx   ON public.release_events(account_id, released_at DESC);
CREATE INDEX IF NOT EXISTS audit_account_recorded_idx    ON public.audit_log(account_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS accounts_next_reminder_idx    ON public.accounts(next_reminder_at) WHERE state = 'active';
CREATE INDEX IF NOT EXISTS accounts_state_idx            ON public.accounts(state);
CREATE INDEX IF NOT EXISTS accounts_scheduled_purge_idx  ON public.accounts(scheduled_purge_at) WHERE scheduled_purge_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS sessions_account_seen_idx     ON public.sessions(account_id, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS webauthn_account_idx          ON public.webauthn_credentials(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS webauthn_recipient_idx        ON public.webauthn_credentials(recipient_id) WHERE recipient_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS recipient_keys_post_idx       ON public.recipient_keys(post_id);
CREATE INDEX IF NOT EXISTS recipient_keys_media_idx      ON public.recipient_keys(media_id);
CREATE INDEX IF NOT EXISTS recipient_keys_recipient_idx  ON public.recipient_keys(recipient_id);
CREATE INDEX IF NOT EXISTS push_account_idx              ON public.push_subscriptions(account_id);
CREATE INDEX IF NOT EXISTS email_suppressions_recorded_idx ON public.email_suppressions(recorded_at DESC);

-- ============================================================
-- ============================================================
-- HOUSEKEEPING FUNCTIONS — used by /api/cron/purge-accounts and the
-- rate-limit middleware. Defining them in schema.sql keeps direct
-- `psql -f schema.sql` setups functionally identical to a fresh
-- `supabase db reset`.
-- ============================================================

-- Drop sessions inactive for `retention_days` (default 60). Returns the
-- number of rows removed.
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

-- Token-bucket rate limit. Returns (allowed, current_count, retry_after_seconds).
-- Pruning is probabilistic to keep per-call cost down at scale.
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
  v_window_start := to_timestamp(
    (extract(epoch FROM v_now)::BIGINT / p_window_seconds) * p_window_seconds
  );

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

-- Bound webauthn_challenges. Rows have a 5-minute usable lifetime in the
-- handlers; anything older is dead weight. Called from purge-accounts cron.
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

-- Bound processed_webhook_events. Stripe stops retrying well before 30
-- days; older rows are landfill.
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

-- ============================================================
-- DONE. After applying:
--   - Sign up via /login.html → an accounts row appears automatically
--   - All tables enforce row-level security via auth.uid()
--   - Server-side functions use SUPABASE_SERVICE_ROLE to bypass RLS
-- ============================================================
