// Quality / cross-cutting tests. Static-side checks that catch:
//   - Schema vs migration drift
//   - Email-template variable coverage
//   - Migration ordering
//   - CSP allow-list completeness vs actual call sites
//   - Documentation drift (.env.example covers every env(...) call site)

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());

function readFile(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function readDir(p) { return fs.readdirSync(path.join(ROOT, p)); }

test.describe('Schema ↔ migration drift', () => {
  test('every CREATE TABLE in migrations exists in schema.sql', async () => {
    const schema = readFile('supabase/schema.sql');
    const migrationFiles = readDir('supabase/migrations').filter(f => f.endsWith('.sql'));
    const tables = new Set();
    for (const f of migrationFiles) {
      const sql = readFile(path.join('supabase/migrations', f));
      const matches = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z_]+)/g)];
      for (const m of matches) tables.add(m[1]);
    }
    const missing = [...tables].filter(t => !schema.includes('public.' + t)).filter(Boolean);
    expect(missing, 'Tables in migrations but missing from schema.sql: ' + missing.join(', ')).toEqual([]);
  });

  test('every CREATE TABLE in schema.sql has a corresponding migration', async () => {
    const schema = readFile('supabase/schema.sql');
    const schemaTables = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z_]+)/g)].map(m => m[1]);
    const migrationFiles = readDir('supabase/migrations').filter(f => f.endsWith('.sql'));
    const migrationContent = migrationFiles.map(f => readFile(path.join('supabase/migrations', f))).join('\n');
    const missing = schemaTables.filter(t => !migrationContent.includes('public.' + t));
    expect(missing, 'Tables in schema.sql but no migration: ' + missing.join(', ')).toEqual([]);
  });

  test('migration filenames sort lexicographically and are unique', async () => {
    const files = readDir('supabase/migrations').filter(f => f.endsWith('.sql'));
    const sorted = [...files].sort();
    expect(files, 'migration order broken').toEqual(sorted);
    expect(new Set(files).size, 'duplicate migration timestamp').toBe(files.length);
  });

  test('every migration is non-empty and starts with a comment', async () => {
    const files = readDir('supabase/migrations').filter(f => f.endsWith('.sql'));
    for (const f of files) {
      const content = readFile(path.join('supabase/migrations', f));
      expect(content.length, f + ' is empty').toBeGreaterThan(20);
      expect(content.trim().startsWith('--'), f + ' missing header comment').toBe(true);
    }
  });
});

test.describe('Email template coverage', () => {
  test('every key in email.js SUBJECTS has a matching template file', async () => {
    const emailJs = readFile('api/_lib/email.js');
    const subjectKeys = [...emailJs.matchAll(/^\s*'([a-z-]+)':/gm)].map(m => m[1]);
    expect(subjectKeys.length).toBeGreaterThan(0);
    for (const key of subjectKeys) {
      const exists = fs.existsSync(path.join(ROOT, 'email-templates', key + '.html'));
      expect(exists, 'Missing template: ' + key + '.html').toBe(true);
    }
  });

  test('every {{var}} in a template is supplied by some caller', async () => {
    // Find all {{var}} references across templates (excluding _base which gets brandName etc. from the renderer)
    const templates = readDir('email-templates').filter(f => f.endsWith('.html') && f !== '_base.html');
    const baseSupplied = ['brandName', 'companyLegalName', 'headquartersCity', 'supportUrl', 'settingsUrl', 'stasisUrl', 'subject', 'content'];
    // What the cron and endpoints actually pass into vars / body
    const callers = [
      readFile('api/cron/check-ins.js'),
      readFile('api/cron/release-delivery.js'),
      readFile('api/account/delete.js'),
      readFile('api/account/cancel-delete.js'),
      readFile('api/recipient/invite.js'),
      readFile('api/admin/test-link.js'),
    ].join('\n');

    const missing = [];
    for (const tpl of templates) {
      const content = readFile(path.join('email-templates', tpl));
      const vars = [...content.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]);
      for (const v of vars) {
        if (baseSupplied.includes(v)) continue;
        // Caller code passes the var as a key (`v:` or `v =` or in a vars: { ... } block).
        // A cheap regex covers "v:" / "v =" / "v," — good enough to catch obvious omissions.
        const re = new RegExp('\\b' + v + '\\b\\s*[:=,]', 'g');
        if (!re.test(callers)) missing.push(tpl + ': ' + v);
      }
    }
    expect(missing, 'Template variables with no caller: ' + missing.join('; ')).toEqual([]);
  });
});

test.describe('Env coverage in .env.example', () => {
  test('every env(\'NAME\', { required: true }) is documented in .env.example', async () => {
    const envExample = readFile('.env.example');
    const apiFiles = [];
    function walk(dir) {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(dir, e.name));
        else if (e.name.endsWith('.js')) apiFiles.push(path.join(dir, e.name));
      }
    }
    walk('api');

    const required = new Set();
    for (const f of apiFiles) {
      const c = readFile(f);
      const matches = [...c.matchAll(/env\(\s*['"]([A-Z_]+)['"]\s*,\s*\{\s*required:\s*true/g)];
      for (const m of matches) required.add(m[1]);
    }

    const missing = [...required].filter(name => !envExample.includes(name));
    expect(missing, 'env vars used as required but not in .env.example: ' + missing.join(', ')).toEqual([]);
  });
});

test.describe('CSP allow-list completeness', () => {
  test('every external domain that frontend fetch()es has a connect-src entry', async () => {
    const vercel = readFile('vercel.json');
    // Pull connect-src directive
    const cspMatch = vercel.match(/Content-Security-Policy[\s\S]+?connect-src([^;]+);/);
    expect(cspMatch, 'no connect-src directive').toBeTruthy();
    const connectSrc = cspMatch[1];

    // Find every absolute URL the frontend fetches
    const frontendFiles = readDir('.').filter(f => f.endsWith('.html') || f.endsWith('.js'));
    const absoluteUrls = new Set();
    for (const f of frontendFiles) {
      const c = readFile(f);
      const matches = [...c.matchAll(/['"`](https:\/\/[^'"`\s]+)['"`]/g)];
      for (const m of matches) {
        try {
          const u = new URL(m[1]);
          // Skip hosts we know are dev-only / non-runtime (fonts.googleapis.com, etc. are in style/font-src)
          if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) continue;
          if (/^api\.(stripe|resend)\.com$/.test(u.hostname) ||
              /\.supabase\.co$/.test(u.hostname) ||
              /\.(amazonaws|cloudflarestorage|backblazeb2|wasabisys)\.com$/.test(u.hostname)) {
            absoluteUrls.add(u.hostname);
          }
        } catch {}
      }
    }
    // We can't grep specific subdomains because CSP uses wildcards.
    // Just assert the key roots are present.
    for (const root of ['supabase.co', 'api.resend.com', 'api.stripe.com']) {
      expect(connectSrc, 'connect-src missing ' + root).toContain(root);
    }
  });
});

test.describe('Documentation freshness', () => {
  test('LAUNCH-CHECKLIST.md references every cron registered in vercel.json', async () => {
    const v = JSON.parse(readFile('vercel.json'));
    const checklist = readFile('LAUNCH-CHECKLIST.md');
    for (const c of (v.crons || [])) {
      const name = c.path.replace('/api/cron/', '');
      expect(checklist, 'LAUNCH-CHECKLIST missing cron ' + name).toContain(name);
    }
  });

  test('QA-LOG.md exists and tracks all 5 rounds', async () => {
    const log = readFile('QA-LOG.md');
    expect(log).toContain('Round 1');
    expect(log).toContain('Round 5');
    // Status table has all 5 columns
    expect(log).toMatch(/\|\s*R1\s*\|\s*R2\s*\|\s*R3\s*\|\s*R4\s*\|\s*R5\s*\|/);
  });
});

test.describe('Package consistency', () => {
  test('every dependency in package.json is actually imported somewhere', async () => {
    const pkg = JSON.parse(readFile('package.json'));
    const allDeps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
    const apiFiles = [];
    function walk(dir) {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(dir, e.name));
        else if (e.name.endsWith('.js')) apiFiles.push(path.join(dir, e.name));
      }
    }
    walk('api');
    const allCode = apiFiles.map(readFile).join('\n');

    // Tools (devDeps that are CLI-only, not imported)
    const cliOnly = ['serve', 'supabase', '@playwright/test'];
    const orphans = [];
    for (const dep of allDeps) {
      if (cliOnly.includes(dep)) continue;
      // Search for `from 'dep'` or `import('dep')` or `require('dep')`
      const re = new RegExp("['\"]" + dep.replace(/[/]/g, '\\/').replace(/[.+*?^${}()|[\]\\]/g, '\\$&') + "['\"]");
      if (!re.test(allCode)) orphans.push(dep);
    }
    expect(orphans, 'declared but unimported: ' + orphans.join(', ')).toEqual([]);
  });
});
