// GET /api/account/export
//
// GDPR Article 20 — right to data portability.
// Returns the signed-in user's complete archive as a single JSON document:
//   - account row
//   - all recipients
//   - all posts (encrypted envelopes)
//   - all media manifests (with fragment URLs)
//   - audit log
//   - subscription state
//
// Note: post envelopes and media remain ENCRYPTED in the export — the user
// keeps their passphrase, so only they can decrypt. This is the privacy-
// preserving promise: we hand back what we have, which is ciphertext.

import { db } from '../_lib/db.js';
import { verifySession } from '../_lib/auth.js';
import { errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return errorResponse(res, 405, 'GET only');

  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  const supabase = await db();
  const uid = session.userId;

  try {
    const [account, recipients, posts, media, verifiers, signals, events, audit, subscription] = await Promise.all([
      supabase.from('accounts').select('*').eq('id', uid).maybeSingle(),
      supabase.from('recipients').select('*').eq('account_id', uid),
      supabase.from('posts').select('*').eq('account_id', uid),
      supabase.from('media').select('*').eq('account_id', uid),
      supabase.from('verifiers').select('*').eq('account_id', uid),
      supabase.from('release_signals').select('*').eq('account_id', uid),
      supabase.from('release_events').select('*').eq('account_id', uid),
      supabase.from('audit_log').select('*').eq('account_id', uid),
      supabase.from('subscriptions').select('*').eq('account_id', uid).maybeSingle(),
    ]);

    const archive = {
      _meta: {
        format: 'leaf-archive',
        version: 1,
        generatedAt: new Date().toISOString(),
        accountId: uid,
        notice: 'Post envelopes and media manifests contain ciphertext. Use your master passphrase to decrypt — we cannot.',
      },
      account: account.data,
      recipients: recipients.data || [],
      posts: posts.data || [],
      media: media.data || [],
      verifiers: verifiers.data || [],
      release_signals: signals.data || [],
      release_events: events.data || [],
      audit_log: audit.data || [],
      subscription: subscription.data,
    };

    res.setHeader('content-disposition', `attachment; filename="leaf-archive-${uid}-${Date.now()}.json"`);
    return jsonResponse(res, 200, archive);
  } catch (e) {
    return errorResponse(res, 500, 'Export failed: ' + e.message);
  }
}
