// POST /api/storage/sign-upload
// Body: { id, contentType }
// Returns: { uploads: { A: { url, headers }, B: { url, headers }, C: { url, headers } } }
//
// Signs three S3-compatible PUT URLs — one per fragment node — so the browser
// can upload encrypted fragments directly to storage without the secret access
// key ever touching the wire.

import crypto from 'node:crypto';
import { env, loadConfig, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';
import { verifySession } from '../_lib/auth.js';

// Minimal SigV4 signer — supports PUT, no body hash beyond UNSIGNED-PAYLOAD.
function presign({ method = 'PUT', endpoint, region = 'auto', service = 's3', bucket, key, accessKeyId, secretKey, expires = 600 }) {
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
    method,
    path,
    canonicalQuery,
    'host:' + host,
    '',
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    `${dateStamp}/${region}/${service}/aws4_request`,
    crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');

  function hmac(key, val) { return crypto.createHmac('sha256', key).update(val).digest(); }
  const kDate = hmac('AWS4' + secretKey, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const sig = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return `${u.protocol}//${host}${path}?${canonicalQuery}&X-Amz-Signature=${sig}`;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return errorResponse(res, 405, 'POST only');
  let session;
  try { session = await verifySession(req); }
  catch (e) { return errorResponse(res, 401, e.message); }

  let body;
  try { body = await readJsonBody(req); }
  catch { return errorResponse(res, 400, 'Invalid JSON'); }

  const { id } = body;
  if (!id || !/^[a-z0-9_-]{8,64}$/i.test(id)) return errorResponse(res, 400, 'invalid id');
  // contentType is pinned. Fragments are always opaque ciphertext —
  // letting the caller choose the type (e.g. `text/html`) only opens up
  // a confused-deputy / MIME-sniffing risk if a bucket ever gets exposed
  // publicly. We don't sign the header (SignedHeaders=host) so this is
  // also a no-op for SigV4, but the browser still sends it on the PUT.
  const contentType = 'application/octet-stream';

  const cfg = loadConfig();
  const nodes = cfg.services?.storage || {};
  const out = {};

  for (const [letter, store] of [['A', nodes.nodeA], ['B', nodes.nodeB], ['C', nodes.nodeC]]) {
    if (!store?.endpoint || !store?.bucket || !store?.accessKeyId) continue;
    const secretKey = env(store.secretKeyEnv || `LEAF_NODE${letter}_SECRET`, { required: true });
    const key = `users/${session.userId}/fragments/${id}.${letter}.bin`;
    out[letter] = {
      url: presign({
        endpoint: store.endpoint,
        bucket: store.bucket,
        key,
        accessKeyId: store.accessKeyId,
        secretKey,
        region: store.region || 'auto',
      }),
      headers: { 'content-type': contentType },
    };
  }

  if (!Object.keys(out).length) return errorResponse(res, 503, 'No storage nodes configured');

  return jsonResponse(res, 200, { uploads: out, ttlSeconds: 600 });
}
