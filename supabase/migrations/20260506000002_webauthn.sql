-- WebAuthn credentials and challenge cache.
-- Both account-holders and recipients can enroll passkeys.

CREATE TABLE IF NOT EXISTS public.webauthn_credentials (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID REFERENCES public.accounts(id) ON DELETE CASCADE,
  recipient_id    UUID REFERENCES public.recipients(id) ON DELETE CASCADE,
  -- exactly one of account_id or recipient_id must be set
  credential_id   BYTEA NOT NULL UNIQUE,
  public_key      BYTEA NOT NULL,
  counter         BIGINT NOT NULL DEFAULT 0,
  transports      TEXT[],
  device_name     TEXT,
  enrolled_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at    TIMESTAMPTZ,
  CHECK ((account_id IS NOT NULL) OR (recipient_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS webauthn_account_idx   ON public.webauthn_credentials(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS webauthn_recipient_idx ON public.webauthn_credentials(recipient_id) WHERE recipient_id IS NOT NULL;

ALTER TABLE public.webauthn_credentials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS webauthn_owner_read ON public.webauthn_credentials;
CREATE POLICY webauthn_owner_read ON public.webauthn_credentials FOR SELECT
  USING (auth.uid() = account_id);
DROP POLICY IF EXISTS webauthn_owner_delete ON public.webauthn_credentials;
CREATE POLICY webauthn_owner_delete ON public.webauthn_credentials FOR DELETE
  USING (auth.uid() = account_id);
-- Inserts/updates happen via service role from the API after challenge verification.

-- Short-lived challenge cache: stores in-flight WebAuthn challenges.
-- Garbage-collected by api/cron/check-ins.js (anything older than 10 minutes).
CREATE TABLE IF NOT EXISTS public.webauthn_challenges (
  id           BIGSERIAL PRIMARY KEY,
  identifier   TEXT NOT NULL,           -- account_id::uuid OR recipient_id::uuid OR email
  challenge    BYTEA NOT NULL,
  purpose      TEXT NOT NULL CHECK (purpose IN ('register','authenticate')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS webauthn_chal_idx ON public.webauthn_challenges(identifier, purpose, created_at DESC);

-- ============================================================
-- ENVELOPE ENCRYPTION KEYS (Phase 6 — recipient delivery)
-- ============================================================
-- Each recipient holds an X25519-derived public key. When a vault is created
-- for them, the symmetric content key is encrypted under their public key
-- and stored in `recipient_keys`. On release, the recipient uses their passkey-
-- protected private key to decrypt the content key, then the content.

ALTER TABLE public.recipients ADD COLUMN IF NOT EXISTS public_key BYTEA;

CREATE TABLE IF NOT EXISTS public.recipient_keys (
  id                 BIGSERIAL PRIMARY KEY,
  account_id         UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  recipient_id       UUID NOT NULL REFERENCES public.recipients(id) ON DELETE CASCADE,
  post_id            TEXT REFERENCES public.posts(id) ON DELETE CASCADE,
  media_id           TEXT REFERENCES public.media(id) ON DELETE CASCADE,
  encrypted_dek      BYTEA NOT NULL,    -- DEK encrypted under recipient's pubkey
  ephemeral_pub      BYTEA,             -- if using ECDH(X25519), the sender's ephemeral pubkey
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((post_id IS NOT NULL) OR (media_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS recipient_keys_post_idx     ON public.recipient_keys(post_id);
CREATE INDEX IF NOT EXISTS recipient_keys_media_idx    ON public.recipient_keys(media_id);
CREATE INDEX IF NOT EXISTS recipient_keys_recipient_idx ON public.recipient_keys(recipient_id);

ALTER TABLE public.recipient_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS recipient_keys_owner_all ON public.recipient_keys;
CREATE POLICY recipient_keys_owner_all ON public.recipient_keys FOR ALL
  USING (auth.uid() = account_id) WITH CHECK (auth.uid() = account_id);
-- Recipients themselves read their assigned keys via the release token, not via auth.uid().
