(function () {
  const path = location.pathname.split('/').pop() || 'dashboard.html';

  const html = `
    <a class="brand" href="dashboard.html">
      <svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 3c-7 0-13 4-15 11-1 4 1 7 4 7 7 0 11-6 11-13V3Z" />
        <path d="M5 21c4-8 9-12 15-15" />
      </svg>
      leaf
    </a>

    <div class="nav-group">
      <span class="group-label">Vault</span>
      <a class="nav-item ${is('dashboard.html')}" href="dashboard.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>
        Overview
      </a>
      <a class="nav-item ${is('recorder.html')}" href="recorder.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>
        Recorder
      </a>
      <a class="nav-item ${is('vaults.html')}" href="vaults.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2 4 6v6c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6Z"/></svg>
        My vaults
        <span class="badge">7</span>
      </a>
      <a class="nav-item ${is('recipients.html')}" href="recipients.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="7" r="4"/></svg>
        Recipients
      </a>
      <a class="nav-item ${is('schedule.html')}" href="schedule.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
        Schedule
      </a>
    </div>

    <div class="nav-group">
      <span class="group-label">Account</span>
      <a class="nav-item ${is('profile.html')}" href="profile.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="7" r="4"/></svg>
        Profile
      </a>
      <a class="nav-item ${is('settings.html')}" href="settings.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>
        Settings
      </a>
      <a class="nav-item" href="security.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2 4 6v6c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6Z"/><path d="m9 12 2 2 4-4"/></svg>
        Security
      </a>
      <a class="nav-item" href="help.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/></svg>
        Help &amp; FAQ
      </a>
      <a class="nav-item ${is('config.html')}" href="config.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>
        Setup &amp; config
        <span class="badge" id="config-badge" style="display:none;">!</span>
      </a>
      <a class="nav-item" href="index.html">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 3c-7 0-13 4-15 11-1 4 1 7 4 7 7 0 11-6 11-13V3Z"/></svg>
        Marketing site
      </a>
    </div>

    <div class="sb-foot">
      <a class="sb-user" href="settings.html">
        <div class="av" id="sb-av">L</div>
        <div class="who">
          <div id="sb-name">Friend</div>
          <small id="sb-email">you@leaf.vault</small>
        </div>
      </a>
      <button class="btn btn-ghost btn-sm" style="width: 100%; justify-content: center; margin-top: 10px;" onclick="leafLogout()">Sign out</button>
    </div>
  `;

  function is(p) { return path === p ? 'active' : ''; }

  const sb = document.getElementById('sidebar');
  if (sb) sb.innerHTML = html;

  // Corrupted localStorage (third-party-tool tampering, partial writes from
  // a power loss, an extension stomping on the value) would otherwise throw
  // an uncaught SyntaxError here and break the sidebar on every page.
  let s = null;
  try { s = JSON.parse(localStorage.getItem('leaf-session') || 'null'); }
  catch { s = null; }
  if (s) {
    const name = document.getElementById('sb-name');
    const email = document.getElementById('sb-email');
    const av = document.getElementById('sb-av');
    if (name) name.textContent = s.name || 'Friend';
    if (email) email.textContent = s.email || 'you@leaf.vault';
    if (av) {
      const init = (s.name || s.email || 'L').split(/\s|@/)[0].slice(0, 1).toUpperCase();
      av.textContent = init || 'L';
    }
  }

  window.leafLogout = function () {
    localStorage.removeItem('leaf-session');
    window.location.href = 'login.html';
  };

  // Auto-load notifications.js if not already present (so every app page gets the bell)
  if (!document.querySelector('script[src*="notifications.js"]')) {
    const s = document.createElement('script');
    s.src = 'notifications.js'; s.defer = true;
    document.head.appendChild(s);
  }

  // Auto-load tooltips.js so every app page gets the glossary system
  if (!document.querySelector('script[src*="tooltips.js"]')) {
    const s = document.createElement('script');
    s.src = 'tooltips.js'; s.defer = true;
    document.head.appendChild(s);
  }

  // Auto-load theme.js so every app page can switch light/dark/system
  if (!document.querySelector('script[src*="theme.js"]')) {
    const s = document.createElement('script');
    s.src = 'theme.js'; // load synchronously to avoid theme flash
    document.head.appendChild(s);
  }

  // Auto-load shortcuts.js so every app page gets ? for the keyboard panel
  if (!document.querySelector('script[src*="shortcuts.js"]')) {
    const s = document.createElement('script');
    s.src = 'shortcuts.js'; s.defer = true;
    document.head.appendChild(s);
  }

  // Auto-load avatar.js + apply the user's photo to the sidebar avatar
  if (!document.querySelector('script[src*="avatar.js"]')) {
    const s = document.createElement('script');
    s.src = 'avatar.js'; s.defer = true;
    s.onload = () => {
      const sbAv = document.getElementById('sb-av');
      if (sbAv && window.LeafAvatar) {
        const initials = sbAv.textContent;
        sbAv.style.color = 'transparent';
        LeafAvatar.applyTo(sbAv, initials).then(async () => {
          if (!await LeafAvatar.get()) sbAv.style.color = '#fff';
        });
      }
    };
    document.head.appendChild(s);
  }

  // Auto-load pwa-install.js so any app page can offer the native install banner
  if (!document.querySelector('script[src*="pwa-install.js"]')) {
    const s = document.createElement('script');
    s.src = 'pwa-install.js'; s.defer = true;
    document.head.appendChild(s);
  }

  // Auto-load audit-sessions.js so every signed-in page touches its session
  // row and exposes window.LeafAudit for callers
  if (!document.querySelector('script[src*="audit-sessions.js"]')) {
    const s = document.createElement('script');
    s.src = 'audit-sessions.js'; s.defer = true;
    document.head.appendChild(s);
  }

  // Auto-load sentry-stub.js so every signed-in page reports unhandled
  // errors when the operator has configured a Sentry DSN. No-op otherwise.
  if (!document.querySelector('script[src*="sentry-stub.js"]')) {
    const s = document.createElement('script');
    s.src = 'sentry-stub.js'; s.defer = true;
    document.head.appendChild(s);
  }

  // Auto-inject a footer on every app page so legal/help links are always one click away
  if (!document.querySelector('footer.app-foot')) {
    const main = document.querySelector('main.main');
    if (main) {
      const cfg = (() => { try { return JSON.parse(localStorage.getItem('leaf-config') || '{}'); } catch { return {}; } })();
      const brandName = cfg?.brand?.name || 'Leaf';
      const companyName = cfg?.meta?.companyLegalName || 'Leaf Vault Co.';
      const foot = document.createElement('footer');
      foot.className = 'app-foot';
      foot.innerHTML = `
        <span class="legal">© <span data-brand="company">${companyName}</span> — your vault, on your terms</span>
        <div class="links">
          <a href="help.html">Help</a>
          <a href="changelog.html">What's new</a>
          <a href="status.html">Status</a>
          <a href="security.html">Security</a>
          <a href="privacy.html">Privacy</a>
          <a href="terms.html">Terms</a>
        </div>
      `;
      main.appendChild(foot);
    }
  }

  // Show "!" badge on Config link if site hasn't been baked yet
  try {
    const cfg = JSON.parse(localStorage.getItem('leaf-config') || 'null');
    if (!cfg || !cfg.baked) {
      const b = document.getElementById('config-badge');
      if (b) {
        b.style.display = 'inline-block';
        b.style.background = 'var(--amber)';
        b.title = 'Setup not complete';
      }
    }
  } catch {}
})();
