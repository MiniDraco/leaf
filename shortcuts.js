// Keyboard shortcuts overlay.
//
// Press `?` (or `Shift+/`) anywhere outside an input to open a panel listing
// every shortcut on the current page. Auto-loaded on every app page via
// app-nav.js.
//
// Shortcuts are organized by section. The composer's are page-specific and
// only show when /recorder.html is open. Universal ones (search, theme,
// notifications) appear everywhere.

(function () {
  function isPlatformMac() {
    return /Mac|iPhone|iPad/.test(navigator.platform || '');
  }
  const MOD_LABEL = isPlatformMac() ? '⌘' : 'Ctrl';

  const SECTIONS = [
    {
      title: 'Universal',
      shortcuts: [
        { keys: ['?'], desc: 'Open this shortcuts panel' },
        { keys: [MOD_LABEL, 'K'], desc: 'Focus search (vaults page)' },
        { keys: ['Esc'], desc: 'Close any open dialog or modal' },
        { keys: ['G', 'D'], desc: 'Go to Dashboard', mode: 'sequence' },
        { keys: ['G', 'C'], desc: 'Go to Compose', mode: 'sequence' },
        { keys: ['G', 'V'], desc: 'Go to Vaults', mode: 'sequence' },
        { keys: ['G', 'R'], desc: 'Go to Recipients', mode: 'sequence' },
        { keys: ['G', 'S'], desc: 'Go to Schedule', mode: 'sequence' },
        { keys: ['G', '?'], desc: 'Go to Help', mode: 'sequence' },
      ],
    },
    {
      title: 'Composer',
      pageMatch: /recorder\.html/,
      shortcuts: [
        { keys: ['/'], desc: 'Open block-insert menu (in an empty line)' },
        { keys: ['#', 'Space'], desc: 'Convert line to a heading' },
        { keys: ['>', 'Space'], desc: 'Convert line to a quote' },
        { keys: ['-', 'Space'], desc: 'Convert line to a list item' },
        { keys: ['---', 'Space'], desc: 'Insert a divider' },
        { keys: [MOD_LABEL, 'Enter'], desc: 'Encrypt &amp; vault the post' },
        { keys: ['Enter'], desc: 'Split block / new paragraph' },
        { keys: ['Backspace'], desc: 'On empty line — convert back to plain text or delete' },
      ],
    },
    {
      title: 'Vaults',
      pageMatch: /vaults\.html/,
      shortcuts: [
        { keys: [MOD_LABEL, 'K'], desc: 'Focus the search box' },
        { keys: ['Esc'], desc: 'Clear the search' },
      ],
    },
    {
      title: 'Recipient inbox preview',
      pageMatch: /inbox\.html/,
      shortcuts: [
        { keys: ['Enter'], desc: 'Submit passphrase' },
      ],
    },
  ];

  let _open = false;

  function buildPanel() {
    const wrap = document.createElement('div');
    wrap.id = 'leaf-shortcuts-panel';
    const sections = SECTIONS.filter(s => !s.pageMatch || s.pageMatch.test(location.pathname));

    wrap.innerHTML = `
      <div class="lks-card">
        <div class="lks-head">
          <div>
            <h3>Keyboard shortcuts</h3>
            <p>Press <kbd>?</kbd> any time to open this panel.</p>
          </div>
          <button class="lks-close" aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="lks-body">
          ${sections.map(s => `
            <div class="lks-section">
              <h4>${s.title}</h4>
              <div class="lks-list">
                ${s.shortcuts.map(sc => `
                  <div class="lks-row">
                    <span class="lks-keys">${sc.keys.map((k, i) => `<kbd>${escapeHtml(k)}</kbd>${i < sc.keys.length - 1 ? (sc.mode === 'sequence' ? '<span class="sep">then</span>' : '<span class="sep">+</span>') : ''}`).join('')}</span>
                    <span class="lks-desc">${sc.desc}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          `).join('')}
        </div>
        <div class="lks-foot">
          <span>Designed for fast composition. <a href="help.html#keyboard">More in the help center →</a></span>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    document.body.style.overflow = 'hidden';
    wrap.querySelector('.lks-close').addEventListener('click', close);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  }

  function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

  function open() {
    if (_open) return;
    _open = true;
    injectStyle();
    buildPanel();
  }

  function close() {
    const wrap = document.getElementById('leaf-shortcuts-panel');
    if (wrap) wrap.remove();
    document.body.style.overflow = '';
    _open = false;
  }

  function injectStyle() {
    if (document.getElementById('leaf-shortcuts-style')) return;
    const s = document.createElement('style');
    s.id = 'leaf-shortcuts-style';
    s.textContent = `
      #leaf-shortcuts-panel {
        position: fixed; inset: 0; background: rgba(0,0,0,.55); z-index: 2000;
        display: grid; place-items: center; padding: 20px;
        backdrop-filter: blur(6px);
        animation: lksFade .2s ease;
      }
      @keyframes lksFade { from { opacity: 0; } to { opacity: 1; } }
      .lks-card {
        background: var(--paper, #fdfcf7); border-radius: 22px;
        max-width: 640px; width: 100%; max-height: 86vh;
        display: flex; flex-direction: column;
        box-shadow: 0 20px 60px -20px rgba(28,43,34,.35);
      }
      .lks-head {
        padding: 26px 30px 18px; border-bottom: 1px solid var(--line, #d8d4c5);
        display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
      }
      .lks-head h3 { font-family: 'Fraunces', serif; font-weight: 500; font-size: 22px; margin: 0 0 4px; letter-spacing: -0.01em; color: var(--ink, #1c2b22); }
      .lks-head p { color: var(--ink-soft, #4a594f); font-size: 13.5px; margin: 0; }
      .lks-head p kbd { font-size: 11px; padding: 2px 6px; }
      .lks-close {
        width: 32px; height: 32px; border-radius: 50%; border: 1px solid var(--line, #d8d4c5);
        background: transparent; cursor: pointer; display: grid; place-items: center;
        color: var(--ink-soft, #4a594f); flex-shrink: 0;
      }
      .lks-close:hover { background: var(--bg-2, #ecebe2); color: var(--ink, #1c2b22); }
      .lks-body { padding: 18px 30px; overflow-y: auto; flex: 1; }
      .lks-section { margin-bottom: 22px; }
      .lks-section:last-child { margin-bottom: 0; }
      .lks-section h4 {
        font-family: 'Fraunces', serif; font-weight: 500; font-size: 14px;
        letter-spacing: 0.02em; color: var(--ink-soft, #4a594f);
        margin: 0 0 10px; text-transform: uppercase; letter-spacing: 0.1em; font-size: 11.5px; font-weight: 600;
      }
      .lks-list { display: flex; flex-direction: column; }
      .lks-row {
        display: grid; grid-template-columns: 1fr 1.4fr; gap: 18px; align-items: center;
        padding: 8px 0; border-top: 1px solid var(--line-soft, #e5e1d2);
      }
      .lks-row:first-child { border-top: 0; }
      .lks-keys { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
      .lks-keys kbd {
        display: inline-block; padding: 3px 8px; border-radius: 6px;
        background: var(--bg-2, #ecebe2); border: 1px solid var(--line, #d8d4c5);
        border-bottom-width: 2px; font-family: ui-monospace, 'SF Mono', Menlo, monospace;
        font-size: 12px; font-weight: 500; color: var(--ink, #1c2b22); line-height: 1;
        min-width: 22px; text-align: center;
      }
      .lks-keys .sep {
        font-size: 11px; color: var(--ink-mute, #7d8a82); margin: 0 2px;
      }
      .lks-desc {
        color: var(--ink-soft, #4a594f); font-size: 13.5px; line-height: 1.4;
      }
      .lks-foot {
        padding: 14px 30px; border-top: 1px solid var(--line, #d8d4c5);
        font-size: 12.5px; color: var(--ink-mute, #7d8a82);
      }
      .lks-foot a { color: var(--leaf, #4f6b4f); text-decoration: none; }
      .lks-foot a:hover { text-decoration: underline; }

      @media (max-width: 600px) {
        .lks-card { max-height: 92vh; border-radius: 18px; }
        .lks-head, .lks-body, .lks-foot { padding-left: 22px; padding-right: 22px; }
        .lks-row { grid-template-columns: 1fr; gap: 4px; }
      }
    `;
    document.head.appendChild(s);
  }

  // ============ KEY BINDINGS ============
  // We listen for two patterns:
  //   1. `?` → open the overlay (anywhere except inside an input)
  //   2. `g <letter>` → navigate (within 1.2s of pressing g, with no modifiers,
  //      not inside an input) — same convention as GitHub, Linear, etc.
  let _gSequenceTimer = null;

  function isInTextField(target) {
    if (!target) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (target.isContentEditable) return true;
    return false;
  }

  document.addEventListener('keydown', (e) => {
    // Universal: Escape closes the overlay
    if (e.key === 'Escape' && _open) {
      close();
      return;
    }

    if (isInTextField(e.target)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    // ?  →  open overlay
    if (e.key === '?' || (e.shiftKey && e.key === '/')) {
      e.preventDefault();
      _open ? close() : open();
      return;
    }

    // g <letter> →  navigate
    if (e.key === 'g' || e.key === 'G') {
      _gSequenceTimer = setTimeout(() => { _gSequenceTimer = null; }, 1200);
      // Listen once for the next key
      const onSecond = (e2) => {
        document.removeEventListener('keydown', onSecond, true);
        clearTimeout(_gSequenceTimer);
        if (isInTextField(e2.target)) return;
        if (e2.metaKey || e2.ctrlKey || e2.altKey) return;
        const map = {
          'd': 'dashboard.html',
          'c': 'recorder.html',
          'v': 'vaults.html',
          'r': 'recipients.html',
          's': 'schedule.html',
          't': 'settings.html',
          'p': 'profile.html',
          '?': 'help.html',
        };
        const k = e2.key.toLowerCase();
        if (map[k]) {
          e2.preventDefault();
          location.href = map[k];
        }
      };
      document.addEventListener('keydown', onSecond, true);
      // Auto-detach after 1.2s
      setTimeout(() => document.removeEventListener('keydown', onSecond, true), 1200);
    }
  });

  // Cmd/Ctrl+Enter on /recorder.html vaults the post
  document.addEventListener('keydown', (e) => {
    if (!/recorder\.html/.test(location.pathname)) return;
    if (e.key !== 'Enter') return;
    if (!(e.metaKey || e.ctrlKey)) return;
    if (typeof window.vaultPost !== 'function') return;
    e.preventDefault();
    window.vaultPost();
  });

  window.LeafShortcuts = { open, close };
})();
