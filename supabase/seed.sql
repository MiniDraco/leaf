-- Optional seed data for local development.
-- Runs automatically after `supabase db reset`. Skip on production.

-- Insert a demo user via the admin API (works locally only)
-- For real signup, use /login.html which calls supabase.auth.signUp().

-- Demo recipient pre-populated for the first-created user.
-- Wrap in a DO block so it's safe to re-run.
DO $$
DECLARE
  demo_user_id UUID;
BEGIN
  -- Find the first auth user (or skip if none yet)
  SELECT id INTO demo_user_id FROM auth.users ORDER BY created_at LIMIT 1;

  IF demo_user_id IS NOT NULL THEN
    INSERT INTO public.recipients (account_id, name, email, relationship, package, verify_method, notes)
    VALUES
      (demo_user_id, 'Maya Wells',   'maya.w@example.com', 'daughter',         'sentinel',    'passphrase', 'Demo seed — passphrase set on her 11th birthday'),
      (demo_user_id, 'Eleanor Pike', 'e.pike@example.com', 'primary executor', 'sarcophagus', 'passkey',    'Demo seed — notarized letter on file'),
      (demo_user_id, 'Henry Wells',  'dad@example.com',    'father',           'sentinel',    'passphrase', 'Demo seed — pending biometric')
    ON CONFLICT DO NOTHING;
  END IF;
END $$;
