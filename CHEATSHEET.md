# Cheat sheet — read this first when you walk in cold

A 5-minute orientation for future-me (or any agent picking up this codebase).
Skim the top, jump to the section you need.

---

## 30-second mental model

Leaf is a **dead-man's switch for messages, photos, video**. User encrypts on
device, fragments split across 3 storage nodes, recipient gets a signed
release link by email when the switch fires. Static HTML/CSS/JS frontend +
serverless functions in `api/` + Supabase Postgres with full RLS.

The codebase is **fork-it-and-deploy template**: clone → fill `.env` →
push to Vercel/Netlify. No build step on the static side; the API uses ESM
Node 20 functions.

---

## Repo map (where things live)

```
.
├── *.html                     30+ pages — every UI surface
├── app-shared.css, doc.css    Shared styles (app vs marketing)
├── app-nav.js                 Auto-injects sidebar + footer + auto-loads:
│                              tooltips, theme, shortcuts, avatar,
│                              audit-sessions, pwa-install, sentry-stub
├── composer.js                Block editor (DnD, voice, templates)
├── vault-crypto.js            AES-GCM + PBKDF2 + 3-of-3 fragmentation
├── recipient-crypto.js        ECDH P-256 keypair gen/unwrap
├── supabase-client.js         LeafDB wrapper (real Supabase or demo shim)
├── audit-sessions.js          Session touch + audit log + cancel-delete
├── templates.js               6 vault starter templates
├── onboarding-tour.js         4-step first-run dashboard tour
├── pwa-install.js             beforeinstallprompt banner
├── sentry-stub.js             Real Sentry loader (no-op when unconfigured)
│
├── api/
│   ├── _lib/                  Shared: auth, db, config, email, push,
│   │                          ratelimit, storage, alerts
│   ├── account/               checkin, delete, cancel-delete, export,
│   │                          delivery-message
│   ├── recipient/             invite, invite-redeem, invite-complete,
│   │                          redeem, verify, fragments
│   ├── sessions/              touch, list, delete
│   ├── passkey/               4 WebAuthn endpoints
│   ├── push/                  subscribe, unsubscribe
│   ├── release/               trigger
│   ├── verifier/              sign-in, cases, attest
│   ├── stripe/                checkout, portal, webhook
│   ├── email/                 send, webhook (bounce/complaint)
│   ├── sms/                   send (Twilio)
│   ├── storage/               sign-upload, sign-download
│   ├── audit/                 log (GET + POST)
│   ├── admin/                 stats, test-link
│   ├── cron/                  check-ins, release-delivery,
│   │                          purge-accounts, attest
│   └── health.js              Public probe + crypto self-test
│
├── supabase/
│   ├── schema.sql             Source of truth — `psql -f` setup
│   ├── seed.sql               Optional demo data
│   └── migrations/            Applied via `supabase db push`
│
├── email-templates/           14 HTML templates + _base.html shell
├── tests/                     Playwright specs (auth/composer/api/smoke/
│                              errors/stress/security/quality/a11y)
│
├── .env.example               Every required + optional secret
├── LAUNCH-CHECKLIST.md        10-section pre-flight
├── QA-LOG.md                  Cross-round QA bookkeeping
└── CHEATSHEET.md              You are here
```

---

## Data model — the 60-second tour

Every domain table has `account_id` (FK → accounts → auth.users) and full
RLS scoped to `auth.uid()`. Service-role calls in `api/_lib/db.js` bypass RLS.

| Table | What it holds |
|-------|---------------|
| `accounts` | Per-user state: cadence, reminder step, switch state, passphrase verifier, scheduled_purge_at, delivery_message |
| `recipients` | Name/email/package/verify_method + `public_key` (ECDH SPKI) |
| `posts` | Encrypted post envelopes (iv + ciphertext) |
| `media` | Per-blob: iv, sha256, fragment_a/b/c URLs (bookkeeping only — see gotcha #2) |
| `recipient_keys` | Wrapped private key (one row per recipient) + per-media wrapped DEKs |
| `sessions` | Trusted devices, written by `/api/sessions/touch` |
| `webauthn_credentials` | Passkey enrollments (account or recipient) |
| `webauthn_challenges` | Short-lived challenges per ceremony |
| `push_subscriptions` | VAPID endpoints per device |
| `release_signals` | Append-only signal store (3 distinct = quorum) |
| `release_events` | One row per (account, recipient) when switch fires |
| `audit_log` | Append-only event trail; ON DELETE SET NULL |
| `email_suppressions` | Bounced/complained addresses, populated by webhook |
| `rate_limits` | Token-bucket counters; pruned probabilistically |
| `subscriptions` | Stripe sync state |

**Account state machine**: `active → stasis → long-pause → release-pending → released → purged`. Plus orthogonal `scheduled_purge_at` for user-initiated deletion.

---

## Wiring conventions — don't reinvent

### Auth
- Frontend: `LeafDB.auth.getSession()` returns `{user, accessToken}` or null
- Backend: `verifySession(req)` from `_lib/auth.js` — throws on invalid JWT
- Admin: `OPERATOR_USER_IDS` env allowlist + valid JWT
- Internal cron-to-cron: `X-Leaf-Internal: $LEAF_INTERNAL_SECRET` header

### Tokens (HMAC-signed payloads)
- Format: `base64url(JSON.stringify(payload)) + '.' + base64url(hmac)`
- Always include `iss` and `exp` (the validator REQUIRES `exp` — see bug #11)
- Compare with `crypto.timingSafeEqual` (after length check) — never `===`
- Issuers in use: `leaf-release`, `leaf-recipient`, `leaf-invite`, `leaf-verifier`

### Email
- Send via `sendEmail({ to, subject, template, vars })` from `_lib/email.js`
- Provider abstraction (currently Resend) — swap by editing one file
- `SUBJECTS` map in `email.js` — every key here MUST have `email-templates/<key>.html`
- Suppression check runs automatically — bounced/complained addresses are filtered

### Rate limiting
- `await enforceLimit(req, res, { bucket, windowSeconds, maxPerWindow, identity })`
- Returns `true` if rate-limited (response already sent — `return` immediately)
- Identity defaults to IP; pass `identity: 'user:' + userId` or `'email:' + addr` for finer control
- Fail-open on DB outage (logged to console)

### Audit log
- Frontend: `window.LeafAudit.log(event_type, detail)` — auto-loaded everywhere
- Backend: `insert('audit_log', { account_id, event_type, detail, ip, user_agent })`
- POST `/api/audit/log` enforces an allowlist of `event_type` strings

### Crons
- Authed by `Authorization: Bearer $CRON_SECRET`
- Always row-limit your `.select()` (50–500) so a runaway state can't OOM
- Wrap each per-account block in try/catch and push to `summary.errors`
- End with `alertOnSummary('cron-name', summary).catch(() => {})`

---

## Gotchas — already paid for, don't pay again

1. **Postgres BYTEA round-trip is `\x...` hex via PostgREST.**
   Use `byteaToString()` / `ivBase64()` helpers in `recipient/fragments.js`
   to handle both raw Buffer and hex-string forms.

2. **`media.fragment_*_url` columns are bookkeeping, not signed URLs.**
   The browser cannot GET them directly. The recipient/fragments endpoint
   mints fresh `presign({ method: 'GET' })` URLs on every call.

3. **Token validators: `if (!payload.exp || payload.exp < now)`.**
   Never `if (payload.exp && payload.exp < now)` — that silently accepts
   tokens with omitted `exp` as never-expiring.

4. **HMAC compares: `timingSafeEqual` after length check.**
   String `===` leaks signature bytes via timing. See `_lib/email.js`,
   `recipient/redeem.js`, `verify.js`, `fragments.js` for the pattern.

5. **`readJsonBody` defaults to 1 MB max.** Pass `{ maxBytes: N }` if you
   need more. Auto-destroys the stream on overflow.

6. **`exp` is seconds, not milliseconds.** `Math.floor(Date.now() / 1000)`.

7. **Session-touch device-id format: `^d_[a-z0-9_]{4,60}$`.**
   The frontend generates `d_<base36>_<base36>` in `audit-sessions.js`.

8. **CSP allows `'unsafe-inline'` for scripts.** Every inline `<script>` in
   the HTML pages depends on it. Don't claim "we don't use unsafe-inline."

9. **Recipient holds an ECDH P-256 keypair, NOT a signing key.**
   They cannot sign challenges. Server-side passphrase verification is
   structurally impossible — the real gate is client-side AES-GCM
   auth-tag failure on the wrapped private key.

10. **Stripe webhook needs the RAW body.** `export const config = { api: { bodyParser: false } }`.
    Same for Resend webhook (Svix signatures).

11. **Cron N+1 is the default trap.** Always pull related data in a single
    `.in('account_id', ids)` query and group in JS.

12. **Don't use `Origin` header as a fallback.** `cfg.meta.domain` is required
    or return 503. Origin is attacker-controlled.

13. **`LeafDB.mode === 'demo'` when no Supabase config.** Frontend gracefully
    no-ops backend calls — don't assume real DB.

14. **Mutating endpoints + cron ticks need conditional claims.** Two
    concurrent invocations can both pass a TOCTOU guard. The pattern
    is `.update(patch).eq('id', X).eq('precondition', Y).select('id').maybeSingle()`
    — if the precondition has changed, zero rows return, skip. Used
    in `invite-complete.js`, `release/trigger.js`, and the check-ins
    cron's reminder/stasis steps. For the release-delivery cron
    we use a partial unique index instead and catch Postgres
    error code `23505` (unique_violation).

15. **Form inputs need either `<label for="…">`, `aria-label`, or
    being wrapped in a `<label>`.** Placeholder text is NOT an
    accessible name — it disappears on focus and lacks contrast.
    Search inputs without visible labels should use `aria-label`.

---

## Quick lookups — "how do I add a..."

| Task | Where |
|------|-------|
| Add an email template | `email-templates/<key>.html` + add subject to `api/_lib/email.js` SUBJECTS |
| Add an env var | `.env.example` (with comment) → consumer reads via `env('NAME', { required: true })` |
| Add a migration | `supabase/migrations/YYYYMMDDNNNNNN_<name>.sql` + mirror in `schema.sql` |
| Add a cron | New file in `api/cron/` + register in `vercel.json` `crons` array |
| Add a page to nav | Edit `app-nav.js` (sidebar) — pages auto-pick up shared scripts |
| Add a vault template | Push to `TEMPLATES` array in `templates.js` |
| Add a rate limit | `await enforceLimit(req, res, { bucket: 'name.x', ... })` early in handler |
| Add a security header | Edit BOTH `vercel.json` and `netlify.toml` headers blocks |
| Test the API contract | `tests/api.spec.js` — gate behind `ENABLE_API_TESTS=1` |

---

## Smoke check — am I done?

```sh
# Syntax
find api -name '*.js' -exec node --check {} \;
for f in *.js; do node --check "$f"; done

# Tests (skip Playwright if no browsers installed)
npx playwright test --project=chromium

# Schema-vs-migration drift
# (the quality.spec.js suite catches this automatically)
```

Expected: zero errors, all tests green.

---

# What I've tried — cross-session log

Approaches taken across rounds, what worked, what was reverted, why.
Add to this every time you try something non-trivial so future-you doesn't repeat the same exploration.

## Worked, kept

- **Postgres-backed token-bucket rate limiter** instead of in-memory.
  Survives function cold-starts, shared across regions. Probabilistic
  pruning to keep per-call cost down.
- **`Promise.allSettled` for parallel cascading deletes.** All FKs use
  ON DELETE CASCADE so order doesn't matter; ~10× round-trip reduction.
- **Single `.in(account_ids)` + group in JS** to fix every N+1 in crons.
- **Sentry loader as a stub-by-default** — file is named "stub" but the
  content is the real CDN loader; it no-ops only when DSN is unset.
- **`audit-sessions.js` polling for `window.LeafDB`** instead of fixed delay.
- **Defensive cleanup in onboarding-tour `start()`** — querySelectorAll
  remove before creating new elements (handles rapid restart).
- **`{{previewQuoteHtml}}` instead of `{{previewQuote}}` in templates** —
  caller wraps the quote in `<div class="quote">` only when present, so
  empty previews don't render an empty quote box.
- **Always-dark `--brand-surface*` and `--brand-avatar-*` CSS vars** for
  hero cards / avatars that should never invert in dark mode.

## Tried, reverted

- **Ed25519 signing path for recipient/verify passphrase method.** Looked
  clean but recipient keypair is ECDH P-256, not a signing key — they
  literally cannot produce an Ed25519 signature. Reverted to `{ phrase }`
  + tight rate limit + client-side AES-GCM gate. The Ed25519 path is
  retained as a `proof` evidence option for defense in depth if a future
  enrollment ever ships a signing key alongside.
- **`iss: 'leaf-test'` on admin test-link tokens.** Couldn't pass
  redeem.js's iss check. Aligned to `leaf-release`. Operator must seed a
  real release_events row + recipient row to actually test.

## Tried, partially landed (still TODO if you have time)

- **Shamir Secret Sharing** for fragment splits. README admits the
  current default is a thirds-split. The `secrets.js-grempe` package is
  in `package.json` but not yet wired into `vault-crypto.js`. Decision
  required: is the thirds-split acceptable for the threat model?
- **Cold-key custody** (hardware key, council signing). Documented but
  not implemented; key derives from passphrase only.
- **ID provider (Persona / Stripe Identity)** for recipient/verify
  `method: 'id'`. Gated behind `LEAF_ALLOW_ID_VERIFY=true` env until
  someone wires a provider.
- **Build-step nonces for CSP** to eliminate `'unsafe-inline'`. Out of
  scope while the project remains a no-build static site.

## Don't try (explored, dead end)

- **Cookie-based session auth.** All endpoints use `Authorization: Bearer`
  JWTs. Adding cookie auth opens a CSRF surface that's currently closed.
  If you want server-rendered pages later, build a separate auth path —
  don't dual-mode the existing endpoints.
- **`req.headers.origin` as a domain fallback.** Attacker-controlled.
  Always require `cfg.meta.domain` and 503 if missing.
- **In-memory rate limiting.** Function cold-starts wipe it; horizontal
  scaling defeats it. Use the Postgres limiter.
- **Storing a passphrase verifier server-side.** Compromises the
  zero-knowledge property. The README explicitly warns against this.

## Project-level decisions made along the way

- **Resend over SES/Postmark/SendGrid** for the default email provider —
  simplest API, swappable behind one file.
- **VAPID web push over OneSignal/etc.** — no third-party dependency.
- **R2 + S3 + B2 as the suggested 3-node mix** — three different
  providers in three jurisdictions. Documented in .env.example.
- **24-hour grace period** on user-initiated account deletion.
- **90-day quorum window** for release signals (3 distinct types).
- **5-minute decrypt token TTL** after recipient/verify success.
- **30-day invite token TTL.** 90-day release token TTL.

---

*Last updated: 6-round QA loop completion. See [QA-LOG.md](QA-LOG.md) for the per-bug detail.*
