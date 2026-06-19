// Verify a Supabase JWT from the Authorization header.
// Returns { userId, email } or throws.

import { env } from './config.js';

export async function verifySession(req) {
  const auth = req.headers.authorization || req.headers.Authorization;
  if (!auth || !auth.startsWith('Bearer ')) throw new Error('Missing bearer token');
  const token = auth.slice(7);

  const url = env('SUPABASE_URL', { required: true });
  const r = await fetch(url.replace(/\/$/, '') + '/auth/v1/user', {
    headers: { apikey: env('SUPABASE_SERVICE_ROLE', { required: true }), Authorization: 'Bearer ' + token },
  });
  if (!r.ok) throw new Error('Invalid session');
  const u = await r.json();
  return { userId: u.id, email: u.email, raw: u };
}
