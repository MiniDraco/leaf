// Email rendering helpers for serverless functions.
//
// Loads HTML templates from /email-templates and substitutes {{variables}}.
// Dispatches via the configured provider (Resend in the default config).

import fs from 'node:fs';
import path from 'node:path';
import { env, loadConfig } from './config.js';

const TEMPLATE_DIR = path.join(process.cwd(), 'email-templates');
const _baseCache = new Map();

function readTemplate(name) {
  if (_baseCache.has(name)) return _baseCache.get(name);
  const p = path.join(TEMPLATE_DIR, name);
  const txt = fs.readFileSync(p, 'utf8');
  _baseCache.set(name, txt);
  return txt;
}

function fill(template, vars) {
  return template.replace(/{{\s*(\w+)\s*}}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
}

export function renderEmail(templateName, vars = {}) {
  const cfg = loadConfig();
  const base = readTemplate('_base.html');
  const inner = readTemplate(templateName + '.html');
  const merged = {
    brandName: cfg.brand?.name || 'Leaf',
    companyLegalName: cfg.meta?.companyLegalName || 'Leaf Vault Co.',
    headquartersCity: cfg.meta?.headquartersCity || '',
    supportUrl: 'mailto:' + (cfg.meta?.supportEmail || 'hello@example.com'),
    settingsUrl: 'https://' + (cfg.meta?.domain || 'example.com') + '/settings.html',
    stasisUrl: 'https://' + (cfg.meta?.domain || 'example.com') + '/stasis.html',
    ...vars,
  };
  const content = fill(inner, merged);
  return fill(base, { ...merged, content, subject: vars.subject || '' });
}

// Suppression check — populated by /api/email/webhook from Resend's
// bounce/complaint events. Honoring it is mandatory for deliverability:
// most ESPs will throttle or suspend a sender that keeps mailing addresses
// already known to be bouncing.
async function isSuppressed(email) {
  if (!email) return false;
  try {
    const { db } = await import('./db.js');
    const supabase = await db();
    const { data } = await supabase
      .from('email_suppressions')
      .select('reason')
      .eq('email', String(email).toLowerCase().trim())
      .maybeSingle();
    if (!data) return false;
    // Hard bounces and complaints are permanent suppressions. Soft bounces
    // expire after 30 days — we trust the recorded_at from the row.
    return ['bounce-hard', 'complaint', 'unsubscribe'].includes(data.reason);
  } catch {
    return false; // fail open — better to risk one bounce than miss a release
  }
}

export async function sendEmail({ to, subject, template, vars = {}, html, text }) {
  const cfg = loadConfig();
  const apiKey = env('RESEND_API_KEY', { required: true });
  const from = env('RESEND_FROM', { required: true });

  const recipients = Array.isArray(to) ? to : [to];
  // Filter out suppressed addresses. If everyone is suppressed, throw so
  // the caller (cron) records an explicit failure instead of silently
  // succeeding.
  const allowed = [];
  for (const r of recipients) {
    if (await isSuppressed(r)) continue;
    allowed.push(r);
  }
  if (allowed.length === 0) {
    throw new Error('All recipients are suppressed (bounced/complained)');
  }

  const finalHtml = html || (template ? renderEmail(template, { subject, ...vars }) : '');
  if (!finalHtml && !text) throw new Error('Email needs html or text content');

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: allowed.length === 1 ? allowed[0] : allowed, subject, html: finalHtml, text }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error('Resend error (HTTP ' + r.status + '): ' + (data?.message || JSON.stringify(data)));
  return data;
}

// Common subject lines per template
export const SUBJECTS = {
  'check-in-1':         'A gentle check-in from {{brandName}}',
  'check-in-2':         'Just confirming you\'re here',
  'check-in-3':         'It\'s been a while — please tap below',
  'check-in-4':         'Final reminder before Stasis begins',
  'stasis-began':       'Your account has entered Stasis',
  'release-ghost':      '{{senderName}} left something for you',
  'release-sentinel':   'A letter from {{senderName}} is on its way',
  'release-sarcophagus': '{{senderName}}\'s archive is being prepared',
  'recipient-invite':   '{{senderName}} added you on {{brandName}}',
  'final-notice':       'Final notice — your vault will purge in 90 days',
  'account-deletion':   'Your {{brandName}} account is scheduled for deletion',
  'deletion-canceled':  'Your account deletion was canceled',
  'release-fired':      'A release event has fired on your account',
  'new-device':         'A new device signed in to your {{brandName}} account',
};

export function subjectFor(template, vars = {}) {
  const tpl = SUBJECTS[template] || '';
  return fill(tpl, { brandName: 'Leaf', ...vars });
}
