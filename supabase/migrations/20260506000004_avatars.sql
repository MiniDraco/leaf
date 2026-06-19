-- Avatar URLs on the accounts row, plus the storage bucket policy.
-- Run after the initial migration.

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;

-- Create the storage bucket for avatars (public-read so img tags Just Work).
-- Run this in Supabase SQL editor or via the dashboard if your CLI doesn't
-- support storage policies — the storage schema lives outside `public`.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 1048576, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- RLS: signed-in users can upload to their own folder (named after their UUID).
-- Public read is allowed by `bucket.public = true` above; we still need policies
-- for INSERT/UPDATE/DELETE.

DROP POLICY IF EXISTS "avatar_owner_insert" ON storage.objects;
CREATE POLICY "avatar_owner_insert" ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'avatars'
    AND (auth.uid())::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "avatar_owner_update" ON storage.objects;
CREATE POLICY "avatar_owner_update" ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'avatars'
    AND (auth.uid())::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "avatar_owner_delete" ON storage.objects;
CREATE POLICY "avatar_owner_delete" ON storage.objects FOR DELETE
  USING (
    bucket_id = 'avatars'
    AND (auth.uid())::text = (storage.foldername(name))[1]
  );
