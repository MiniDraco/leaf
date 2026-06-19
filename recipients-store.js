// Real persistence for recipients.
// In real mode (Supabase configured + signed in): reads/writes the public.recipients table.
// In demo mode: localStorage seeded with three sample recipients.

const KEY = 'leaf-recipients';

const SEEDED = [
  { id: 'r_maya',    initials: 'MW', name: 'Maya Wells',     email: 'maya.w@example.com',    relationship: 'daughter',         pkg: 'sentinel',     verify: 'passphrase', notes: 'Government ID match · passphrase set together at her 11th birthday', release: 'scheduled', addedAt: '2024-02-01T00:00:00Z' },
  { id: 'r_eleanor', initials: 'EP', name: 'Eleanor Pike',   email: 'e.pike@example.com',    relationship: 'primary executor', pkg: 'sarcophagus',  verify: 'passkey',    notes: 'Notarized letter on file · passkey via SSO',                       release: 'on-trigger', addedAt: '2024-02-12T00:00:00Z' },
  { id: 'r_henry',   initials: 'HW', name: 'Henry Wells',    email: 'dad@example.com',       relationship: 'father',           pkg: 'sentinel',     verify: 'passphrase', notes: 'Pending biometric enrollment',                                     release: 'on-trigger', addedAt: '2024-03-04T00:00:00Z' },
];

function isReal() { return window.LeafDB && window.LeafDB.mode === 'supabase'; }

function initialsFor(name) {
  return (name || '').split(/\s+/).filter(Boolean).map(s => s[0]).join('').slice(0, 2).toUpperCase() || '?';
}

// Translate Supabase row schema → UI shape
function toUi(row) {
  return {
    id: row.id,
    initials: initialsFor(row.name),
    name: row.name,
    email: row.email,
    relationship: row.relationship || '',
    pkg: row.package,
    verify: row.verify_method,
    notes: row.notes || '',
    release: row.release_rule,
    addedAt: row.added_at,
  };
}

// Translate UI shape → Supabase columns
function toRow(data) {
  return {
    name: data.name?.trim() || 'Unnamed',
    email: data.email?.trim() || '',
    relationship: data.relationship?.trim() || null,
    package: data.pkg || 'sentinel',
    verify_method: data.verify || 'passphrase',
    notes: data.notes || null,
    release_rule: data.release || 'on-trigger',
  };
}

// ============ DEMO STORE ============
function loadLocal() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      localStorage.setItem(KEY, JSON.stringify(SEEDED));
      return [...SEEDED];
    }
    return JSON.parse(raw);
  } catch { return []; }
}
function saveLocal(list) { localStorage.setItem(KEY, JSON.stringify(list)); }
function uuid() { return 'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6); }

const Recipients = {
  // For demo mode this is sync; for real mode wrap in Promise.resolve to keep callers consistent.
  // Most call sites already use it as if sync — we'll keep that for backward compat.
  list() {
    if (isReal()) {
      // Returns a promise; callers using `.then()` work, callers using sync get []
      return _listAsync();
    }
    return loadLocal();
  },

  async listAsync() {
    if (isReal()) return await _listAsync();
    return loadLocal();
  },

  get(id) {
    if (isReal()) return _getAsync(id);
    return loadLocal().find(r => r.id === id) || null;
  },

  async getAsync(id) {
    if (isReal()) return await _getAsync(id);
    return loadLocal().find(r => r.id === id) || null;
  },

  create(data) {
    if (isReal()) return _createAsync(data);
    const list = loadLocal();
    const r = {
      id: uuid(),
      initials: initialsFor(data.name),
      name: data.name?.trim() || 'Unnamed',
      email: data.email?.trim() || '',
      relationship: data.relationship?.trim() || '',
      pkg: data.pkg || 'sentinel',
      verify: data.verify || 'passphrase',
      notes: data.notes || '',
      release: data.release || 'on-trigger',
      addedAt: new Date().toISOString(),
    };
    list.push(r);
    saveLocal(list);
    return r;
  },

  update(id, patch) {
    if (isReal()) return _updateAsync(id, patch);
    const list = loadLocal();
    const i = list.findIndex(r => r.id === id);
    if (i < 0) return null;
    if (patch.name) patch.initials = initialsFor(patch.name);
    list[i] = { ...list[i], ...patch };
    saveLocal(list);
    return list[i];
  },

  remove(id) {
    if (isReal()) return _removeAsync(id);
    saveLocal(loadLocal().filter(r => r.id !== id));
  },

  async messageCounts() {
    if (!window.LeafVault) return {};
    try {
      const posts = await LeafVault.postList();
      const counts = {};
      posts.forEach(p => {
        const r = (p.meta?.recipient || '').trim();
        if (r) counts[r] = (counts[r] || 0) + 1;
      });
      return counts;
    } catch { return {}; }
  },
};

// Async helpers for real mode
async function _listAsync() {
  try {
    const rows = await window.LeafDB.from('recipients').list({ order: { column: 'added_at', ascending: true } });
    return rows.map(toUi);
  } catch (e) { console.warn('[leaf] recipients list:', e.message); return []; }
}
async function _getAsync(id) {
  try { const r = await window.LeafDB.from('recipients').get(id); return r ? toUi(r) : null; }
  catch { return null; }
}
async function _createAsync(data) {
  const row = await window.LeafDB.from('recipients').insert(toRow(data));
  // Trigger the invite-email flow so the recipient can enroll their keypair.
  // Fire and forget — failure to send doesn't block recipient creation.
  try {
    const session = await window.LeafDB.auth.getSession();
    if (session?.accessToken) {
      fetch('/api/recipient/invite', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session.accessToken },
        body: JSON.stringify({ recipientId: row.id }),
      }).catch(() => {});
    }
  } catch {}
  return toUi(row);
}
async function _updateAsync(id, patch) {
  const row = await window.LeafDB.from('recipients').update(id, toRow(patch));
  return toUi(row);
}
async function _removeAsync(id) {
  await window.LeafDB.from('recipients').delete(id);
}

window.LeafRecipients = Recipients;
