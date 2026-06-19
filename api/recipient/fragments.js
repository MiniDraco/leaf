// POST /api/recipient/fragments
// Body: { decryptToken }
//
// Returns the recipient's wrapped private key + every wrapped DEK for the
// vaults they're being delivered. The recipient unwraps locally — server
// never sees the plaintext or the symmetric keys.
//
// Fragment URLs returned here are freshly-presigned GETs (5 minute TTL)
// minted from the storage account_id + media id. The static
// `fragment_*_url` columns on the media table are bookkeeping only — they
// record where the bytes live, but you cannot GET them without a fresh
// signature.

import crypto from 'node:crypto';
import { db } from '../_lib/db.js';
import { presign } from '../_lib/storage.js';
import { env, loadConfig, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');

  const body = await readJsonBody(req).catch(() => ({}));
  const { decryptToken } = body;
  if (!decryptToken) return errorResponse(res, 400, 'decryptToken required');

  // Validate the short-lived decrypt token issued by /api/recipient/verify
  const parts = decryptToken.split('.');
  if (parts.length !== 2) return errorResponse(res, 400, 'malformed token');
  const secret = env('LEAF_RELEASE_SECRET', { required: true });
  const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest('base64url');
  if (expected.length !== parts[1].length ||
      !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts[1]))) {
    return errorResponse(res, 401, 'invalid signature');
  }
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); }
  catch { return errorResponse(res, 400, 'malformed payload'); }
  if (payload.iss !== 'leaf-recipient') return errorResponse(res, 401, 'wrong token type');
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return errorResponse(res, 401, 'token expired');

  const supabase = await db();

  // Fetch recipient + their wrapped private key
  const { data: recipient } = await supabase
    .from('recipients')
    .select('id, name, account_id')
    .eq('id', payload.recipientId)
    .maybeSingle();
  if (!recipient) return errorResponse(res, 404, 'recipient not found');

  // The wrappedPrivateKey was stored as JSON in encrypted_dek (with media_id NULL)
  const { data: keyRows } = await supabase
    .from('recipient_keys')
    .select('encrypted_dek, ephemeral_pub, media_id, post_id')
    .eq('recipient_id', payload.recipientId);

  // BYTEA → string conversion. PostgREST returns BYTEA as `\x...` hex.
  function byteaToString(v) {
    if (v == null) return '';
    if (Buffer.isBuffer(v)) return v.toString('utf8');
    if (typeof v === 'string') {
      if (v.startsWith('\\x')) return Buffer.from(v.slice(2), 'hex').toString('utf8');
      return v;
    }
    return String(v);
  }

  const wrappedPrivateKey = (() => {
    const row = (keyRows || []).find(r => !r.media_id && !r.post_id);
    if (!row) return null;
    try { return JSON.parse(byteaToString(row.encrypted_dek)); }
    catch { return null; }
  })();

  if (!wrappedPrivateKey) return errorResponse(res, 412, 'recipient has not enrolled — cannot decrypt');

  // For each media we have a wrapped DEK for, surface the envelope plus the
  // signed download URLs the client can fetch encrypted bytes from.
  const wraps = (keyRows || [])
    .filter(r => r.media_id)
    .map(r => {
      const packed = byteaToString(r.encrypted_dek);
      const [wrappedDek, iv] = packed.split(':');
      return {
        mediaId: r.media_id,
        ephemeralPub: r.ephemeral_pub ? (Buffer.isBuffer(r.ephemeral_pub) ? r.ephemeral_pub.toString('base64') : r.ephemeral_pub) : null,
        wrappedDek,
        iv,
      };
    });

  // Pull the corresponding media manifests so the client knows where to GET
  const mediaIds = wraps.map(w => w.mediaId);
  const media = mediaIds.length
    ? (await supabase.from('media').select('id, type, mime, iv, sha256, duration_sec').in('id', mediaIds)).data || []
    : [];

  // Mint fresh presigned GETs for each fragment. The DB row for the media
  // already locks `account_id`, and we trust it: a recipient holding a
  // valid decryptToken for this account is allowed to GET those bytes.
  const cfg = loadConfig();
  const nodes = cfg.services?.storage || {};
  const accountId = recipient.account_id;
  function fragmentUrlsFor(mediaId) {
    const out = [];
    for (const [letter, store] of [['A', nodes.nodeA], ['B', nodes.nodeB], ['C', nodes.nodeC]]) {
      if (!store?.endpoint || !store?.bucket || !store?.accessKeyId) continue;
      let secretKey;
      try { secretKey = env(store.secretKeyEnv || `LEAF_NODE${letter}_SECRET`, { required: true }); }
      catch { continue; }
      out.push(presign({
        method: 'GET',
        endpoint: store.endpoint,
        region: store.region || 'auto',
        bucket: store.bucket,
        key: `users/${accountId}/fragments/${mediaId}.${letter}.bin`,
        accessKeyId: store.accessKeyId,
        secretKey,
        expires: 300,
      }));
    }
    return out;
  }

  // Encode iv consistently as base64 so the browser can atob() it.
  // Postgres BYTEA round-trips as a `\x...` hex string when read by
  // postgrest, but if the original write was a base64 string we may get
  // it back as-is. Handle both.
  function ivBase64(iv) {
    if (iv == null) return null;
    if (Buffer.isBuffer(iv)) return iv.toString('base64');
    if (typeof iv === 'string') {
      if (iv.startsWith('\\x')) return Buffer.from(iv.slice(2), 'hex').toString('base64');
      return iv; // assume base64 already
    }
    return Buffer.from(iv).toString('base64');
  }

  return jsonResponse(res, 200, {
    recipientName: recipient.name,
    wrappedPrivateKey,
    wraps,
    media: media.map(m => ({
      id: m.id, type: m.type, mime: m.mime,
      iv: ivBase64(m.iv),
      fragmentUrls: fragmentUrlsFor(m.id),
      duration: m.duration_sec,
    })),
  });
}
