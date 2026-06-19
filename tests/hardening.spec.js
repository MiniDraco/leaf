// Round 9 — frontend hardening tests.
//
// Static checks targeting the bugs Round 9 fixed:
//   - vault-crypto.js + recipient-crypto.js: chunked bytes→base64
//     (stack overflow on long posts)
//   - inbox.html: allowlist sanitizer for sender-authored block HTML
//   - admin.html: every users_list field is escaped (template safe before
//     /api/admin/stats wires it to live data)
//   - service-worker.js: Promise.allSettled shell-cache install + same-
//     origin URL gate on notification clicks

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
function readFile(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

test.describe('Base64 conversion is chunk-safe (Round 9)', () => {
  test('vault-crypto.js never spreads a Uint8Array into String.fromCharCode', () => {
    const js = readFile('vault-crypto.js');
    // The buggy form is `btoa(String.fromCharCode(...b))`. Spread on a Uint8Array
    // larger than ~125K args throws "Maximum call stack size exceeded".
    expect(js).not.toMatch(/btoa\(String\.fromCharCode\(\.\.\.[\w.]+\)\)/);
    // Chunked helper present + reused by both _b2b64 and bytesToB64
    expect(js).toMatch(/_bytesToB64Chunked/);
    expect(js).toMatch(/0x8000/);
  });

  test('recipient-crypto.js b2b64 is chunked', () => {
    const js = readFile('recipient-crypto.js');
    expect(js).not.toMatch(/btoa\(String\.fromCharCode\(\.\.\.[\w()]+\)\)/);
    expect(js).toMatch(/String\.fromCharCode\.apply\(null/);
    expect(js).toMatch(/0x8000/);
  });
});

test.describe('inbox.html sanitizes sender-authored HTML (Round 9)', () => {
  test('sanitizeAuthoredHtml is defined and used in block rendering', () => {
    const html = readFile('inbox.html');
    expect(html).toMatch(/function sanitizeAuthoredHtml/);
    expect(html).toMatch(/safe = sanitizeAuthoredHtml\(item\.html\)/);
  });

  test('allowlist covers safe tags only; disallows script/iframe/etc.', () => {
    const html = readFile('inbox.html');
    // Find the tag allowlist literal
    const m = html.match(/SAN_TAGS\s*=\s*new Set\(\[([^\]]+)\]\)/);
    expect(m, 'SAN_TAGS literal missing').toBeTruthy();
    const tags = m[1].toLowerCase();
    // Must NOT include any of these
    for (const bad of ['script', 'iframe', 'object', 'embed', 'form', 'input', 'meta', 'link']) {
      expect(tags, `SAN_TAGS leaks ${bad}`).not.toContain(`'${bad}'`);
    }
    // Must include the workhorse formatting tags
    for (const good of ['p', 'br', 'strong', 'em', 'ul', 'li', 'a']) {
      expect(tags, `SAN_TAGS missing ${good}`).toContain(`'${good}'`);
    }
  });

  test('href URLs blocking javascript:/data:/vbscript:', () => {
    const html = readFile('inbox.html');
    expect(html).toMatch(/javascript:\|data:\|vbscript:/);
  });

  test('block paragraphs now render `${safe}`, not raw `${item.html}`', () => {
    const html = readFile('inbox.html');
    // The pre-R9 paragraph fallback was `${item.html}` raw; must be gone.
    expect(html).not.toMatch(/<article class="post"><p>\$\{item\.html\}<\/p><\/article>/);
    // The new path uses safe
    expect(html).toMatch(/<article class="post"><p>\$\{safe\}<\/p><\/article>/);
  });
});

test.describe('admin.html users table escapes every interpolation (Round 9)', () => {
  test('uses esc() helper for name, email, state, tier, signedUp', () => {
    const html = readFile('admin.html');
    // Each of these fields must reach the DOM through esc()
    for (const field of ['u.name', 'u.email', 'u.state', 'u.tier', 'u.signedUp']) {
      const escaped = `esc(${field})`;
      expect(html, `${field} not escaped`).toContain(escaped);
    }
  });

  test('raw `${u.name}` interpolation is no longer present', () => {
    const html = readFile('admin.html');
    // The pre-R9 line had `<strong>${u.name}</strong><span class="id">${u.email}</span>`.
    expect(html).not.toMatch(/<strong>\$\{u\.name\}<\/strong>/);
    expect(html).not.toMatch(/class="id">\$\{u\.email\}<\/span>/);
  });
});

test.describe('service-worker.js durability + safety (Round 9)', () => {
  test('install handler uses Promise.allSettled, not cache.addAll', () => {
    const js = readFile('service-worker.js');
    expect(js).not.toMatch(/cache\.addAll\(/);
    expect(js).toMatch(/Promise\.allSettled/);
  });

  test('notificationclick validates URL is same-origin http(s)', () => {
    const js = readFile('service-worker.js');
    // Must parse via new URL() against the SW origin and gate by parsed.origin
    expect(js).toMatch(/new URL\([^,]+,\s*self\.location\.origin\)/);
    expect(js).toMatch(/parsed\.origin === self\.location\.origin/);
    // And restrict protocol so a `javascript:` path doesn't sneak through
    expect(js).toMatch(/\^https\?:\$/);
  });
});
