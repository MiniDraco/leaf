// Unified Supabase wrapper.
//
// Loads the official Supabase JS SDK from CDN when the site is baked with
// real credentials. Falls back to a localStorage-backed shim when running
// in demo mode so every page works pre-bake.
//
// Public surface: window.LeafDB
//
// Auth:
//   await LeafDB.auth.signUp({ email, password, fullName })
//   await LeafDB.auth.signIn({ email, password })
//   await LeafDB.auth.signInWithMagicLink({ email })
//   await LeafDB.auth.resetPassword({ email })
//   await LeafDB.auth.signOut()
//   await LeafDB.auth.getSession()       → { user, accessToken } | null
//   LeafDB.auth.onChange(cb)             → unsubscribe fn
//
// DB:
//   await LeafDB.from('recipients').list({ where, order, limit })
//   await LeafDB.from('recipients').insert(row)
//   await LeafDB.from('recipients').update(id, patch)
//   await LeafDB.from('recipients').delete(id)
//
// Storage URLs (signed by /api/storage/sign-upload):
//   await LeafDB.signFragmentUploads(mediaId, contentType)
//
// State:
//   LeafDB.mode  → 'supabase' | 'demo'
//   LeafDB.ready → Promise that resolves once SDK is loaded

(function () {
  const cfg = (window.LeafConfig?.loadConfig() || {});
  const auth = cfg.services?.auth || {};
  const isReal = auth.provider === 'supabase' && auth.supabaseUrl && auth.supabaseAnonKey;

  let supabase = null;
  let listeners = new Set();
  let cachedSession = null;

  // ============ DEMO SHIM ============
  // Lightweight in-browser implementation so every page works without backend.
  // Uses localStorage for sessions and IndexedDB-backed stores for tables.
  const DemoAuth = (() => {
    const KEY = 'leaf-session';
    function get() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } }
    function set(s) {
      if (s) localStorage.setItem(KEY, JSON.stringify(s));
      else localStorage.removeItem(KEY);
      listeners.forEach(fn => fn(s ? { user: s, accessToken: s.demoToken } : null));
    }
    return {
      async signUp({ email, password, fullName }) {
        if (!email || !password) throw new Error('email and password required');
        if (password.length < 8) throw new Error('Password must be at least 8 characters');
        const u = { id: 'demo_' + Math.random().toString(36).slice(2), email, name: fullName || email.split('@')[0], demoToken: 't_' + Math.random().toString(36).slice(2), createdAt: new Date().toISOString(), fresh: true };
        set(u);
        return { user: u, session: { accessToken: u.demoToken } };
      },
      async signIn({ email, password }) {
        if (!email || !password) throw new Error('email and password required');
        // Demo: any non-empty creds succeed; remember the email
        const existing = get();
        const u = existing && existing.email === email
          ? existing
          : { id: 'demo_' + Math.random().toString(36).slice(2), email, name: email.split('@')[0], demoToken: 't_' + Math.random().toString(36).slice(2), createdAt: new Date().toISOString() };
        set(u);
        return { user: u, session: { accessToken: u.demoToken } };
      },
      async signInWithMagicLink({ email }) {
        // Demo: just simulate sent and auto-sign-in
        if (!email) throw new Error('email required');
        const u = { id: 'demo_' + Math.random().toString(36).slice(2), email, name: email.split('@')[0], demoToken: 't_' + Math.random().toString(36).slice(2), createdAt: new Date().toISOString(), magic: true };
        return { sent: true, _demoSignInOnLanding: u };
      },
      async resetPassword({ email }) {
        if (!email) throw new Error('email required');
        return { sent: true, mode: 'demo' };
      },
      async signOut() { set(null); },
      async getSession() {
        const u = get();
        return u ? { user: u, accessToken: u.demoToken } : null;
      },
      onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    };
  })();

  // Demo DB: backed by localStorage namespace per table, scoped per-user
  const DemoDB = (() => {
    function key(table, userId) { return `leaf-tbl::${table}::${userId || 'guest'}`; }
    async function userId() {
      const s = await LeafDB.auth.getSession();
      return s?.user?.id || 'guest';
    }
    function load(table, uid) { try { return JSON.parse(localStorage.getItem(key(table, uid)) || '[]'); } catch { return []; } }
    function save(table, uid, list) { localStorage.setItem(key(table, uid), JSON.stringify(list)); }
    function uuid(prefix = '') { return (prefix || '') + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10); }

    return function from(table) {
      return {
        async list({ where = {}, order = null, limit = null } = {}) {
          const uid = await userId();
          let list = load(table, uid);
          for (const [k, v] of Object.entries(where)) list = list.filter(r => r[k] === v);
          if (order) {
            const { column, ascending = true } = typeof order === 'string' ? { column: order } : order;
            list = list.sort((a, b) => (a[column] > b[column] ? 1 : -1) * (ascending ? 1 : -1));
          }
          if (limit) list = list.slice(0, limit);
          return list;
        },
        async get(id) {
          const uid = await userId();
          return load(table, uid).find(r => r.id === id) || null;
        },
        async insert(row) {
          const uid = await userId();
          const list = load(table, uid);
          const r = { id: row.id || uuid(table[0] + '_'), account_id: uid, ...row, created_at: row.created_at || new Date().toISOString() };
          list.push(r);
          save(table, uid, list);
          return r;
        },
        async update(id, patch) {
          const uid = await userId();
          const list = load(table, uid);
          const i = list.findIndex(r => r.id === id);
          if (i < 0) throw new Error('Not found');
          list[i] = { ...list[i], ...patch, updated_at: new Date().toISOString() };
          save(table, uid, list);
          return list[i];
        },
        async delete(id) {
          const uid = await userId();
          save(table, uid, load(table, uid).filter(r => r.id !== id));
        },
      };
    };
  })();

  // ============ REAL SUPABASE ============
  const SUPABASE_CDN = 'https://esm.sh/@supabase/supabase-js@2';

  async function loadSupabaseSDK() {
    const mod = await import(SUPABASE_CDN);
    return mod.createClient(auth.supabaseUrl, auth.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true, // catches magic-link callbacks
        storageKey: 'leaf-supabase-session',
      },
    });
  }

  const RealAuth = {
    async signUp({ email, password, fullName }) {
      const { data, error } = await supabase.auth.signUp({
        email, password,
        options: { data: { full_name: fullName }, emailRedirectTo: location.origin + '/verify.html' },
      });
      if (error) throw error;
      return data;
    },
    async signIn({ email, password }) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data;
    },
    async signInWithMagicLink({ email }) {
      const { data, error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: location.origin + '/dashboard.html' },
      });
      if (error) throw error;
      return { sent: true, ...data };
    },
    async resetPassword({ email }) {
      const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: location.origin + '/login.html?recovery=1',
      });
      if (error) throw error;
      return { sent: true, ...data };
    },
    async signOut() {
      await supabase.auth.signOut();
    },
    async getSession() {
      const { data } = await supabase.auth.getSession();
      if (!data?.session) return null;
      return {
        user: { id: data.session.user.id, email: data.session.user.email, name: data.session.user.user_metadata?.full_name || data.session.user.email },
        accessToken: data.session.access_token,
      };
    },
    onChange(fn) {
      const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        fn(session ? { user: { id: session.user.id, email: session.user.email, name: session.user.user_metadata?.full_name }, accessToken: session.access_token } : null);
      });
      return () => data?.subscription?.unsubscribe();
    },
  };

  function realFrom(table) {
    return {
      async list({ where = {}, order = null, limit = null } = {}) {
        let q = supabase.from(table).select('*');
        for (const [k, v] of Object.entries(where)) q = q.eq(k, v);
        if (order) {
          const { column, ascending = true } = typeof order === 'string' ? { column: order } : order;
          q = q.order(column, { ascending });
        }
        if (limit) q = q.limit(limit);
        const { data, error } = await q;
        if (error) throw error;
        return data || [];
      },
      async get(id) {
        const { data, error } = await supabase.from(table).select('*').eq('id', id).maybeSingle();
        if (error) throw error;
        return data;
      },
      async insert(row) {
        const { data, error } = await supabase.from(table).insert(row).select().single();
        if (error) throw error;
        return data;
      },
      async update(id, patch) {
        const { data, error } = await supabase.from(table).update(patch).eq('id', id).select().single();
        if (error) throw error;
        return data;
      },
      async delete(id) {
        const { error } = await supabase.from(table).delete().eq('id', id);
        if (error) throw error;
      },
    };
  }

  async function signFragmentUploads(mediaId, contentType) {
    const session = await LeafDB.auth.getSession();
    if (!session) throw new Error('Not signed in');
    const r = await fetch('/api/storage/sign-upload', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session.accessToken },
      body: JSON.stringify({ id: mediaId, contentType }),
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.error || 'sign-upload failed (HTTP ' + r.status + ')');
    }
    return await r.json();
  }

  // ============ INIT ============
  const ready = (async () => {
    if (isReal) {
      try {
        supabase = await loadSupabaseSDK();
        // Subscribe to auth state changes once
        supabase.auth.onAuthStateChange((_event, session) => {
          cachedSession = session;
          listeners.forEach(fn => fn(session ? { user: { id: session.user.id, email: session.user.email, name: session.user.user_metadata?.full_name }, accessToken: session.access_token } : null));
        });
      } catch (e) {
        console.warn('[leaf] Supabase SDK failed to load — falling back to demo mode:', e.message);
        return false;
      }
      return true;
    }
    return false;
  })();

  window.LeafDB = {
    get mode() { return isReal ? 'supabase' : 'demo'; },
    ready,
    auth: isReal ? RealAuth : DemoAuth,
    from: isReal ? realFrom : DemoDB,
    signFragmentUploads,
    // Convenience: get the SDK directly if you need advanced features
    get raw() { return supabase; },
  };
})();
