// First-run onboarding tour. Shows a 4-step overlay walkthrough on the first
// dashboard visit after sign-up. Persists completion to localStorage so it
// only fires once. The user can skip at any point.
(function () {
  if (typeof window === 'undefined') return;

  const KEY = 'leaf-onboarding-tour-done';
  // Only show on the dashboard
  if (!/dashboard\.html$/i.test(location.pathname) && location.pathname !== '/' && !location.pathname.endsWith('/')) {
    return;
  }
  // Already completed or dismissed
  try { if (localStorage.getItem(KEY)) return; } catch {}
  // Honor a fresh-signup signal — the only safe time to show the tour
  // without interrupting returning users.
  let isFreshSignup = false;
  try {
    const s = JSON.parse(localStorage.getItem('leaf-session') || 'null');
    if (s && s.signedUpAt && (Date.now() - new Date(s.signedUpAt).getTime() < 1000 * 60 * 30)) {
      isFreshSignup = true;
    }
  } catch {}
  // For demo / first-load with no session signal, still show once
  if (!isFreshSignup) {
    // Show once even without a fresh-signup marker, so installs without a
    // proper sign-up flow still get the welcome
    try { if (localStorage.getItem('leaf-tour-seen-once')) return; } catch {}
  }

  const STEPS = [
    {
      title: "Welcome to your dashboard",
      body: "This is your home base. Vault health, recent activity, and your check-in countdown all live here. Let's take a quick tour — about a minute.",
      target: '.welcome',
      placement: 'bottom',
    },
    {
      title: "Vault something whenever you're ready",
      body: "Click <strong>Record</strong> in the sidebar to write a letter, drop a video, or assemble a mix. Everything is encrypted on your device before it leaves.",
      target: 'a[href="recorder.html"]',
      placement: 'right',
    },
    {
      title: "Add the people who matter",
      body: "Recipients are who your vault is for. Each one gets a unique, private link when the time comes — never before.",
      target: 'a[href="recipients.html"]',
      placement: 'right',
    },
    {
      title: "The dead-man switch keeps watch",
      body: "Every quarter we'll quietly check in with you. Miss a few in a row, and your trusted verifiers begin the release sequence. You can adjust the cadence anytime.",
      target: '.checkin',
      placement: 'top',
    },
  ];

  let currentStep = 0;
  let overlay, spotlight, popover;

  function injectStyles() {
    if (document.getElementById('leaf-tour-styles')) return;
    const s = document.createElement('style');
    s.id = 'leaf-tour-styles';
    s.textContent = `
      .leaf-tour-overlay {
        position: fixed; inset: 0; z-index: 9500;
        background: rgba(10, 18, 12, 0.55);
        backdrop-filter: blur(2px);
        opacity: 0; pointer-events: none;
        transition: opacity .35s ease;
      }
      .leaf-tour-overlay.on { opacity: 1; pointer-events: auto; }

      .leaf-tour-spotlight {
        position: fixed; z-index: 9501; pointer-events: none;
        border-radius: 14px;
        box-shadow: 0 0 0 9999px rgba(10, 18, 12, 0.55), 0 0 0 4px var(--leaf-bright, #b8d4a8);
        transition: top .4s ease, left .4s ease, width .4s ease, height .4s ease;
      }

      .leaf-tour-popover {
        position: fixed; z-index: 9502;
        max-width: 360px;
        background: var(--paper, #fff);
        border: 1px solid var(--line, #d8d4c5);
        border-radius: 16px;
        box-shadow: 0 18px 50px -10px rgba(28, 43, 34, 0.25);
        padding: 22px 24px 18px;
        font-family: 'Inter', system-ui, sans-serif;
        color: var(--ink, #1c2b22);
        opacity: 0; transform: translateY(8px);
        transition: opacity .3s ease, transform .3s ease, top .4s ease, left .4s ease;
      }
      .leaf-tour-popover.on { opacity: 1; transform: translateY(0); }
      .leaf-tour-popover .ltp-step {
        font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase;
        color: var(--ink-mute, #7d8a82); font-weight: 600; margin-bottom: 10px;
      }
      .leaf-tour-popover h4 {
        font-family: 'Fraunces', serif; font-weight: 500; font-size: 19px;
        margin: 0 0 8px; letter-spacing: -0.01em;
      }
      .leaf-tour-popover p {
        font-size: 14px; color: var(--ink-soft, #4a594f); line-height: 1.55;
        margin: 0 0 18px;
      }
      .leaf-tour-popover p strong { color: var(--ink, #1c2b22); font-weight: 600; }
      .leaf-tour-popover .ltp-actions {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
      }
      .leaf-tour-popover .ltp-dots {
        display: flex; gap: 6px;
      }
      .leaf-tour-popover .ltp-dot {
        width: 6px; height: 6px; border-radius: 50%;
        background: var(--bg-2, #e8e3d4);
        transition: background .2s, width .2s;
      }
      .leaf-tour-popover .ltp-dot.on { background: var(--leaf, #4f6b4f); width: 18px; border-radius: 3px; }
      .leaf-tour-popover .ltp-buttons { display: flex; gap: 6px; }
      .leaf-tour-popover button {
        font: inherit; font-size: 13px; cursor: pointer;
        padding: 7px 14px; border-radius: 999px;
        border: 1px solid var(--line, #d8d4c5);
        background: var(--bg, #fafaf3); color: var(--ink, #1c2b22);
      }
      .leaf-tour-popover button.ltp-primary {
        background: var(--brand-surface, #2f4632);
        color: var(--brand-surface-text, #f1efe3);
        border-color: var(--brand-surface, #2f4632);
        font-weight: 500;
      }
      .leaf-tour-popover button.ltp-primary:hover { background: var(--brand-surface-end, #1a2418); }
      .leaf-tour-popover button:hover:not(.ltp-primary) { background: var(--bg-2, #f0ede0); }
      .leaf-tour-popover .ltp-skip {
        position: absolute; top: 8px; right: 10px;
        background: transparent; border: 0; color: var(--ink-mute, #7d8a82);
        font-size: 12px; cursor: pointer; padding: 4px 8px;
      }
      .leaf-tour-popover .ltp-skip:hover { color: var(--ink, #1c2b22); }

      @media (max-width: 600px) {
        .leaf-tour-popover { left: 16px !important; right: 16px; top: auto !important; bottom: 16px; max-width: none; }
      }
    `;
    document.head.appendChild(s);
  }

  function start() {
    injectStyles();
    // Clear any orphaned elements from a prior run (defensive — finish()'s
    // 350ms remove timeout could overlap with a restart).
    document.querySelectorAll('.leaf-tour-overlay, .leaf-tour-spotlight, .leaf-tour-popover')
      .forEach(el => el.remove());
    overlay = document.createElement('div');
    overlay.className = 'leaf-tour-overlay';
    spotlight = document.createElement('div');
    spotlight.className = 'leaf-tour-spotlight';
    popover = document.createElement('div');
    popover.className = 'leaf-tour-popover';
    document.body.appendChild(overlay);
    document.body.appendChild(spotlight);
    document.body.appendChild(popover);
    requestAnimationFrame(() => { overlay.classList.add('on'); render(); });
    window.addEventListener('resize', renderPosition);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) finish(false); });
    document.addEventListener('keydown', onKey);
  }

  function onKey(e) {
    if (e.key === 'Escape') finish(false);
    else if (e.key === 'ArrowRight' || e.key === 'Enter') next();
    else if (e.key === 'ArrowLeft') prev();
  }

  function render() {
    const step = STEPS[currentStep];
    const dots = STEPS.map((_, i) => `<span class="ltp-dot${i === currentStep ? ' on' : ''}"></span>`).join('');
    const isLast = currentStep === STEPS.length - 1;
    popover.innerHTML = `
      <button class="ltp-skip" aria-label="Skip tour">Skip</button>
      <div class="ltp-step">Step ${currentStep + 1} of ${STEPS.length}</div>
      <h4>${step.title}</h4>
      <p>${step.body}</p>
      <div class="ltp-actions">
        <div class="ltp-dots">${dots}</div>
        <div class="ltp-buttons">
          ${currentStep > 0 ? '<button class="ltp-back">Back</button>' : ''}
          <button class="ltp-primary ltp-next">${isLast ? 'Done' : 'Next'}</button>
        </div>
      </div>
    `;
    popover.querySelector('.ltp-skip').onclick = () => finish(false);
    popover.querySelector('.ltp-next').onclick = next;
    const back = popover.querySelector('.ltp-back');
    if (back) back.onclick = prev;
    requestAnimationFrame(() => { popover.classList.add('on'); renderPosition(); });
  }

  function renderPosition() {
    const step = STEPS[currentStep];
    const target = document.querySelector(step.target);
    if (!target) {
      // No target → center the popover and hide spotlight
      spotlight.style.display = 'none';
      const w = popover.offsetWidth || 360;
      const h = popover.offsetHeight || 200;
      popover.style.top = (window.innerHeight / 2 - h / 2) + 'px';
      popover.style.left = (window.innerWidth / 2 - w / 2) + 'px';
      return;
    }
    spotlight.style.display = 'block';
    const r = target.getBoundingClientRect();
    const pad = 8;
    spotlight.style.top = (r.top - pad) + 'px';
    spotlight.style.left = (r.left - pad) + 'px';
    spotlight.style.width = (r.width + pad * 2) + 'px';
    spotlight.style.height = (r.height + pad * 2) + 'px';
    target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    // Position popover based on placement preference, falling back to fit
    const pop = popover.getBoundingClientRect();
    const pw = pop.width || 360;
    const ph = pop.height || 200;
    const margin = 16;
    let top, left;
    switch (step.placement) {
      case 'right':  top = r.top + r.height / 2 - ph / 2; left = r.right + margin; break;
      case 'left':   top = r.top + r.height / 2 - ph / 2; left = r.left - pw - margin; break;
      case 'top':    top = r.top - ph - margin; left = r.left + r.width / 2 - pw / 2; break;
      case 'bottom':
      default:       top = r.bottom + margin; left = r.left + r.width / 2 - pw / 2; break;
    }
    // Clamp to viewport
    top = Math.max(12, Math.min(top, window.innerHeight - ph - 12));
    left = Math.max(12, Math.min(left, window.innerWidth - pw - 12));
    popover.style.top = top + 'px';
    popover.style.left = left + 'px';
  }

  function next() {
    if (currentStep < STEPS.length - 1) {
      currentStep++; render();
    } else {
      finish(true);
    }
  }
  function prev() { if (currentStep > 0) { currentStep--; render(); } }

  function finish(completed) {
    try { localStorage.setItem(KEY, completed ? 'completed' : 'skipped'); } catch {}
    try { localStorage.setItem('leaf-tour-seen-once', '1'); } catch {}
    window.removeEventListener('resize', renderPosition);
    document.removeEventListener('keydown', onKey);
    overlay.classList.remove('on');
    popover.classList.remove('on');
    setTimeout(() => {
      overlay?.remove();
      spotlight?.remove();
      popover?.remove();
    }, 350);
  }

  // Wait for the dashboard's main content to render before starting
  function ready() {
    // Wait for the welcome banner to appear so step 1 has a real target
    const t0 = Date.now();
    function check() {
      if (document.querySelector('.welcome')) return start();
      if (Date.now() - t0 > 4000) return start(); // give up waiting and start anyway
      setTimeout(check, 120);
    }
    check();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ready);
  } else {
    ready();
  }

  // Public hook so the user can re-open the tour from settings
  window.LeafTour = {
    restart() {
      try {
        localStorage.removeItem(KEY);
        localStorage.removeItem('leaf-tour-seen-once');
      } catch {}
      currentStep = 0;
      ready();
    }
  };
})();
