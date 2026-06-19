// Shared S3-compatible signing helpers. The serverless side never reads or
// writes object content — it only signs URLs the browser uploads to (sign-
// upload.js / sign-download.js) and issues DELETEs when an account is
// purged (purge-accounts.js, check-ins.js).
//
// Three nodes (A/B/C) are configured in leaf-config.json under
// services.storage.{nodeA,nodeB,nodeC}. Secrets live in env (LEAF_NODEA_SECRET
// etc.) so they never ship to the browser.

import crypto from 'node:crypto';
import { env, loadConfig } from './config.js';

function hmac(key, val) { return crypto.createHmac('sha256', key).update(val).digest(); }

// SigV4 PRESIGN — used by sign-upload / sign-download. Returns a complete
// URL the client can hit directly.
export function presign({
  method, endpoint, region = 'auto', service = 's3',
  bucket, key, accessKeyId, secretKey, expires = 600,
}) {
  const u = new URL(endpoint);
  const host = u.host;
  const path = '/' + bucket + '/' + key;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const canonicalQuery = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${dateStamp}/${region}/${service}/aws4_request`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  }).toString().replace(/\+/g, '%20');

  const canonicalRequest = [
    method, path, canonicalQuery,
    'host:' + host, '',
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256', amzDate,
    `${dateStamp}/${region}/${service}/aws4_request`,
    crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');

  const kDate = hmac('AWS4' + secretKey, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const sig = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return `${u.protocol}//${host}${path}?${canonicalQuery}&X-Amz-Signature=${sig}`;
}

// SigV4 SIGNED-REQUEST — used by deleteFragment. Returns { url, headers }
// the server can fetch with `method: 'DELETE'` directly. Different from
// presign because we sign Authorization header inline (some S3-clones
// reject signed query strings on DELETE).
function signedHeaders({ method, endpoint, region = 'auto', service = 's3', bucket, key, accessKeyId, secretKey }) {
  const u = new URL(endpoint);
  const host = u.host;
  const path = '/' + bucket + '/' + key;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = crypto.createHash('sha256').update('').digest('hex');

  const canonicalRequest = [
    method, path, '',
    'host:' + host,
    'x-amz-content-sha256:' + payloadHash,
    'x-amz-date:' + amzDate,
    '',
    'host;x-amz-content-sha256;x-amz-date',
    payloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256', amzDate,
    `${dateStamp}/${region}/${service}/aws4_request`,
    crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');

  const kDate = hmac('AWS4' + secretKey, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const sig = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const auth =
    `AWS4-HMAC-SHA256 ` +
    `Credential=${accessKeyId}/${dateStamp}/${region}/${service}/aws4_request,` +
    `SignedHeaders=host;x-amz-content-sha256;x-amz-date,` +
    `Signature=${sig}`;

  return {
    url: `${u.protocol}//${host}${path}`,
    headers: {
      Host: host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: auth,
    },
  };
}

// Iterate the configured nodes (A/B/C) and DELETE every fragment for a
// given media id. Returns { ok, errors } so callers can log per-node
// failures without blocking the rest of the purge.
export async function deleteAllFragments({ accountId, mediaId }) {
  const cfg = loadConfig();
  const nodes = cfg.services?.storage || {};
  const result = { ok: 0, errors: [] };

  for (const [letter, store] of [['A', nodes.nodeA], ['B', nodes.nodeB], ['C', nodes.nodeC]]) {
    if (!store?.endpoint || !store?.bucket || !store?.accessKeyId) continue;
    let secretKey;
    try { secretKey = env(store.secretKeyEnv || `LEAF_NODE${letter}_SECRET`, { required: true }); }
    catch (e) { result.errors.push({ node: letter, msg: 'missing secret env' }); continue; }

    const key = `users/${accountId}/fragments/${mediaId}.${letter}.bin`;
    const { url, headers } = signedHeaders({
      method: 'DELETE',
      endpoint: store.endpoint,
      region: store.region || 'auto',
      bucket: store.bucket,
      key,
      accessKeyId: store.accessKeyId,
      secretKey,
    });

    try {
      const r = await fetch(url, { method: 'DELETE', headers });
      // S3 returns 204 No Content on success; 404 means already gone (idempotent ok)
      if (r.status === 204 || r.status === 200 || r.status === 404) result.ok++;
      else result.errors.push({ node: letter, status: r.status, msg: await r.text().catch(() => '') });
    } catch (e) {
      result.errors.push({ node: letter, msg: e.message });
    }
  }
  return result;
}

// Bulk variant — delete every fragment owned by an account. Walks the
// `media` table for media ids the caller already pulled, since this code
// path runs after the DB rows have been fetched but before they're
// removed.
export async function deleteFragmentsForAccount({ accountId, mediaIds }) {
  const summary = { mediaProcessed: 0, ok: 0, errors: [] };
  for (const mediaId of mediaIds) {
    const r = await deleteAllFragments({ accountId, mediaId });
    summary.mediaProcessed++;
    summary.ok += r.ok;
    if (r.errors.length) summary.errors.push({ mediaId, errors: r.errors });
  }
  return summary;
}
