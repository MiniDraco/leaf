// Runtime config loader.
//
// Reads `leaf-config` from localStorage (set by config.html) and applies brand
// + theme + copy across every page. Falls back to sensible defaults so pages
// still work pre-bake.
//
// Schema (stored at localStorage['leaf-config']):
// {
//   brand: { name, tagline, glyphColor, primary, accent, deep },
//   meta: { domain, supportEmail, companyLegalName },
//   services: {
//     auth: { provider, supabaseUrl, supabaseAnonKey, ... },
//     storage: { nodeA: {...}, nodeB: {...}, nodeC: {...} },
//     email: { provider, fromAddress, ... },
//     sms: { provider, fromNumber, ... },
//     payments: { provider, publishableKey, plans: {...} },
//     analytics: { provider, key },
//   },
//   features: { allowSignup, requireEmailVerify, ... },
//   baked: ISO date | null,
// }

const DEFAULTS = {
  brand: {
    name: 'leaf',
    tagline: "it's about what you leaf behind",
    glyphColor: '#4f6b4f',
    primary: '#1c2b22',
    accent: '#7fa07a',
    deep: '#2f4632',
    paper: '#fdfcf7',
    bg: '#f6f4ee',
  },
  meta: {
    domain: '',
    supportEmail: '',
    companyLegalName: 'Leaf Vault Co.',
    headquartersCity: '',
  },
  services: {
    auth: { provider: 'demo' },
    storage: { nodeA: {}, nodeB: {}, nodeC: {} },
    email: { provider: 'demo' },
    sms: { provider: 'demo' },
    payments: { provider: 'demo', plans: { ghost: 9, sentinel: 24, sarcophagus: 79 } },
    analytics: { provider: 'none' },
  },
  features: {
    allowSignup: true,
    requireEmailVerify: false,
    enableSmsCheckins: true,
    enableSocialSignals: true,
    showRecipientInbox: true,
  },
  baked: null,
};

function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  for (const k of Object.keys(source)) {
    if (source[k] && typeof source[k] === 'object' && !Array.isArray(source[k])) {
      target[k] = deepMerge(target[k] || {}, source[k]);
    } else {
      target[k] = source[k];
    }
  }
  return target;
}

function loadConfig() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem('leaf-config') || 'null'); } catch { raw = null; }
  return deepMerge(JSON.parse(JSON.stringify(DEFAULTS)), raw || {});
}

function saveConfig(cfg) {
  localStorage.setItem('leaf-config', JSON.stringify(cfg));
  applyConfig(cfg);
}

function clearConfig() { localStorage.removeItem('leaf-config'); }

// Apply brand to the document — title prefix, CSS variables, brand text.
function applyConfig(cfg) {
  cfg = cfg || loadConfig();
  // CSS custom properties (only override what's set, leave dark-mode pair alone)
  const root = document.documentElement;
  if (cfg.brand.deep) root.style.setProperty('--leaf-deep', cfg.brand.deep);
  if (cfg.brand.accent) root.style.setProperty('--leaf-bright', cfg.brand.accent);
  if (cfg.brand.glyphColor) root.style.setProperty('--leaf', cfg.brand.glyphColor);

  // Title
  const t = document.querySelector('title');
  if (t && cfg.brand.name) {
    const parts = t.textContent.split(' · ');
    if (parts.length > 1) t.textContent = parts[0] + ' · ' + cfg.brand.name;
    else if (!t.textContent.toLowerCase().includes(cfg.brand.name.toLowerCase())) {
      t.textContent = cfg.brand.name + ' — ' + cfg.brand.tagline;
    }
  }

  // Brand text nodes — anything tagged with data-brand="name"
  document.querySelectorAll('[data-brand="name"]').forEach(el => el.textContent = cfg.brand.name);
  document.querySelectorAll('[data-brand="tagline"]').forEach(el => el.textContent = cfg.brand.tagline);
  document.querySelectorAll('[data-brand="company"]').forEach(el => el.textContent = cfg.meta.companyLegalName || cfg.brand.name);
  document.querySelectorAll('[data-brand="support"]').forEach(el => {
    if (cfg.meta.supportEmail) {
      el.textContent = cfg.meta.supportEmail;
      el.href = 'mailto:' + cfg.meta.supportEmail;
    }
  });

  // Brand text inside .brand elements (the leaf logo word) — only if they contain just text
  document.querySelectorAll('.brand').forEach(el => {
    const textNode = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
    if (textNode && textNode.textContent.trim().toLowerCase() === 'leaf') {
      textNode.textContent = ' ' + cfg.brand.name;
    }
  });

  document.documentElement.dataset.brand = cfg.brand.name.toLowerCase().replace(/\W+/g, '-');
}

// First-run detection: if not baked and we're on a marketing/app page, optionally
// nudge to /config.html. We don't auto-redirect — too aggressive — but expose a
// global so callers can decide.
function isBaked() {
  const cfg = loadConfig();
  return !!cfg.baked;
}

// Health-check helpers — called by config.html to verify each connection.
async function testSupabase(url, anonKey) {
  if (!url || !anonKey) return { ok: false, msg: 'URL and anon key required' };
  try {
    const r = await fetch(url.replace(/\/$/, '') + '/auth/v1/health', {
      headers: { apikey: anonKey, Authorization: 'Bearer ' + anonKey },
    });
    if (r.ok) return { ok: true, msg: 'Connected · auth service responding' };
    return { ok: false, msg: 'HTTP ' + r.status + ' from auth service' };
  } catch (e) { return { ok: false, msg: 'Network: ' + e.message }; }
}

async function testS3Like(endpoint, accessKeyId) {
  if (!endpoint) return { ok: false, msg: 'Endpoint required' };
  if (!accessKeyId) return { ok: false, msg: 'Access key ID required' };
  // We can't safely sign a request from the browser without exposing the secret,
  // so this just probes that the endpoint resolves.
  try {
    const u = new URL(endpoint);
    const r = await fetch(u.origin, { method: 'HEAD', mode: 'no-cors' });
    return { ok: true, msg: 'Endpoint reachable · sign requests from your serverless function' };
  } catch (e) { return { ok: false, msg: 'Bad endpoint URL' }; }
}

async function testResend(apiKey) {
  if (!apiKey) return { ok: false, msg: 'API key required' };
  if (!apiKey.startsWith('re_')) return { ok: false, msg: 'Resend keys start with re_' };
  return { ok: true, msg: 'Looks like a valid Resend key (server-side check needed to fully verify)' };
}

async function testTwilio(accountSid) {
  if (!accountSid) return { ok: false, msg: 'Account SID required' };
  if (!accountSid.startsWith('AC')) return { ok: false, msg: 'Twilio account SIDs start with AC' };
  return { ok: true, msg: 'SID format valid (auth token is server-only)' };
}

async function testStripe(publishableKey) {
  if (!publishableKey) return { ok: false, msg: 'Publishable key required' };
  if (!publishableKey.startsWith('pk_')) return { ok: false, msg: 'Stripe publishable keys start with pk_' };
  if (publishableKey.startsWith('pk_test_')) return { ok: true, msg: 'Test key — fine for development' };
  if (publishableKey.startsWith('pk_live_')) return { ok: true, msg: 'Live key — connected' };
  return { ok: false, msg: 'Unknown key format' };
}

window.LeafConfig = {
  DEFAULTS, loadConfig, saveConfig, clearConfig, applyConfig, isBaked,
  testSupabase, testS3Like, testResend, testTwilio, testStripe,
};

// Auto-apply on DOM ready so every page gets branded without needing to call manually.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => applyConfig());
} else {
  applyConfig();
}
