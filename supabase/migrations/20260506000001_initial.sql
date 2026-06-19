-- Initial Leaf schema. Mirrors supabase/schema.sql.
-- Applied by `supabase db reset` (local) or `supabase db push` (hosted).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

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
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

CREATE TABLE IF NOT EXISTS public.posts (
  id                         TEXT PRIMARY KEY,
  account_id                 UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  recipient_id               UUID REFERENCES public.recipients(id) ON DELETE SET NULL,
  envelope_iv                BYTEA NOT NULL,
  envelope_ciphertext        BYTEA,
  envelope_ciphertext_url    TEXT,
  package                    TEXT NOT NULL DEFAULT 'sentinel',
  release_rule               TEXT NOT NULL DEFAULT 'on-trigger',
  block_count                INTEGER DEFAULT 0,
  media_count                INTEGER DEFAULT 0,
  title_snippet              TEXT,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
  recipient_id  UUID REFERENCES public.recipients(id),
  package       TEXT NOT NULL,
  status        TEXT NOT NULL
                  CHECK (status IN ('initiated','verified','delivered','opened','refused','expired')),
  evidence      JSONB,
  released_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.audit_log (
  id           BIGSERIAL PRIMARY KEY,
  account_id   UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  event_type   TEXT NOT NULL,
  detail       TEXT,
  ip           INET,
  user_agent   TEXT,
  recorded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

-- Triggers
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.accounts (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email))
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS accounts_touch ON public.accounts;
CREATE TRIGGER accounts_touch BEFORE UPDATE ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
DROP TRIGGER IF EXISTS posts_touch ON public.posts;
CREATE TRIGGER posts_touch BEFORE UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
DROP TRIGGER IF EXISTS subs_touch ON public.subscriptions;
CREATE TRIGGER subs_touch BEFORE UPDATE ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Row-level security
ALTER TABLE public.accounts        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipients      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verifiers       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.release_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.release_events  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions   ENABLE ROW LEVEL SECURITY;

CREATE POLICY accounts_self_read    ON public.accounts        FOR SELECT USING (auth.uid() = id);
CREATE POLICY accounts_self_update  ON public.accounts        FOR UPDATE USING (auth.uid() = id);
CREATE POLICY recipients_self_all   ON public.recipients      FOR ALL    USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);
CREATE POLICY posts_self_all        ON public.posts           FOR ALL    USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);
CREATE POLICY media_self_all        ON public.media           FOR ALL    USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);
CREATE POLICY verifiers_self_all    ON public.verifiers       FOR ALL    USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);
CREATE POLICY audit_self_read       ON public.audit_log       FOR SELECT USING (auth.uid() = account_id);
CREATE POLICY signals_self_read     ON public.release_signals FOR SELECT USING (auth.uid() = account_id);
CREATE POLICY events_self_read      ON public.release_events  FOR SELECT USING (auth.uid() = account_id);
CREATE POLICY subs_self_read        ON public.subscriptions   FOR SELECT USING (auth.uid() = account_id);

-- Indexes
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
