// Theme controller — light / dark / system, persisted across sessions.
//
// All CSS already uses prefers-color-scheme via @media. This script overrides
// that by setting `data-theme="light|dark"` on <html>, which the loader in
// each page listens for and applies via a tiny CSS override block.
//
// Public surface:
//   LeafTheme.get()       → 'light' | 'dark' | 'system'
//   LeafTheme.set(value)
//   LeafTheme.cycle()     → rotates through system → light → dark → system

(function () {
  const KEY = 'leaf-theme';

  function getStored() { return localStorage.getItem(KEY) || 'system'; }

  function effective() {
    const stored = getStored();
    if (stored === 'light' || stored === 'dark') return stored;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function apply() {
    const stored = getStored();
    const root = document.documentElement;
    if (stored === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', stored);
    }
    // Update theme-color meta if present so iOS chrome matches
    const meta = document.querySelector('meta[name="theme-color"]:not([media])');
    if (meta) {
      meta.content = effective() === 'dark' ? '#181d16' : '#2f4632';
    }
  }

  function set(v) {
    if (!['light', 'dark', 'system'].includes(v)) return;
    localStorage.setItem(KEY, v);
    apply();
    window.dispatchEvent(new CustomEvent('leaf-theme-change', { detail: { theme: v, effective: effective() } }));
  }

  function cycle() {
    const order = ['system', 'light', 'dark'];
    const i = order.indexOf(getStored());
    set(order[(i + 1) % order.length]);
  }

  // Inject a tiny stylesheet that overrides @media (prefers-color-scheme) when
  // data-theme is explicitly set. Must come AFTER any page CSS so it wins.
  function injectOverride() {
    if (document.getElementById('leaf-theme-override')) return;
    const s = document.createElement('style');
    s.id = 'leaf-theme-override';
    // Force-light overrides anything dark-mode does
    s.textContent = `
      html[data-theme="light"] {
        --bg: #f6f4ee !important;
        --bg-2: #ecebe2 !important;
        --bg-3: #e2e0d2 !important;
        --ink: #1c2b22 !important;
        --ink-soft: #4a594f !important;
        --ink-mute: #7d8a82 !important;
        --line: #d8d4c5 !important;
        --line-soft: #e5e1d2 !important;
        --leaf: #4f6b4f !important;
        --leaf-deep: #2f4632 !important;
        --leaf-bright: #7fa07a !important;
        --amber: #b8854a !important;
        --rose: #b8584a !important;
        --paper: #fdfcf7 !important;
        --shadow: 0 1px 0 rgba(28,43,34,.04), 0 14px 40px -20px rgba(28,43,34,.18) !important;
        color-scheme: light;
      }
      html[data-theme="dark"] {
        --bg: #11160f !important;
        --bg-2: #161c14 !important;
        --bg-3: #1d251a !important;
        --ink: #ebe7d8 !important;
        --ink-soft: #b9bdaf !important;
        --ink-mute: #7a8276 !important;
        --line: #2a3127 !important;
        --line-soft: #232a20 !important;
        --leaf: #8aa982 !important;
        --leaf-deep: #b6cca9 !important;
        --leaf-bright: #c8dabc !important;
        --amber: #d6a972 !important;
        --rose: #d68872 !important;
        --paper: #181d16 !important;
        --shadow: 0 1px 0 rgba(0,0,0,.2), 0 18px 40px -20px rgba(0,0,0,.6) !important;
        color-scheme: dark;
      }
    `;
    document.head.appendChild(s);
  }

  // Apply ASAP so there's no flash
  injectOverride();
  apply();

  // Re-apply when system theme changes if we're in 'system' mode
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (getStored() === 'system') apply();
    });
  }

  window.LeafTheme = { get: getStored, effective, set, cycle, apply };
})();
