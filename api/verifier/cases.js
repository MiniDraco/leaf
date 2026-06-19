// POST /api/verifier/cases
// Body: { token }
//
// Returns the list of accounts this verifier needs to attend to: any
// account where they are an active verifier AND the account is in
// stasis, long-pause, or release-pending state.

import crypto from 'node:crypto';
import { db } from '../_lib/db.js';
import { env, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const { token } = body;
  if (!token) return errorResponse(res, 400, 'token required');

  const parts = token.split('.');
  if (parts.length !== 2) return errorResponse(res, 400, 'malformed token');
  const secret = env('LEAF_VERIFIER_SECRET') || env('LEAF_RELEASE_SECRET', { required: true });
  const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest('base64url');
  if (expected.length !== parts[1].length ||
      !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts[1]))) {
    return errorResponse(res, 401, 'invalid signature');
  }

  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); }
  catch { return errorResponse(res, 400, 'malformed payload'); }
  if (payload.iss !== 'leaf-verifier') return errorResponse(res, 401, 'wrong token type');
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return errorResponse(res, 401, 'token expired');
  // Strictly validate the verifierIds shape. A token could in principle
  // carry anything in this field — we want a small array of UUIDs, not
  // (say) a 10,000-element list that turns the .in() filter into a heavy
  // query.
  if (!Array.isArray(payload.verifierIds) || payload.verifierIds.length === 0) {
    return errorResponse(res, 401, 'token has no verifier ids');
  }
  if (payload.verifierIds.length > 100) {
    return errorResponse(res, 400, 'token verifierIds list too large');
  }

  const supabase = await db();

  // Pull only ACTIVE verifier rows. Without the status filter, a verifier
  // whose row has been revoked by the account holder would retain case
  // visibility for the lifetime of the magic-link token (24h).
  const { data: verifiers } = await supabase
    .from('verifiers')
    .select('id, role, account_id')
    .in('id', payload.verifierIds)
    .eq('status', 'active');

  const accountIds = [...new Set((verifiers || []).map(v => v.account_id))];

  // Pull accounts that need attention
  const { data: accounts } = await supabase
    .from('accounts')
    .select('id, full_name, state, stasis_started_at, long_pause_started_at, last_checkin_at')
    .in('id', accountIds)
    .in('state', ['stasis', 'long-pause', 'release-pending']);

  // Pull recent audit events for context
  const { data: events } = await supabase
    .from('audit_log')
    .select('account_id, event_type, detail, recorded_at')
    .in('account_id', (accounts || []).map(a => a.id))
    .order('recorded_at', { ascending: false })
    .limit(50);

  const cases = (accounts || []).map(a => {
    const verifier = (verifiers || []).find(v => v.account_id === a.id);
    const acctEvents = (events || []).filter(e => e.account_id === a.id).slice(0, 5);
    return {
      id: 'case_' + a.id,
      accountId: a.id,
      accountName: a.full_name || 'Account holder',
      accountInitials: (a.full_name || '?').split(' ').map(s => s[0]).join('').slice(0, 2).toUpperCase(),
      relation: verifier?.role || 'verifier',
      state: a.state,
      stateLabel: humanState(a),
      body: bodyFor(a),
      timeline: acctEvents.map(e => ({
        when: relativeTime(e.recorded_at),
        what: humanizeEvent(e.event_type) + (e.detail ? ' · ' + e.detail.slice(0, 80) : ''),
        kind: kindForEvent(e.event_type),
      })),
    };
  });

  return jsonResponse(res, 200, { accountCount: accountIds.length, cases });
}

function humanState(a) {
  if (a.state === 'stasis' && a.stasis_started_at) {
    const days = Math.floor((Date.now() - new Date(a.stasis_started_at).getTime()) / 86400000);
    return 'Stasis · ' + days + ' days in';
  }
  if (a.state === 'long-pause' && a.long_pause_started_at) {
    const days = Math.floor((Date.now() - new Date(a.long_pause_started_at).getTime()) / 86400000);
    return 'Long pause · ' + days + ' days in';
  }
  if (a.state === 'release-pending') return 'Release pending — quorum needed';
  return a.state;
}
function bodyFor(a) {
  if (a.state === 'stasis') return 'They have missed several check-ins. As one of their named verifiers, please confirm what you know.';
  if (a.state === 'long-pause') return 'Stasis exceeded 90 days. We are escalating to the council. Your input is critical.';
  if (a.state === 'release-pending') return 'Quorum (2 of 3 verifiers) is needed to authorize a release event. Please attest with care.';
  return '';
}
function kindForEvent(t) {
  if ((t || '').includes('purged') || (t || '').includes('release')) return 'rose';
  if ((t || '').includes('stasis') || (t || '').includes('long_pause') || (t || '').includes('final_notice')) return 'amber';
  return '';
}
function humanizeEvent(t) {
  return (t || 'Event').replace(/_/g, ' ').replace(/\./g, ' · ');
}
function relativeTime(iso) {
  if (!iso) return '';
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  const d = Math.floor(h / 24);
  return d + 'd ago';
}
