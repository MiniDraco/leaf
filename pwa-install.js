// PWA install prompt — discreet bottom-right banner that appears the second
// time a user visits in a session, after the browser has fired
// `beforeinstallprompt`. Stays hidden if already installed, dismissed for 30
// days, or running standalone. Click "Install" to show the native dialog;
// "Maybe later" to dismiss for 30 days.
(function () {
  if (typeof window === 'undefined') return;

  const STORAGE_KEY = 'leaf-install-dismissed-until';

  // Already running as installed PWA — never prompt
  if (window.matchMedia?.('(display-mode: standalone)').matches) return;
  if (window.navigator.standalone === true) return; // iOS Safari

  // Honor a previous dismissal
  try {
    const until = parseInt(localStorage.getItem(STORAGE_KEY) || '0', 10);
    if (until && Date.now() < until) return;
  } catch {}

  let deferred = null;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    // Wait a beat so we're not the first thing the user sees
    setTimeout(showBanner, 4000);
  });

  // Hide the banner if the install completes elsewhere (e.g. via the
  // address-bar install icon)
  window.addEventListener('appinstalled', () => {
    const el = document.getElementById('leaf-install-banner');
    el?.remove();
    deferred = null;
  });

  function showBanner() {
    if (!deferred) return;
    if (document.getElementById('leaf-install-banner')) return;

    injectStyles();
    const el = document.createElement('div');
    el.id = 'leaf-install-banner';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Install Leaf as an app');
    el.innerHTML = `
      <button class="lib-close" aria-label="Dismiss" title="Maybe later">×</button>
      <div class="lib-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <path d="M12 2 4 6v6c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6Z"/>
        </svg>
      </div>
      <div class="lib-body">
        <strong>Install Leaf</strong>
        <span>Open faster, work offline, and get notified when it matters.</span>
      </div>
      <div class="lib-actions">
        <button class="lib-later">Maybe later</button>
        <button class="lib-install">Install</button>
      </div>
    `;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('on'));

    el.querySelector('.lib-install').addEventListener('click', async () => {
      try {
        deferred.prompt();
        const { outcome } = await deferred.userChoice;
        if (outcome === 'dismissed') dismiss(7);
      } catch {}
      deferred = null;
      el.remove();
    });
    el.querySelector('.lib-later').addEventListener('click', () => {
      dismiss(30);
      el.classList.remove('on');
      setTimeout(() => el.remove(), 200);
    });
    el.querySelector('.lib-close').addEventListener('click', () => {
      dismiss(30);
      el.classList.remove('on');
      setTimeout(() => el.remove(), 200);
    });
  }

  function dismiss(days) {
    try {
      localStorage.setItem(STORAGE_KEY, String(Date.now() + days * 86400000));
    } catch {}
  }

  function injectStyles() {
    if (document.getElementById('leaf-install-styles')) return;
    const s = document.createElement('style');
    s.id = 'leaf-install-styles';
    s.textContent = `
      #leaf-install-banner {
        position: fixed; right: 24px; bottom: 24px; z-index: 9000;
        max-width: 380px;
        background: var(--paper, #fff);
        border: 1px solid var(--line, #d8d4c5); border-radius: 16px;
        box-shadow: 0 12px 40px -8px rgba(28, 43, 34, 0.18), 0 4px 12px -2px rgba(28, 43, 34, 0.08);
        padding: 16px 18px 14px 56px;
        font-family: 'Inter', system-ui, sans-serif;
        color: var(--ink, #1c2b22);
        opacity: 0; transform: translateY(12px);
        transition: opacity .25s ease, transform .25s ease;
      }
      #leaf-install-banner.on { opacity: 1; transform: translateY(0); }
      @media (max-width: 540px) {
        #leaf-install-banner { left: 16px; right: 16px; bottom: 16px; max-width: none; padding-left: 56px; }
      }
      #leaf-install-banner .lib-icon {
        position: absolute; left: 14px; top: 14px;
        width: 32px; height: 32px; border-radius: 9px;
        background: var(--brand-surface, #2f4632); color: var(--brand-surface-text, #f1efe3);
        display: grid; place-items: center;
      }
      #leaf-install-banner .lib-icon svg { width: 16px; height: 16px; }
      #leaf-install-banner .lib-body { display: block; margin-bottom: 12px; }
      #leaf-install-banner .lib-body strong { display: block; font-family: 'Fraunces', serif; font-weight: 500; font-size: 15px; margin-bottom: 2px; }
      #leaf-install-banner .lib-body span { font-size: 13px; color: var(--ink-soft, #4a594f); line-height: 1.45; }
      #leaf-install-banner .lib-actions { display: flex; gap: 8px; justify-content: flex-end; }
      #leaf-install-banner .lib-later, #leaf-install-banner .lib-install {
        font: inherit; font-size: 13px; cursor: pointer;
        padding: 8px 14px; border-radius: 999px;
        border: 1px solid var(--line, #d8d4c5); background: var(--bg, #fafaf3); color: var(--ink, #1c2b22);
      }
      #leaf-install-banner .lib-install {
        background: var(--brand-surface, #2f4632);
        color: var(--brand-surface-text, #f1efe3);
        border-color: var(--brand-surface, #2f4632);
        font-weight: 500;
      }
      #leaf-install-banner .lib-install:hover { background: var(--brand-surface-end, #1a2418); }
      #leaf-install-banner .lib-later:hover { background: var(--bg-2, #f0ede0); }
      #leaf-install-banner .lib-close {
        position: absolute; right: 8px; top: 8px;
        width: 24px; height: 24px; border-radius: 6px; cursor: pointer;
        background: transparent; border: 0; color: var(--ink-mute, #7d8a82);
        font-size: 18px; line-height: 1; padding: 0;
      }
      #leaf-install-banner .lib-close:hover { background: var(--bg-2, #f0ede0); color: var(--ink, #1c2b22); }
    `;
    document.head.appendChild(s);
  }
})();
