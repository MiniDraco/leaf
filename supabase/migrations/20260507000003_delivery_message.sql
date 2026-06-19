-- User-customizable message that prefaces every release-delivery email.
-- The settings.html "Delivery message" editor writes here via
-- /api/account/delivery-message. The release-delivery cron interpolates
-- it into the email if non-null, falling back to the default template
-- copy otherwise.
--
-- Stored as JSONB so we can extend later (per-recipient overrides, etc.)
-- without another migration.

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS delivery_message JSONB;
