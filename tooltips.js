// Contextual tooltip system.
//
// Two ways to use:
//
//   1. Inline glossary terms — auto-detect special words and add a tap-friendly
//      "?" badge after them. Glossary lives below in TERMS.
//      Mark up: just write the term in your HTML — `<span class="leaf-term">Stasis</span>`
//      or use a data attribute: `<span data-explain>cold key</span>`
//
//   2. Custom one-off tooltips:
//      `<span data-tip="Plain-language explanation goes here">Anything</span>`
//
// Pure vanilla, ~3KB, no deps. Loaded on every app page via app-nav.js.

(function () {
  // Glossary: term → plain-English definition. Match is case-insensitive,
  // whole-word, and fires on both .leaf-term spans and free-text auto-detect
  // (only inside elements tagged `data-glossary`).
  const TERMS = {
    'stasis': 'A 90-day grace period that begins when you miss check-ins. Nothing is released or deleted during Stasis — it just gives us time to find you.',
    'stasis clause': 'The full policy governing what happens between a missed check-in and any irreversible action. Minimum 15 months total.',
    'cold key': 'The decryption key for your vault, kept on hardware that\'s never connected to the internet. Retrieved manually only after a verified release.',
    'cold-key': 'The decryption key for your vault, kept on hardware that\'s never connected to the internet. Retrieved manually only after a verified release.',
    'fragment': 'One of three encrypted pieces your vault is split into. Each fragment lives on a different storage node and reveals nothing on its own.',
    'fragments': 'Three encrypted pieces your vault is split into. Each lives on a different storage node and reveals nothing on its own.',
    'shamir': 'A cryptographic technique that splits a secret (your encryption key) into N pieces such that you need M of them to reconstruct it. We use 3-of-3.',
    'shamir secret sharing': 'A cryptographic technique that splits your encryption key into 3 pieces such that all 3 are required to reconstruct it.',
    'verifier': 'A person you\'ve named who can independently confirm your status if check-ins lapse. We require 2-of-3 verifiers to authorize any release.',
    'verifiers': 'People you\'ve named who can independently confirm your status if check-ins lapse. We require 2-of-3 to authorize any release.',
    'dead man\'s switch': 'The system that releases your vault on a verified trigger — missed check-ins, billing lapse, or an in-memoriam signal. Configurable cadence.',
    'dead-man\'s switch': 'The system that releases your vault on a verified trigger — missed check-ins, billing lapse, or an in-memoriam signal.',
    'master passphrase': 'The phrase you choose that derives your encryption key. We never see it. Lose it without a recovery sheet and your vault is unrecoverable.',
    'recovery sheet': 'A printed 24-word phrase generated on your device. The only way to recover access if you forget your master passphrase.',
    'envelope encryption': 'Encrypting a content key with another key so the same content can be made readable to multiple recipients without re-encrypting the content itself.',
    'pbkdf2': 'A "key stretching" function that turns a passphrase into an encryption key by hashing it 600,000 times. Makes brute-force attacks computationally expensive.',
    'aes-gcm': 'The encryption algorithm we use — AES with 256-bit keys, in GCM mode. Standard, fast, and authenticated (so tampering is detectable).',
    'webauthn': 'The standard for passkeys — biometric-bound credentials that replace passwords. Phishing-resistant by design.',
    'passkey': 'A biometric-bound credential (Touch ID / Face ID / Windows Hello) that signs in or authorizes actions without typing a password.',
    'rls': 'Row-Level Security in Postgres — a rule that says "this user can only read their own rows." Enforced by the database, not the app.',
    'attestation': 'A periodic, signed proof that your vault still exists and is intact. Published quarterly to a public ledger anyone can verify.',
    'on-trigger': 'The default release rule — your vault releases when (and only when) the dead man\'s switch fires. No scheduled date.',
    'on trigger': 'The default release rule — your vault releases when (and only when) the dead man\'s switch fires. No scheduled date.',
    'sentinel': 'The middle delivery tier — a printed letter on archival paper with a QR code that opens the rest of the vault.',
    'sarcophagus': 'The premium delivery tier — a hardware-encrypted USB drive delivered by registered courier with the full reconstructed archive.',
    'ghost': 'The basic delivery tier — a digital link delivered by email or SMS to a one-time decryption portal.',
    'quorum': 'The minimum number of agreeing parties needed to authorize an action. We use 2-of-3 verifiers and 5-of-7 council members.',
  };

  // Build a single regex matching all terms (longest-first to handle multi-word)
  const sortedKeys = Object.keys(TERMS).sort((a, b) => b.length - a.length);
  const TERMS_REGEX = new RegExp(
    '\\b(' + sortedKeys.map(k => k.replace(/[-/\\^$*+?.()|[\]{}']/g, '\\$&')).join('|') + ')\\b',
    'gi'
  );

  function lookup(term) {
    return TERMS[term.toLowerCase()] || null;
  }

  // ============ TOOLTIP RENDERING ============
  let _tipEl = null;
  function getTipEl() {
    if (_tipEl) return _tipEl;
    _tipEl = document.createElement('div');
    _tipEl.id = 'leaf-tip';
    document.body.appendChild(_tipEl);
    return _tipEl;
  }

  function showTip(target, text) {
    const tip = getTipEl();
    tip.textContent = text;
    tip.classList.add('on');
    // Position above target by default; flip below if clipped
    const r = target.getBoundingClientRect();
    const tipR = tip.getBoundingClientRect();
    let top = r.top + window.scrollY - tipR.height - 10;
    let left = r.left + window.scrollX + (r.width / 2) - (tipR.width / 2);
    if (top < window.scrollY + 12) {
      top = r.bottom + window.scrollY + 10;
      tip.classList.add('below');
    } else {
      tip.classList.remove('below');
    }
    if (left < 12) left = 12;
    if (left + tipR.width > window.innerWidth - 12) left = window.innerWidth - tipR.width - 12;
    tip.style.top = top + 'px';
    tip.style.left = left + 'px';
  }
  function hideTip() {
    if (_tipEl) _tipEl.classList.remove('on');
  }

  // ============ STYLES ============
  function injectStyle() {
    if (document.getElementById('leaf-tip-style')) return;
    const s = document.createElement('style');
    s.id = 'leaf-tip-style';
    s.textContent = `
      #leaf-tip {
        position: absolute; z-index: 9999;
        max-width: 280px; padding: 10px 14px;
        background: var(--ink, #1c2b22); color: var(--bg, #f6f4ee);
        border-radius: 10px; font-size: 12.5px; line-height: 1.5;
        font-family: 'Inter', system-ui, sans-serif; font-weight: 400;
        box-shadow: 0 8px 28px -10px rgba(0,0,0,.4);
        pointer-events: none;
        opacity: 0; transform: translateY(2px);
        transition: opacity .14s ease, transform .14s ease;
      }
      #leaf-tip.on { opacity: 1; transform: translateY(0); pointer-events: auto; }
      #leaf-tip::before {
        content: ""; position: absolute; bottom: -6px; left: 50%; transform: translateX(-50%);
        width: 0; height: 0; border: 6px solid transparent; border-bottom: 0;
        border-top-color: var(--ink, #1c2b22);
      }
      #leaf-tip.below::before {
        bottom: auto; top: -6px;
        border-top: 0; border-bottom: 6px solid var(--ink, #1c2b22); border-top-color: transparent;
      }

      .leaf-term-mark {
        display: inline-flex; align-items: center; justify-content: center;
        width: 14px; height: 14px; margin: 0 1px 0 3px;
        border-radius: 50%; border: 1px solid currentColor;
        font-size: 9px; font-weight: 600; opacity: 0.4;
        cursor: help; vertical-align: 1px; line-height: 1;
        transition: opacity .15s, background .15s;
        font-family: 'Inter', system-ui, sans-serif;
        background: transparent;
      }
      .leaf-term-mark:hover { opacity: 1; background: currentColor; color: var(--bg, #f6f4ee); }
      .leaf-term-mark:focus-visible {
        outline: 2px solid var(--leaf, #4f6b4f); outline-offset: 2px; opacity: 1;
      }
    `;
    document.head.appendChild(s);
  }

  // ============ AUTO-DETECT GLOSSARY TERMS ============
  // Walks elements tagged with `data-glossary`, finds matching terms in their
  // text, and inserts a "?" badge after each. Skips inputs, code blocks, etc.
  function annotate(root = document.body) {
    const targets = root.querySelectorAll('[data-glossary]');
    targets.forEach(el => annotateOne(el));
  }
  function annotateOne(el) {
    if (el.dataset.glossaryDone === '1') return;
    el.dataset.glossaryDone = '1';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.textContent.trim()) return NodeFilter.FILTER_REJECT;
        const p = n.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        const tag = p.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'CODE' || tag === 'PRE') return NodeFilter.FILTER_REJECT;
        if (p.closest('a, button, input, textarea, select, .leaf-term-mark')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    let n; while ((n = walker.nextNode())) nodes.push(n);

    const seen = new Set(); // only mark first occurrence per element
    nodes.forEach(textNode => {
      const text = textNode.textContent;
      TERMS_REGEX.lastIndex = 0;
      const matches = [...text.matchAll(TERMS_REGEX)];
      if (!matches.length) return;
      const fragment = document.createDocumentFragment();
      let lastIdx = 0;
      for (const m of matches) {
        const term = m[1].toLowerCase();
        if (seen.has(term)) continue;
        seen.add(term);
        fragment.appendChild(document.createTextNode(text.slice(lastIdx, m.index + m[0].length)));
        const mark = document.createElement('button');
        mark.type = 'button';
        mark.className = 'leaf-term-mark';
        mark.textContent = '?';
        mark.setAttribute('aria-label', 'Explain: ' + m[0]);
        mark.dataset.tip = lookup(term);
        fragment.appendChild(mark);
        lastIdx = m.index + m[0].length;
      }
      if (lastIdx < text.length) fragment.appendChild(document.createTextNode(text.slice(lastIdx)));
      if (lastIdx > 0) textNode.parentNode.replaceChild(fragment, textNode);
    });
  }

  // ============ EVENT BINDING ============
  function bindEvents() {
    document.addEventListener('mouseover', (e) => {
      const t = e.target.closest('[data-tip]');
      if (t) showTip(t, t.dataset.tip);
    });
    document.addEventListener('mouseout', (e) => {
      const t = e.target.closest('[data-tip]');
      if (t) hideTip();
    });
    document.addEventListener('focusin', (e) => {
      const t = e.target.closest('[data-tip]');
      if (t) showTip(t, t.dataset.tip);
    });
    document.addEventListener('focusout', () => hideTip());
    document.addEventListener('click', (e) => {
      const t = e.target.closest('.leaf-term-mark');
      if (t) {
        e.preventDefault();
        e.stopPropagation();
        showTip(t, t.dataset.tip);
        // On touch devices, hide on next tap outside
        const dismiss = (ev) => {
          if (!ev.target.closest('.leaf-term-mark')) {
            hideTip();
            document.removeEventListener('click', dismiss, true);
          }
        };
        setTimeout(() => document.addEventListener('click', dismiss, true), 50);
      }
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
  }

  // ============ BOOT ============
  function boot() {
    injectStyle();
    bindEvents();
    annotate();
    // Re-annotate on any DOM change (e.g. dynamically rendered content)
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        m.addedNodes.forEach(n => {
          if (n.nodeType === 1) {
            if (n.matches?.('[data-glossary]')) annotateOne(n);
            else n.querySelectorAll?.('[data-glossary]').forEach(el => annotateOne(el));
          }
        });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.LeafTooltips = { lookup, annotate, showTip, hideTip, TERMS };
})();
