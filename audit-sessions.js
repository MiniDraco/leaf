// Frontend audit + session glue. Auto-loaded by app-nav.js on every signed-in
// page. Three responsibilities:
//
//   1. On boot, if there's an active Supabase session, touch the sessions
//      row so the trusted-devices panel sees this device. Best-effort — a
//      network failure here must never block the app.
//
//   2. On boot, fire `/api/account/cancel-delete`. If the user had a
//      scheduled purge pending, signing in cancels it (backend writes the
//      audit row + sends the deletion-canceled email).
//
//   3. Expose `window.LeafAudit.log(eventType, detail)` so any page can
//      record a server-side audit entry without manually wiring auth.
(function () {
  if (typeof window === 'undefined') return;

  const DEVICE_ID_KEY = 'leaf-device-id';

  function getDeviceId() {
    let id = '';
    try { id = localStorage.getItem(DEVICE_ID_KEY) || ''; } catch {}
    if (!id) {
      id = 'd_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      try { localStorage.setItem(DEVICE_ID_KEY, id); } catch {}
    }
    return id;
  }

  function detectPlatform() {
    const ua = navigator.userAgent || '';
    let os = 'Unknown';
    if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Linux/i.test(ua)) os = 'Linux';
    let browser = 'Browser';
    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
    return { os, browser };
  }

  // Resolve once we know whether real auth is available
  async function getAuth() {
    if (!window.LeafDB) return null;
    try { await LeafDB.ready; } catch {}
    if (LeafDB.mode !== 'supabase') return null;
    try { return await LeafDB.auth.getSession(); } catch { return null; }
  }

  async function touchSession(auth) {
    if (!auth?.accessToken) return;
    const me = detectPlatform();
    const id = getDeviceId();
    try {
      await fetch('/api/sessions/touch', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.accessToken },
        body: JSON.stringify({
          id,
          deviceName: me.os + ' — ' + me.browser,
          os: me.os,
          browser: me.browser,
        }),
      });
    } catch {}
  }

  async function tryCancelDelete(auth) {
    if (!auth?.accessToken) return;
    try {
      await fetch('/api/account/cancel-delete', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + auth.accessToken },
      });
    } catch {}
  }

  // Public: log an audit event. Falls through silently in demo mode.
  async function logAudit(eventType, detail) {
    try {
      const auth = await getAuth();
      if (!auth?.accessToken) {
        // Demo fallback so settings.html "audit log" view has something
        // local to render.
        try {
          const k = 'leaf-audit-log';
          const list = JSON.parse(localStorage.getItem(k) || '[]');
          list.unshift({ event_type: eventType, detail, recorded_at: new Date().toISOString(), local: true });
          localStorage.setItem(k, JSON.stringify(list.slice(0, 200)));
        } catch {}
        return;
      }
      await fetch('/api/audit/log', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.accessToken },
        body: JSON.stringify({ event_type: eventType, detail }),
      });
    } catch {}
  }

  window.LeafAudit = { log: logAudit, deviceId: getDeviceId };

  // Boot: don't block the page — defer to next tick so the rest of the
  // app initializes first. Poll for window.LeafDB up to 4s in case the
  // supabase-client.js script tag is loaded after this one.
  async function boot() {
    const deadline = Date.now() + 4000;
    while (!window.LeafDB && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 100));
    }
    const auth = await getAuth();
    if (!auth) return;
    await Promise.all([touchSession(auth), tryCancelDelete(auth)]);
  }
  setTimeout(boot, 250);
})();
