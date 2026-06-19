// POST /api/storage/sign-download
// Body: { mediaId }
// Returns: { downloads: { A: url, B: url, C: url } }
//
// Returns presigned GET URLs for the three encrypted fragments belonging to a
// given media id. The user must own the media row (RLS enforces this when we
// query the media table with the user's JWT).

import crypto from 'node:crypto';
import { env, loadConfig, readJsonBody, errorResponse, jsonResponse } from '../_lib/config.js';
import { verifySession } from '../_lib/auth.js';

function presignGet({ endpoint, region = 'auto', service = 's3', bucket, key, accessKeyId, secretKey, expires = 600 }) {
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
    'GET',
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

  const { mediaId } = body;
  if (!mediaId) return errorResponse(res, 400, 'mediaId required');

  const cfg = loadConfig();
  const nodes = cfg.services?.storage || {};
  const downloads = {};

  for (const [letter, store] of [['A', nodes.nodeA], ['B', nodes.nodeB], ['C', nodes.nodeC]]) {
    if (!store?.endpoint || !store?.bucket || !store?.accessKeyId) continue;
    const secretKey = env(store.secretKeyEnv || `LEAF_NODE${letter}_SECRET`, { required: true });
    const key = `users/${session.userId}/fragments/${mediaId}.${letter}.bin`;
    downloads[letter] = presignGet({
      endpoint: store.endpoint,
      bucket: store.bucket,
      key,
      accessKeyId: store.accessKeyId,
      secretKey,
      region: store.region || 'auto',
    });
  }

  if (!Object.keys(downloads).length) return errorResponse(res, 503, 'No storage nodes configured');

  return jsonResponse(res, 200, { downloads, ttlSeconds: 600 });
}
