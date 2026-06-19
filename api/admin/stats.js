// GET /api/admin/stats
//
// Operator-only aggregate metrics. Authenticated via OPERATOR_USER_IDS env var
// (a comma-separated list of Supabase user IDs that may access this endpoint).
//
// Returns: { users, mrr, vaults, frags, signups14, conv, timeToVault, states, tiers, recent }

import { db } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { env, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return errorResponse(res, 405, 'GET only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const operators = (env('OPERATOR_USER_IDS') || '').split(',').map(s => s.trim()).filter(Boolean);
  if (operators.length === 0) {
    return errorResponse(res, 503, 'No operators configured. Set OPERATOR_USER_IDS env var to a comma-separated list of Supabase user IDs.');
  }
  if (!operators.includes(session.userId)) {
    return errorResponse(res, 403, 'Operator-only endpoint.');
  }

  const supabase = await db();

  try {
    const fourteenDaysAgo = new Date(Date.now() - 14 * 86400 * 1000).toISOString();
    const monthAgo = new Date(Date.now() - 30 * 86400 * 1000).toISOString();

    const [
      { count: usersTotal },
      { count: usersThisWeek },
      { data: stateRows },
      { count: vaultsCount },
      { data: subRows },
      { data: signupRows },
      { data: recentAccts },
    ] = await Promise.all([
      supabase.from('accounts').select('id', { count: 'exact', head: true }),
      supabase.from('accounts').select('id', { count: 'exact', head: true }).gte('created_at', new Date(Date.now() - 7 * 86400 * 1000).toISOString()),
      supabase.from('accounts').select('state'),
      supabase.from('posts').select('id', { count: 'exact', head: true }),
      supabase.from('subscriptions').select('tier, status'),
      supabase.from('accounts').select('created_at').gte('created_at', fourteenDaysAgo),
      supabase.from('accounts').select('id, full_name, state, created_at, subscriptions:subscriptions(tier)').order('created_at', { ascending: false }).limit(8),
    ]);

    // States
    const states = { active: 0, stasis: 0, 'long-pause': 0, 'release-pending': 0, released: 0, purged: 0 };
    (stateRows || []).forEach(r => { if (states[r.state] != null) states[r.state]++; });

    // Tier mix
    const tiers = { ghost: 0, sentinel: 0, sarcophagus: 0 };
    let mrr = 0;
    const prices = { ghost: 9, sentinel: 24, sarcophagus: 79 }; // override via config
    (subRows || []).forEach(r => {
      if (r.tier && tiers[r.tier] != null) tiers[r.tier]++;
      if (r.status === 'active' && r.tier) mrr += prices[r.tier] || 0;
    });

    // Signups per day for last 14 days
    const dayBuckets = Array(14).fill(0);
    const startDay = new Date(fourteenDaysAgo).setHours(0, 0, 0, 0);
    (signupRows || []).forEach(r => {
      const d = Math.floor((new Date(r.created_at).getTime() - startDay) / 86400000);
      if (d >= 0 && d < 14) dayBuckets[d]++;
    });

    return jsonResponse(res, 200, {
      users: usersTotal,
      usersDelta: '+' + (usersThisWeek || 0) + ' this week',
      mrr,
      vaults: vaultsCount,
      states,
      tiers,
      signups14: dayBuckets,
      recent: (recentAccts || []).map(a => ({
        name: a.full_name || 'Anonymous',
        emailRedacted: '****' + (a.id || '').slice(-3),
        state: a.state,
        tier: a.subscriptions?.[0]?.tier || 'ghost',
        signedUp: a.created_at,
      })),
      generatedAt: new Date().toISOString(),
    });
  } catch (e) {
    return errorResponse(res, 500, 'Stats query failed: ' + e.message);
  }
}
