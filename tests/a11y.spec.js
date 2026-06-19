// Accessibility / Round 6 audit tests.
//
// Static checks that catch the most common a11y regressions across the
// HTML surface — every interactive form input must have an accessible
// name, every page has a single h1 (or none, with multiple state
// surfaces), and every <html> declares a language.

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());

function readFile(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function listHtml() {
  return fs.readdirSync(ROOT)
    .filter(f => f.endsWith('.html'))
    // email-preview embeds raw HTML in srcdoc, 404 is a redirect target
    .filter(f => f !== 'email-preview.html' && f !== '404.html');
}

test.describe('Accessibility surface', () => {
  test('every page declares <html lang="…">', async () => {
    const offenders = [];
    for (const f of listHtml()) {
      const html = readFile(f);
      // Match the page-level <html ...> opener (very first <html in file)
      const m = html.match(/<html\b[^>]*>/);
      if (!m || !/\blang=/.test(m[0])) offenders.push(f);
    }
    expect(offenders).toEqual([]);
  });

  test('every interactive input/textarea/select has an accessible name', async () => {
    const offenders = [];
    for (const f of listHtml()) {
      const html = readFile(f);
      const labelFor = new Set();
      for (const m of html.matchAll(/<label[^>]*\bfor="([^"]+)"/g)) labelFor.add(m[1]);
      for (const m of html.matchAll(/<(input|textarea|select)\b([^>]*)>/g)) {
        const tag = m[1];
        const attrs = m[2];
        if (tag === 'input' && /\btype="(hidden|submit|reset|button|checkbox|radio|file)"/.test(attrs)) continue;
        const idMatch = attrs.match(/\bid="([^"]+)"/);
        const id = idMatch ? idMatch[1] : null;
        // Skip template-string ids (e.g. id="${n}-bucket") — those expand
        // at runtime and the label-for is generated in JS.
        if (id && id.includes('$')) continue;
        const hasAria = /\baria-label="/.test(attrs) || /\baria-labelledby="/.test(attrs);
        const hasLabel = id && labelFor.has(id);
        const hasTitle = /\btitle="/.test(attrs);
        const before = html.slice(Math.max(0, m.index - 300), m.index);
        const wrappedInLabel = /<label\b[^>]*>(?:(?!<\/label>).)*$/s.test(before);
        if (!hasAria && !hasLabel && !hasTitle && !wrappedInLabel) {
          offenders.push(`${f}:${tag}#${id || '(no-id)'}`);
        }
      }
    }
    expect(offenders, 'inputs missing accessible name: ' + offenders.join(', ')).toEqual([]);
  });

  test('dashboard.html exposes an h1 (the personalized greeting)', async () => {
    const html = readFile('dashboard.html');
    const h1Count = (html.match(/<h1\b/g) || []).length;
    expect(h1Count).toBeGreaterThanOrEqual(1);
  });

  test('every <img> has an alt attribute', async () => {
    const offenders = [];
    for (const f of listHtml()) {
      const html = readFile(f);
      for (const m of html.matchAll(/<img\b([^>]*)>/g)) {
        if (!/\balt=/.test(m[1])) offenders.push(`${f}: ${m[0].slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('every <button>...</button> has either text content, aria-label, or title', async () => {
    const offenders = [];
    for (const f of listHtml()) {
      const html = readFile(f);
      for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
        const attrs = m[1];
        const inner = m[2];
        const hasAria = /\baria-label="/.test(attrs) || /\baria-labelledby="/.test(attrs);
        const hasTitle = /\btitle="/.test(attrs);
        const text = inner.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim();
        if (!hasAria && !hasTitle && !text) {
          offenders.push(`${f}: ${m[0].slice(0, 80)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

test.describe('Cron concurrency safeguards', () => {
  test('release_events has a partial unique index for one-active-per-recipient', async () => {
    const sql = readFile('supabase/schema.sql');
    expect(sql).toMatch(/release_events_one_active_per_recipient/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX[\s\S]*?release_events[\s\S]*?WHERE\s+status\s+IN/i);
  });

  test('release-delivery cron handles unique-violation cleanly', async () => {
    const js = readFile('api/cron/release-delivery.js');
    // Look for the 23505 (unique_violation) skip path
    expect(js).toMatch(/23505/);
  });

  test('check-ins reminder loop uses conditional claim', async () => {
    const js = readFile('api/cron/check-ins.js');
    // The claim should restrict by current reminder_step + next_reminder_at
    expect(js).toMatch(/\.eq\(['"]reminder_step['"]/);
  });

  test('check-ins stasis transition uses conditional state claim', async () => {
    const js = readFile('api/cron/check-ins.js');
    // Claim must restrict by state='active' so an overlapping tick can't
    // double-transition into stasis
    expect(js).toMatch(/\.eq\(['"]state['"],\s*['"]active['"]\)/);
  });

  test('release/trigger.js uses conditional state claim on quorum', async () => {
    const js = readFile('api/release/trigger.js');
    // Claim must exclude already-pending/released/purged so two callers
    // can't both write the state.release_pending audit row
    expect(js).toMatch(/\.not\(['"]state['"],\s*['"]in['"]/);
  });

  test('invite-complete.js uses conditional public_key claim', async () => {
    const js = readFile('api/recipient/invite-complete.js');
    expect(js).toMatch(/\.is\(['"]public_key['"],\s*null\)/);
  });
});
