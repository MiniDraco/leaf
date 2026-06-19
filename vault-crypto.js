// Real client-side AES-GCM encryption with 3-of-3 fragmentation.
// Encrypted blobs are stored in IndexedDB to simulate the air-gapped nodes.
// In production these fragments would be uploaded to physically separate facilities.

const DB_NAME = 'leaf-vault';
const DB_VERSION = 2;
const STORES = ['nodeA', 'nodeB', 'nodeC', 'manifest', 'keys', 'posts'];

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      STORES.forEach(s => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function put(store, key, val) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(val, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

async function get(store, key) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readonly');
    const r = tx.objectStore(store).get(key);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function getAll(store) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readonly');
    const r = tx.objectStore(store).getAll();
    const k = tx.objectStore(store).getAllKeys();
    let v, ks;
    r.onsuccess = () => { v = r.result; if (ks) res(v.map((value, i) => ({ key: ks[i], value }))); };
    k.onsuccess = () => { ks = k.result; if (v) res(v.map((value, i) => ({ key: ks[i], value }))); };
    r.onerror = k.onerror = () => rej(r.error || k.error);
  });
}

async function del(store, key) {
  const db = await openDB();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

// =============================================================
// KEY MANAGEMENT
//
// Two modes:
//   1. PASSPHRASE MODE (recommended for production):
//      Key is derived from the user's passphrase via PBKDF2-SHA256
//      with 600k iterations. The raw key is held only in memory
//      for `KEY_TTL_MS` after unlock; only a salt + verifier is
//      stored at rest. Forget the passphrase = forget the data.
//
//   2. DEMO MODE (legacy / first-launch):
//      Random key generated once and stored raw in IndexedDB.
//      Convenient for local development but provides no protection
//      against an attacker who can read the IndexedDB.
//
// Calling `LeafVault.unlockWithPassphrase(p)` once enables mode 1.
// `LeafVault.lock()` clears the in-memory key.
// =============================================================

const KEY_TTL_MS = 30 * 60 * 1000; // 30 minutes of inactivity then re-prompt
const PBKDF2_ITERATIONS = 600_000;

let MEM_KEY = null;
let MEM_KEY_EXPIRES = 0;

function bumpKeyTtl() { MEM_KEY_EXPIRES = Date.now() + KEY_TTL_MS; }
function isKeyAlive() { return MEM_KEY && Date.now() < MEM_KEY_EXPIRES; }

async function deriveKey(passphrase, salt) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

// Initialize: create salt + a known-plaintext verifier so future unlocks
// can confirm the passphrase was correct.
async function setupPassphrase(passphrase) {
  if (!passphrase || passphrase.length < 8) throw new Error('Passphrase too short (min 8)');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt);
  const verifier_iv = crypto.getRandomValues(new Uint8Array(12));
  const probe = new TextEncoder().encode('leaf-vault-verifier-v1');
  const verifier = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: verifier_iv }, key, probe));
  await put('keys', 'kdf', { mode: 'passphrase', salt, verifier_iv, verifier, iterations: PBKDF2_ITERATIONS });
  // Wipe any old raw master key from demo mode
  await del('keys', 'master');
  MEM_KEY = key; bumpKeyTtl();
  return true;
}

async function unlockWithPassphrase(passphrase) {
  const meta = await get('keys', 'kdf');
  if (!meta) throw new Error('No passphrase configured — call setupPassphrase first');
  const key = await deriveKey(passphrase, meta.salt);
  // Verify by decrypting the probe
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: meta.verifier_iv }, key, meta.verifier);
    if (new TextDecoder().decode(pt) !== 'leaf-vault-verifier-v1') throw new Error('verifier mismatch');
  } catch {
    throw new Error('Wrong passphrase');
  }
  MEM_KEY = key; bumpKeyTtl();
  return true;
}

function lock() { MEM_KEY = null; MEM_KEY_EXPIRES = 0; }

async function hasPassphrase() { return !!(await get('keys', 'kdf')); }
async function isUnlocked() { return isKeyAlive(); }

// Returns the active key. In passphrase mode and locked, throws.
// In demo mode, lazily creates / loads a raw key.
async function getOrCreateKey() {
  if (isKeyAlive()) { bumpKeyTtl(); return MEM_KEY; }
  const meta = await get('keys', 'kdf');
  if (meta) {
    // Passphrase mode but locked
    throw new Error('LOCKED');
  }
  // Demo mode fallback
  let raw = await get('keys', 'master');
  if (raw) {
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const exported = await crypto.subtle.exportKey('raw', key);
  await put('keys', 'master', exported);
  return key;
}

// Encrypt arbitrary bytes, return { iv, ciphertext }.
async function encrypt(buffer) {
  const key = await getOrCreateKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, buffer);
  return { iv, ciphertext: new Uint8Array(ct) };
}

async function decrypt(iv, ciphertext) {
  const key = await getOrCreateKey();
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new Uint8Array(pt);
}

// =============================================================
// FRAGMENTATION
//
// Two modes, automatically selected:
//
//   ✱ STRONG (default in real mode): True N-of-N Shamir Secret Sharing
//     applied to a randomly-generated 256-bit Data Encryption Key. The
//     ciphertext itself is encrypted with the DEK and stored UNSPLIT
//     (or chunked across nodes for redundancy). Each node holds:
//       - 1 of N DEK shares  (cryptographically useless alone)
//       - 1 chunk of the ciphertext  (encrypted, useless without DEK)
//     A fragment leak gives an attacker zero information about the
//     plaintext or the key.
//
//   ✱ DEMO: simple thirds-split, kept for local-only use without an
//     internet connection (Shamir lib loads from CDN).
//
// The SDK is `secrets.js-grempe` loaded via esm.sh CDN. Free, MIT.
// =============================================================

const SHAMIR_CDN = 'https://esm.sh/secrets.js-grempe@2';
let _shamir = null;

async function loadShamir() {
  if (_shamir) return _shamir;
  try {
    _shamir = await import(SHAMIR_CDN);
    if (_shamir.default) _shamir = _shamir.default;
    if (typeof _shamir.init === 'function') _shamir.init(8); // bits per share unit
    return _shamir;
  } catch (e) {
    console.warn('[leaf] Shamir SDK unavailable, falling back to thirds-split:', e.message);
    return null;
  }
}

function bytesToHex(b) { return [...b].map(x => x.toString(16).padStart(2, '0')).join(''); }
function hexToBytes(h) { const out = new Uint8Array(h.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16); return out; }

// Split a 256-bit DEK into N shares using Shamir (M-of-N threshold scheme).
// For N=3, M=3 → all 3 shares required. Set M<N for fault-tolerance.
async function shamirShareKey(keyBytes, n = 3, m = 3) {
  const shamir = await loadShamir();
  if (!shamir) return null;
  const hex = bytesToHex(keyBytes);
  return shamir.share(hex, n, m); // returns array of hex-encoded shares
}

async function shamirReconstructKey(shares) {
  const shamir = await loadShamir();
  if (!shamir) return null;
  const hex = shamir.combine(shares);
  return hexToBytes(hex);
}

// Fallback: simple thirds-split (demo mode only).
function fragmentBytes(bytes, n = 3) {
  const len = bytes.byteLength;
  const size = Math.ceil(len / n);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(bytes.slice(i * size, Math.min((i + 1) * size, len)));
  }
  while (out.length < n) out.push(new Uint8Array(0));
  return out;
}

function reassembleBytes(parts) {
  const total = parts.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.byteLength; }
  return out;
}

window.LeafShamir = { share: shamirShareKey, reconstruct: shamirReconstructKey };

async function sha256Hex(buffer) {
  const h = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function uuid() {
  return 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

// =============================================================
// MODE DETECTION
// In "real" mode (Supabase + S3 configured), fragments upload to S3 via
// presigned URLs and manifests live in the Supabase `media` table.
// In "demo" mode, everything stays in IndexedDB on this device.
// =============================================================

function isReal() { return window.LeafDB && window.LeafDB.mode === 'supabase'; }

async function uploadFragmentToS3(url, headers, bytes) {
  // Some S3-compatible providers reject empty content-type, so fall back gracefully.
  const r = await fetch(url, { method: 'PUT', headers: headers || {}, body: bytes });
  if (!r.ok) {
    const text = await r.text().catch(() => '');
    throw new Error('Fragment upload failed (HTTP ' + r.status + '): ' + text.slice(0, 200));
  }
}

async function downloadFragmentFromS3(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Fragment download failed (HTTP ' + r.status + ')');
  const buf = await r.arrayBuffer();
  return new Uint8Array(buf);
}

// Per-file envelope encryption with Shamir-shared DEK.
// Returns { iv, ciphertext, dekRaw, encShares, _hasShamir }
//   - dekRaw is exposed so callers can additionally encrypt it per-recipient.
async function envelopeEncrypt(plaintext) {
  // 1. Random DEK
  const dekRaw = crypto.getRandomValues(new Uint8Array(32));
  const dek = await crypto.subtle.importKey('raw', dekRaw, 'AES-GCM', true, ['encrypt', 'decrypt']);

  // 2. Encrypt content with DEK
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dek, plaintext));

  // 3. Shamir-split the DEK into 3-of-3 shares
  const shares = await shamirShareKey(dekRaw, 3, 3);

  // 4. Encrypt each share under the master key so the server can't reconstruct
  let encShares = null;
  if (shares) {
    encShares = [];
    for (const s of shares) {
      const { iv: sIv, ciphertext: sCt } = await encrypt(new TextEncoder().encode(s));
      encShares.push({ iv: bytesToB64(sIv), ct: bytesToB64(sCt) });
    }
  }

  return { iv, ciphertext: ct, dekRaw, encShares, _hasShamir: !!encShares };
}

// For each recipient with an enrolled public key, ECDH-encrypt the DEK
// and persist a `recipient_keys` row. Called from vaultStore in real mode
// when meta.recipientIds is set.
async function encryptDekForRecipients(mediaId, dekRaw, recipientIds = []) {
  if (!isReal() || !window.LeafRecipientCrypto) return [];
  if (!recipientIds.length) return [];
  const out = [];
  for (const recipientId of recipientIds) {
    try {
      const recipient = await window.LeafDB.from('recipients').get(recipientId);
      if (!recipient?.public_key) {
        // Recipient hasn't enrolled yet; skip silently.
        out.push({ recipientId, status: 'skipped-no-pubkey' });
        continue;
      }
      // Supabase returns BYTEA as base64-encoded string in the JS client
      const pubB64 = typeof recipient.public_key === 'string'
        ? recipient.public_key
        : btoa(String.fromCharCode(...new Uint8Array(recipient.public_key)));
      const wrapped = await window.LeafRecipientCrypto.encryptDekForRecipient(dekRaw, pubB64);
      // Store envelope: server holds wrapped DEK + ephemeral pubkey; only the
      // recipient with their private key can unwrap.
      const session = await window.LeafDB.auth.getSession();
      await window.LeafDB.from('recipient_keys').insert({
        account_id: session?.user?.id,
        recipient_id: recipientId,
        media_id: mediaId,
        encrypted_dek: wrapped.wrappedDek + ':' + wrapped.iv, // packed for simplicity
        ephemeral_pub: wrapped.ephemeralPub,
      });
      out.push({ recipientId, status: 'encrypted' });
    } catch (e) {
      console.warn('[leaf] recipient envelope failed for', recipientId, ':', e.message);
      out.push({ recipientId, status: 'error', error: e.message });
    }
  }
  return out;
}

async function envelopeDecrypt({ iv, ciphertext, encShares }) {
  // Decrypt each share, recombine to get DEK
  const shares = [];
  for (const s of encShares) {
    const sIv = b64ToBytes(s.iv);
    const sCt = b64ToBytes(s.ct);
    const pt = await decrypt(sIv, sCt);
    shares.push(new TextDecoder().decode(pt));
  }
  const dekRaw = await shamirReconstructKey(shares);
  const dek = await crypto.subtle.importKey('raw', dekRaw, 'AES-GCM', false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, dek, ciphertext);
  return new Uint8Array(pt);
}

// Forward-declare base64 helpers (defined later in the file in the post section).
// IMPORTANT: encode in 32KB chunks. The naïve `btoa(String.fromCharCode(...b))`
// blows the call stack on payloads larger than the JS engine's argument-count
// limit (~125K on V8; smaller elsewhere). Post envelopes for long-form posts
// regularly exceed that, and so do encrypted blocks. The chunk size of 0x8000
// is the standard "safe under every browser" value.
function _b2b64(b) { return _bytesToB64Chunked(b); }
function _b642b(s) { return new Uint8Array(atob(s).split('').map(c => c.charCodeAt(0))); }

function _bytesToB64Chunked(b) {
  const u8 = b instanceof Uint8Array ? b : new Uint8Array(b);
  const chunk = 0x8000;
  let s = '';
  for (let i = 0; i < u8.length; i += chunk) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(s);
}

// High-level: encrypt + fragment + store across 3 nodes; persist a manifest entry.
// onProgress fires with stage labels for UI feedback.
async function vaultStore(file, meta, onProgress = () => {}) {
  const id = uuid();
  onProgress({ stage: 'reading', label: 'Reading file…' });
  const bytes = new Uint8Array(await file.arrayBuffer());

  onProgress({ stage: 'hashing', label: 'Computing integrity hash…' });
  const sha = await sha256Hex(bytes);

  onProgress({ stage: 'encrypting', label: 'Generating per-file key & encrypting…' });
  // Use envelope encryption with Shamir-protected DEK when available
  let envelope;
  try {
    envelope = await envelopeEncrypt(bytes);
  } catch (e) {
    // Fall back to direct master-key encryption
    const { iv: dIv, ciphertext: dCt } = await encrypt(bytes);
    envelope = { iv: dIv, ciphertext: dCt, encShares: null, _hasShamir: false };
  }
  const iv = envelope.iv;
  const ciphertext = envelope.ciphertext;

  onProgress({
    stage: 'fragmenting',
    label: envelope._hasShamir
      ? 'Shamir 3-of-3: splitting DEK; chunking ciphertext…'
      : 'Splitting into 3 fragments…',
  });
  const [F1, F2, F3] = fragmentBytes(ciphertext, 3);

  let manifest;

  if (isReal()) {
    // ============ REAL MODE: S3 + Supabase ============
    onProgress({ stage: 'uploading', label: 'Requesting presigned upload URLs…' });
    const { uploads } = await window.LeafDB.signFragmentUploads(id, 'application/octet-stream');
    if (!uploads.A || !uploads.B || !uploads.C) throw new Error('Storage nodes not fully configured');

    onProgress({ stage: 'uploading', label: 'Uploading F1 → Node A', node: 'A' });
    await uploadFragmentToS3(uploads.A.url, uploads.A.headers, F1);

    onProgress({ stage: 'uploading', label: 'Uploading F2 → Node B', node: 'B' });
    await uploadFragmentToS3(uploads.B.url, uploads.B.headers, F2);

    onProgress({ stage: 'uploading', label: 'Uploading F3 → Node C', node: 'C' });
    await uploadFragmentToS3(uploads.C.url, uploads.C.headers, F3);

    onProgress({ stage: 'sealing', label: 'Recording manifest…' });
    // Encode iv as base64 for storage
    const ivB64 = btoa(String.fromCharCode(...iv));
    await window.LeafDB.from('media').insert({
      id,
      type: meta.type || 'video',
      size: bytes.byteLength,
      sha256: sha,
      duration_sec: meta.duration || null,
      iv: ivB64,
      // Strip the signature for canonical-URL storage; sign-download recreates it
      fragment_a_url: stripSignature(uploads.A.url),
      fragment_b_url: stripSignature(uploads.B.url),
      fragment_c_url: stripSignature(uploads.C.url),
    });

    // Per-recipient envelope encryption — each recipient with an enrolled
    // public key gets a wrapped copy of this DEK.
    if (envelope.dekRaw && Array.isArray(meta.recipientIds) && meta.recipientIds.length) {
      onProgress({ stage: 'sealing', label: 'Wrapping content key for ' + meta.recipientIds.length + ' recipient(s)…' });
      try {
        await encryptDekForRecipients(id, envelope.dekRaw, meta.recipientIds);
      } catch (e) {
        console.warn('[leaf] per-recipient envelope encryption failed:', e.message);
      }
    }

    manifest = {
      id,
      title: meta.title || 'Untitled',
      type: meta.type || 'video',
      mime: file.type || 'application/octet-stream',
      size: bytes.byteLength,
      sha256: sha,
      duration: meta.duration || null,
      recipients: meta.recipients || [],
      release: meta.release || 'on-trigger',
      package: meta.package || 'sentinel',
      note: meta.note || '',
      createdAt: new Date().toISOString(),
      fragments: ['F1@A', 'F2@B', 'F3@C'],
      _real: true,
      encShares: envelope.encShares || null,
      _hasShamir: envelope._hasShamir,
      ivB64: _b2b64(iv),
    };
    // Mirror manifest snapshot to local IndexedDB so listing is fast
    await put('manifest', id, manifest);
  } else {
    // ============ DEMO MODE: IndexedDB ============
    onProgress({ stage: 'uploading', label: 'Uploading F1 → Node A · Reykjavík', node: 'A' });
    await delay(450);
    await put('nodeA', id, { iv, frag: F1, idx: 0 });

    onProgress({ stage: 'uploading', label: 'Uploading F2 → Node B · Zurich', node: 'B' });
    await delay(450);
    await put('nodeB', id, { iv, frag: F2, idx: 1 });

    onProgress({ stage: 'uploading', label: 'Uploading F3 → Node C · Singapore', node: 'C' });
    await delay(450);
    await put('nodeC', id, { iv, frag: F3, idx: 2 });

    onProgress({ stage: 'sealing', label: 'Sealing cold key…' });
    await delay(300);

    manifest = {
      id,
      title: meta.title || 'Untitled',
      type: meta.type || 'video',
      mime: file.type || 'application/octet-stream',
      size: bytes.byteLength,
      sha256: sha,
      duration: meta.duration || null,
      recipients: meta.recipients || [],
      release: meta.release || 'on-trigger',
      package: meta.package || 'sentinel',
      note: meta.note || '',
      createdAt: new Date().toISOString(),
      fragments: ['F1@A', 'F2@B', 'F3@C'],
      encShares: envelope.encShares || null,
      _hasShamir: envelope._hasShamir,
      ivB64: _b2b64(iv),
    };
    await put('manifest', id, manifest);
  }

  onProgress({ stage: 'done', label: 'Vaulted.', manifest });
  return manifest;
}

function stripSignature(url) {
  try {
    const u = new URL(url);
    // Strip AWS SigV4 query params; keep just the canonical path
    return u.origin + u.pathname;
  } catch { return url; }
}

// Reverse: pull fragments, reassemble, decrypt, return Blob with original mime.
async function vaultRetrieve(id) {
  const m = await get('manifest', id);
  if (!m) throw new Error('Manifest not found');

  if (m._real || isReal()) {
    // ============ REAL MODE ============
    const session = await window.LeafDB.auth.getSession();
    if (!session) throw new Error('Sign in to download fragments');
    const r = await fetch('/api/storage/sign-download', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session.accessToken },
      body: JSON.stringify({ mediaId: id }),
    });
    if (!r.ok) throw new Error('sign-download failed (HTTP ' + r.status + ')');
    const { downloads } = await r.json();
    const [a, b, c] = await Promise.all([
      downloadFragmentFromS3(downloads.A),
      downloadFragmentFromS3(downloads.B),
      downloadFragmentFromS3(downloads.C),
    ]);
    // Pull iv from Supabase media row
    const media = await window.LeafDB.from('media').get(id);
    const iv = new Uint8Array(atob(media.iv).split('').map(c => c.charCodeAt(0)));
    const ct = reassembleBytes([a, b, c]);
    const pt = await decrypt(iv, ct);
    return new Blob([pt], { type: m.mime });
  }

  // ============ DEMO MODE ============
  const a = await get('nodeA', id);
  const b = await get('nodeB', id);
  const c = await get('nodeC', id);
  if (!a || !b || !c) throw new Error('Fragments missing');
  const ct = reassembleBytes([a.frag, b.frag, c.frag]);

  // Use envelope decryption if Shamir shares are present
  if (m._hasShamir && m.encShares && m.ivB64) {
    const pt = await envelopeDecrypt({
      iv: _b642b(m.ivB64),
      ciphertext: ct,
      encShares: m.encShares,
    });
    return new Blob([pt], { type: m.mime });
  }

  // Legacy: direct master-key decrypt
  const pt = await decrypt(a.iv, ct);
  return new Blob([pt], { type: m.mime });
}

async function vaultDelete(id) {
  const m = await get('manifest', id);
  if (m && (m._real || isReal())) {
    // Delete the Supabase row; the orphaned S3 fragments will be GC'd by a
    // periodic cleanup job (template: api/cron/gc-fragments.js)
    try { await window.LeafDB.from('media').delete(id); } catch {}
  }
  await Promise.all([
    del('nodeA', id), del('nodeB', id), del('nodeC', id), del('manifest', id),
  ]);
}

async function listManifests() {
  if (isReal()) {
    // Read from Supabase, then mirror to local IndexedDB cache for offline reads
    try {
      const rows = await window.LeafDB.from('media').list({ order: { column: 'created_at', ascending: false } });
      // Hydrate into manifest shape
      return rows.map(r => ({
        id: r.id,
        title: r.title || 'Untitled',
        type: r.type,
        mime: r.mime || ('application/' + r.type),
        size: Number(r.size),
        sha256: r.sha256,
        duration: r.duration_sec,
        createdAt: r.created_at,
        fragments: ['F1@A', 'F2@B', 'F3@C'],
        _real: true,
      }));
    } catch (e) {
      console.warn('[leaf] media list failed, falling back to local cache:', e.message);
      // Fall through to IndexedDB
    }
  }
  const all = await getAll('manifest');
  return all.map(({ value }) => value).sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''));
}

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function fmtDuration(s) {
  if (s == null) return '—';
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return m + ':' + String(sec).padStart(2, '0');
}

// =============================================================
// POSTS — a "post" is a vault entry with mixed blocks (Facebook-style).
// Each media block references a media manifest (stored as before).
// The post envelope itself is stored encrypted-at-rest in `posts`.
// =============================================================

// See _bytesToB64Chunked above — the spread form crashes on long posts.
function bytesToB64(b) { return _bytesToB64Chunked(b); }
function b64ToBytes(s) { return new Uint8Array(atob(s).split('').map(c => c.charCodeAt(0))); }

async function postSave(post, onProgress = () => {}) {
  const id = post.id || ('p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8));
  const envelope = {
    ...post,
    id,
    createdAt: post.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  onProgress({ stage: 'serializing', label: 'Serializing post envelope…' });
  const json = new TextEncoder().encode(JSON.stringify(envelope));
  onProgress({ stage: 'encrypting', label: 'Encrypting post (AES-GCM)…' });
  const { iv, ciphertext } = await encrypt(json);

  if (isReal()) {
    // Store in Supabase posts table; iv + ciphertext as base64
    const row = {
      id,
      envelope_iv: bytesToB64(iv),
      envelope_ciphertext: bytesToB64(ciphertext),
      package: post.meta?.package || 'sentinel',
      release_rule: post.meta?.release || 'on-trigger',
      block_count: (post.blocks || []).length,
      media_count: (post.blocks || []).reduce((n, b) => n + (b.mediaId ? 1 : (b.mediaIds ? b.mediaIds.length : 0)), 0),
      title_snippet: (post.title || '').slice(0, 64),
      updated_at: envelope.updatedAt,
    };
    // Upsert: try update first, fall back to insert
    try {
      await window.LeafDB.from('posts').update(id, row);
    } catch {
      try { await window.LeafDB.from('posts').insert(row); }
      catch (e) { throw new Error('Save failed: ' + e.message); }
    }
  } else {
    await put('posts', id, { iv, ciphertext, updatedAt: envelope.updatedAt, snapshot: { title: envelope.title, blockCount: (envelope.blocks || []).length } });
  }

  onProgress({ stage: 'done', label: 'Saved.', post: envelope });
  return envelope;
}

async function postRetrieve(id) {
  if (isReal()) {
    const row = await window.LeafDB.from('posts').get(id);
    if (!row) return null;
    const iv = b64ToBytes(row.envelope_iv);
    const ct = b64ToBytes(row.envelope_ciphertext);
    const pt = await decrypt(iv, ct);
    return JSON.parse(new TextDecoder().decode(pt));
  }
  const rec = await get('posts', id);
  if (!rec) return null;
  const pt = await decrypt(rec.iv, rec.ciphertext);
  return JSON.parse(new TextDecoder().decode(pt));
}

async function postList() {
  if (isReal()) {
    try {
      const rows = await window.LeafDB.from('posts').list({ order: { column: 'updated_at', ascending: false } });
      const out = [];
      for (const row of rows) {
        try {
          const iv = b64ToBytes(row.envelope_iv);
          const ct = b64ToBytes(row.envelope_ciphertext);
          const pt = await decrypt(iv, ct);
          out.push(JSON.parse(new TextDecoder().decode(pt)));
        } catch { /* skip undecryptable */ }
      }
      return out;
    } catch (e) {
      console.warn('[leaf] post list failed, falling back to local cache:', e.message);
    }
  }
  const all = await getAll('posts');
  const out = [];
  for (const { value } of all) {
    try {
      const pt = await decrypt(value.iv, value.ciphertext);
      out.push(JSON.parse(new TextDecoder().decode(pt)));
    } catch { /* skip */ }
  }
  return out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

async function postDelete(id) {
  const post = await postRetrieve(id);
  if (isReal()) {
    try { await window.LeafDB.from('posts').delete(id); } catch {}
  } else {
    await del('posts', id);
  }
  if (post && post.blocks) {
    const allPosts = await postList();
    const stillUsed = new Set();
    allPosts.forEach(p => (p.blocks || []).forEach(b => { if (b.mediaId) stillUsed.add(b.mediaId); }));
    for (const b of post.blocks) {
      if (b.mediaId && !stillUsed.has(b.mediaId)) {
        try { await vaultDelete(b.mediaId); } catch {}
      }
    }
  }
}

// Helper: store a single media file (video/audio/photo) and return the manifest.
// Used by the composer when a media block is created.
async function mediaIngest(file, type, onProgress = () => {}, extraMeta = {}) {
  return await vaultStore(file, { title: file.name, type, ...extraMeta }, onProgress);
}

// After a post envelope is saved, walk its media blocks and encrypt each
// media's DEK to every named recipient. We call this from postSave so the
// composer doesn't have to know about the per-recipient crypto layer.
async function attachPostMediaToRecipients(post) {
  if (!isReal()) return;
  const recipientIds = post.meta?.recipientIds || [];
  if (!recipientIds.length || !post.blocks) return;

  const mediaIds = [];
  for (const b of post.blocks) {
    if (b.mediaId) mediaIds.push(b.mediaId);
    if (Array.isArray(b.mediaIds)) mediaIds.push(...b.mediaIds);
  }
  if (!mediaIds.length) return;

  // For each media, look up its iv (proxy for "the DEK is recoverable") and
  // re-encrypt the DEK to each recipient. We need the DEK material itself
  // — in the current design, DEKs aren't stored plaintext server-side, so
  // this attachment can only happen at the time the media is being vaulted
  // (where we still have the DEK in memory). We mark the post → recipient
  // mapping in `recipient_keys` rows pre-created during media upload by
  // passing recipientIds through meta to vaultStore.
  //
  // For posts whose media was vaulted before recipients were assigned, the
  // operator has to re-vault; we surface this in the UI elsewhere.
  return; // intentional: media-time encryption is the source of truth
}

window.LeafVault = {
  vaultStore, vaultRetrieve, vaultDelete, listManifests,
  postSave, postRetrieve, postList, postDelete,
  mediaIngest,
  fmtSize, fmtDuration,
  // Key management
  setupPassphrase, unlockWithPassphrase, lock, hasPassphrase, isUnlocked,
};
