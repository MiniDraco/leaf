// Server-side Supabase client (service-role key, bypasses RLS).
// Use this in serverless functions for admin / cron / webhook work.

import { env } from './config.js';

let _client = null;

export async function db() {
  if (_client) return _client;
  const url = env('SUPABASE_URL', { required: true });
  const key = env('SUPABASE_SERVICE_ROLE', { required: true });
  // Dynamic import keeps cold-starts lean for endpoints that don't need DB.
  const { createClient } = await import('@supabase/supabase-js');
  _client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return _client;
}

// Convenience: select with logging
export async function select(table, columns = '*', filters = {}) {
  const c = await db();
  let q = c.from(table).select(columns);
  for (const [k, v] of Object.entries(filters)) q = q.eq(k, v);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

export async function update(table, id, patch) {
  const c = await db();
  const { data, error } = await c.from(table).update(patch).eq('id', id).select().single();
  if (error) throw error;
  return data;
}

export async function insert(table, row) {
  const c = await db();
  const { data, error } = await c.from(table).insert(row).select().single();
  if (error) throw error;
  return data;
}
