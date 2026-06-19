// In-app notification bell.
//
// Reads recent unread audit_log entries when in real mode, or shows a
// curated set of "things you might want to know" in demo mode. Renders
// a floating bell button in the top-right of any page that loads it,
// with a popover panel for the list.

(function () {
  const READ_KEY = 'leaf-notifs-read-at';

  function lastReadAt() {
    return new Date(localStorage.getItem(READ_KEY) || 0);
  }
  function markAllRead() {
    localStorage.setItem(READ_KEY, new Date().toISOString());
    refresh();
  }

  // Map audit event types → friendly notification copy
  function notifyFromEvent(e) {
    const map = {
      'recipient.invited':       { title: 'Invitation sent', body: e.detail || 'A recipient was emailed an enrollment link.' },
      'recipient.enrolled':      { title: 'Recipient enrolled', body: (e.detail || 'Now ready to receive vaults.'), kind: 'leaf' },
      'checkin.confirmed':       { title: 'Check-in confirmed', body: e.detail || 'Timer reset.', kind: 'leaf' },
      'checkin.reminder_sent':   { title: 'Check-in reminder sent', body: e.detail || '', kind: 'amber' },
      'state.stasis_began':      { title: 'Account entered Stasis', body: 'A 90-day grace window has started.', kind: 'amber' },
      'state.long_pause':        { title: 'Escalated to long-pause', body: 'Verifiers have been notified.', kind: 'amber' },
      'state.final_notice':      { title: 'Final notice — purge in 90 days', body: 'Recover the account or it will be permanently deleted.', kind: 'rose' },
      'state.purged':            { title: 'Account purged', body: 'All fragments wiped, key destroyed.', kind: 'rose' },
      'release.event':           { title: 'Release event fired', body: e.detail || '', kind: 'rose' },
      'verifier.attest_alive_well': { title: 'A verifier confirmed your status', body: e.detail || '', kind: 'leaf' },
      'verifier.attest_release': { title: 'A verifier authorized a release', body: e.detail || '', kind: 'rose' },
      'auth.recovery_sheet_generated': { title: 'Recovery sheet generated', body: 'Print it and store it somewhere physical.', kind: 'amber' },
      'auth.passphrase_set':     { title: 'Master passphrase set', body: 'Your vault is now cryptographically protected.', kind: 'leaf' },
      'fragment.verified':       { title: 'Fragment reverified', body: e.detail || '', kind: 'leaf' },
    };
    const m = map[e.event_type];
    if (!m) return null;
    return { ...m, recordedAt: e.recorded_at, eventType: e.event_type };
  }

  // Demo notifications (when not baked)
  function demoNotifications() {
    const now = Date.now();
    return [
      { title: 'Welcome to your dashboard', body: 'You can begin recording any time. The first vault is the hardest.', kind: 'leaf', recordedAt: new Date(now - 5 * 60 * 1000).toISOString() },
      { title: 'Configure your switch', body: 'Default cadence is quarterly. Adjust anytime in Settings → Dead Man\'s Switch.', kind: 'amber', recordedAt: new Date(now - 60 * 60 * 1000).toISOString() },
      { title: 'Setup not yet baked', body: 'You\'re running in demo mode. Bake your config to enable real backend services.', kind: 'amber', recordedAt: new Date(now - 24 * 3600 * 1000).toISOString() },
    ];
  }

  function fmtAgo(iso) {
    if (!iso) return '';
    const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h ago';
    const d = Math.floor(h / 24);
    if (d < 7) return d + 'd ago';
    return new Date(iso).toLocaleDateString();
  }

  function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

  let _open = false;
  let _notifs = [];

  function build() {
    if (document.getElementById('leaf-bell')) return;

    const bell = document.createElement('button');
    bell.id = 'leaf-bell';
    bell.setAttribute('aria-label', 'Notifications');
    bell.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
      <span id="leaf-bell-count"></span>
    `;
    document.body.appendChild(bell);

    const panel = document.createElement('div');
    panel.id = 'leaf-notif-panel';
    panel.innerHTML = `
      <div class="lnp-head">
        <h4>Notifications</h4>
        <button id="leaf-notif-mark" type="button">Mark all read</button>
      </div>
      <div id="leaf-notif-list"></div>
      <div class="lnp-foot"><a href="security.html#log">See full audit log →</a></div>
    `;
    document.body.appendChild(panel);

    // Inline styles so this works on any page that loads notifications.js
    const style = document.createElement('style');
    style.textContent = `
      #leaf-bell {
        position: fixed; top: calc(14px + env(safe-area-inset-top, 0)); right: 24px;
        width: 38px; height: 38px; border-radius: 50%; border: 1px solid var(--line, #d8d4c5);
        background: var(--paper, #fdfcf7); cursor: pointer;
        display: grid; place-items: center; color: var(--ink-soft, #4a594f);
        z-index: 60;
        transition: background .15s, transform .15s;
      }
      #leaf-bell:hover { background: var(--bg-2, #ecebe2); transform: translateY(-1px); }
      #leaf-bell-count {
        display: none;
        position: absolute; top: -3px; right: -3px;
        min-width: 16px; height: 16px; padding: 0 4px;
        background: #b8584a; color: #fff;
        border-radius: 999px; font-family: 'Inter', sans-serif; font-size: 10px; font-weight: 600;
        display: grid; place-items: center;
        border: 2px solid var(--bg, #f6f4ee);
      }
      #leaf-bell-count.has { display: grid; }

      #leaf-notif-panel {
        position: fixed; top: calc(60px + env(safe-area-inset-top, 0)); right: 24px;
        width: 360px; max-width: calc(100vw - 32px); max-height: 60vh; overflow-y: auto;
        background: var(--paper, #fdfcf7); border: 1px solid var(--line, #d8d4c5); border-radius: 14px;
        box-shadow: 0 20px 60px -20px rgba(28,43,34,.25);
        z-index: 60;
        display: none;
      }
      #leaf-notif-panel.on { display: block; animation: lnpIn .18s ease; }
      @keyframes lnpIn { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }
      .lnp-head {
        padding: 14px 18px; border-bottom: 1px solid var(--line, #d8d4c5);
        display: flex; align-items: center; justify-content: space-between;
      }
      .lnp-head h4 { font-family: 'Fraunces', serif; font-weight: 500; font-size: 15px; margin: 0; letter-spacing: -0.005em; }
      .lnp-head button {
        background: transparent; border: 0; padding: 0;
        font: inherit; font-size: 12.5px; color: var(--leaf, #4f6b4f); cursor: pointer;
      }
      .lnp-head button:hover { text-decoration: underline; }
      .lnp-row {
        padding: 12px 18px; border-bottom: 1px solid var(--line-soft, #e5e1d2);
        display: grid; grid-template-columns: 8px 1fr; gap: 12px; align-items: flex-start;
        font-size: 13px;
      }
      .lnp-row:last-of-type { border-bottom: 0; }
      .lnp-row .pip {
        width: 8px; height: 8px; border-radius: 50%; background: var(--leaf, #4f6b4f); margin-top: 5px;
      }
      .lnp-row .pip.amber { background: var(--amber, #b8854a); }
      .lnp-row .pip.rose  { background: #b8584a; }
      .lnp-row .what strong { font-family: 'Fraunces', serif; font-weight: 500; font-size: 14px; display: block; margin-bottom: 2px; color: var(--ink, #1c2b22); }
      .lnp-row .what small { display: block; color: var(--ink-mute, #7d8a82); font-size: 11.5px; margin-top: 4px; }
      .lnp-row .what p { margin: 0; color: var(--ink-soft, #4a594f); line-height: 1.45; }
      .lnp-row.unread { background: color-mix(in srgb, var(--leaf-bright, #7fa07a) 6%, transparent); }
      .lnp-empty { padding: 36px 18px; text-align: center; color: var(--ink-mute, #7d8a82); font-size: 13.5px; }
      .lnp-foot {
        padding: 12px 18px; border-top: 1px solid var(--line, #d8d4c5);
        text-align: center;
      }
      .lnp-foot a { font-size: 12.5px; color: var(--leaf, #4f6b4f); text-decoration: none; }

      @media (max-width: 480px) {
        #leaf-notif-panel { right: 8px; left: 8px; width: auto; }
        #leaf-bell { right: 16px; }
      }
    `;
    document.head.appendChild(style);

    bell.addEventListener('click', toggle);
    document.getElementById('leaf-notif-mark').addEventListener('click', markAllRead);
    document.addEventListener('click', (e) => {
      if (_open && !panel.contains(e.target) && e.target !== bell && !bell.contains(e.target)) close();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  }

  function open() { _open = true; document.getElementById('leaf-notif-panel').classList.add('on'); refresh(); }
  function close() { _open = false; document.getElementById('leaf-notif-panel').classList.remove('on'); }
  function toggle() { _open ? close() : open(); }

  async function refresh() {
    const list = document.getElementById('leaf-notif-list');
    if (!list) return;
    _notifs = await load();
    if (!_notifs.length) {
      list.innerHTML = '<div class="lnp-empty">Nothing new. We\'re quiet on purpose.</div>';
      updateBadge(0);
      return;
    }
    const lr = lastReadAt();
    const unread = _notifs.filter(n => new Date(n.recordedAt) > lr).length;
    updateBadge(unread);
    list.innerHTML = _notifs.map(n => `
      <div class="lnp-row ${new Date(n.recordedAt) > lr ? 'unread' : ''}">
        <span class="pip ${n.kind || ''}"></span>
        <div class="what"><strong>${escapeHtml(n.title)}</strong><p>${escapeHtml(n.body)}</p><small>${fmtAgo(n.recordedAt)}</small></div>
      </div>
    `).join('');
  }

  function updateBadge(count) {
    const b = document.getElementById('leaf-bell-count');
    if (!b) return;
    if (count > 0) {
      b.textContent = count > 9 ? '9+' : String(count);
      b.classList.add('has');
    } else {
      b.classList.remove('has');
    }
  }

  async function load() {
    if (window.LeafDB && LeafDB.mode === 'supabase') {
      try {
        const session = await LeafDB.auth.getSession();
        if (!session) return demoNotifications();
        const rows = await LeafDB.from('audit_log').list({
          where: { account_id: session.user.id },
          order: { column: 'recorded_at', ascending: false },
          limit: 12,
        });
        return rows.map(notifyFromEvent).filter(Boolean);
      } catch {
        return demoNotifications();
      }
    }
    return demoNotifications();
  }

  // Boot — only build the bell on signed-in pages (heuristic: there's a sidebar)
  function boot() {
    if (document.getElementById('sidebar') || document.body.classList.contains('admin-shell')) {
      build();
      refresh();
      setInterval(refresh, 60_000);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.LeafNotifications = { open, close, refresh, markAllRead };
})();
