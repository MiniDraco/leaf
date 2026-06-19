// Minimal GDPR-friendly cookie consent banner.
// We only ever set strictly-necessary cookies, but EU law still requires we say so.
// Once acknowledged, the choice is remembered for a year.

(function () {
  const KEY = 'leaf-cookie-choice';
  const TTL_DAYS = 365;

  function getChoice() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!raw) return null;
      if (raw.at && Date.now() - raw.at > TTL_DAYS * 86400000) return null;
      return raw;
    } catch { return null; }
  }
  function setChoice(c) {
    localStorage.setItem(KEY, JSON.stringify({ ...c, at: Date.now() }));
    window.dispatchEvent(new CustomEvent('leaf-cookie-choice', { detail: c }));
  }

  function mount() {
    if (getChoice()) return;
    const cfg = (window.LeafConfig?.loadConfig() || {});
    const brandName = cfg.brand?.name || 'Leaf';

    const el = document.createElement('div');
    el.className = 'cookie-banner show';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Cookie preferences');
    el.innerHTML = `
      <p>${brandName} uses only strictly-necessary cookies — for keeping you signed in and remembering your settings. We don't run ads or analytics by default. <a href="privacy.html">Read our privacy policy</a>.</p>
      <div class="acts">
        <button class="secondary" id="cookie-customize">Customize</button>
        <button id="cookie-accept">Got it</button>
      </div>
    `;
    document.body.appendChild(el);

    el.querySelector('#cookie-accept').addEventListener('click', () => {
      setChoice({ necessary: true, analytics: false, marketing: false });
      el.remove();
    });
    el.querySelector('#cookie-customize').addEventListener('click', () => {
      // For now, customize = same as accept (we don't set extra cookies).
      // In production this opens a granular preference modal.
      window.location.href = 'privacy.html#cookies';
    });
  }

  // Mount once page is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }

  window.LeafCookies = { getChoice, setChoice };
})();
