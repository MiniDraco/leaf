# QA log

Cross-round bookkeeping so each pass picks up where the last one left off.
**Read this first before every round.**

## What's been audited

| Area                          | R1 | R2 | R3 | R4 | R5 | R6 | R7 | R8 | R9 |
|-------------------------------|----|----|----|----|----|----|----|----|----|
| API endpoint contracts        | ⚠  | ✓  |    |    | ⚠  |    |    |    |    |
| Frontend ↔ backend wiring     | ⚠  | ✓  |    |    | ⚠  |    |    |    |    |
| Error handling (try/catch)    |    | ⚠  |    |    | ✓  |    |    |    |    |
| Input validation              |    | ⚠  |    | ⚠  | ✓  |    | ⚠  | ⚠  |    |
| Token expiry / forgery        |    | ⚠  |    |    | ✓  |    |    | ⚠  |    |
| Race conditions               | ⚠  |    |    |    | ✓  | ⚠  | ⚠  | ⚠  |    |
| N+1 queries / index coverage  |    |    | ⚠  |    | ✓  |    |    |    |    |
| Memory leaks (long-running)   |    | ⚠  | ⚠  |    | ✓  |    |    |    |    |
| Auth bypass paths             |    | ⚠  |    | ⚠  | ✓  |    | ⚠  | ⚠  |    |
| XSS in frontend templating    |    |    |    | ⚠  | ✓  |    |    |    | ⚠  |
| XSS via system-sent emails    |    |    |    |    |    |    | ⚠  | ⚠  |    |
| XSS via authored vault HTML   |    |    |    |    |    |    |    |    | ⚠  |
| CSRF on mutating endpoints    |    |    |    | ✓  | ✓  |    |    |    |    |
| Schema vs migration drift     |    |    |    |    | ⚠  | ✓  | ⚠  |    |    |
| Migration ordering            |    |    |    |    | ✓  |    |    |    |    |
| Email-template variable refs  |    |    |    |    | ⚠  |    |    |    |    |
| CSP allow-list completeness   |    |    |    | ✓  | ✓  |    |    |    |    |
| Cron-failure recovery         |    |    |    |    | ✓  | ⚠  |    |    |    |
| Cron tick concurrency         |    |    |    |    |    | ⚠  | ⚠  | ⚠  |    |
| Endpoint idempotency / replay |    |    |    |    |    | ⚠  | ⚠  |    |    |
| Rate-limit bypass paths       |    |    |    | ✓  | ✓  |    |    | ⚠  |    |
| Recipient flow end-to-end     | ⚠  | ✓  |    |    | ✓  |    |    |    |    |
| Accessibility (labels, h1)    |    |    |    |    |    | ⚠  |    |    |    |
| FK cascades / orphan rows     |    |    |    |    |    |    | ⚠  |    |    |
| WebAuthn challenge handling   |    |    |    |    |    |    | ⚠  |    |    |
| BYTEA round-trip consistency  | ⚠  |    |    |    |    |    | ⚠  |    |    |
| State-machine reachability    |    |    |    |    |    |    | ⚠  | ⚠  |    |
| INET column / XFF handling    |    |    |    |    |    |    | ⚠  |    |    |
| Webhook event dedup           |    |    |    |    |    |    | ⚠  |    |    |
| Unbounded table growth        |    |    |    |    |    |    | ⚠  |    |    |
| Webhook signature fail-mode   |    |    |    |    |    |    |    | ⚠  |    |
| Cross-account row hijack      |    |    |    |    |    |    |    | ⚠  |    |
| Revoked-actor visibility      |    |    |    |    |    |    |    | ⚠  |    |
| Client-trusted auth flags     |    |    |    |    |    |    |    | ⚠  |    |
| Large-buffer encoding crashes |    |    |    |    |    |    |    |    | ⚠  |
| Service-worker offline reach  |    |    |    |    |    |    |    |    | ⚠  |
| Notification URL safety       |    |    |    |    |    |    |    |    | ⚠  |

(`✓` = audited and clean, `⚠` = found issue/fixed, `→` = deferred to next round)

## Findings

### Round 1 (2026-05-08) — bug sweep + smoke tests

**Bugs fixed**

1. **`recipient/verify.js` contract mismatch.** Last round I changed the
   passphrase path to require an Ed25519 `proof`, but the recipient holds
   an ECDH P-256 keypair (no signing). Frontend (inbox.html) sends
   `{ phrase }`. Reverted: server accepts either `{ phrase }` (the
   honest path — actual cryptographic gate is client-side AES-GCM
   auth-tag failure) or `{ proof }` for defense in depth. Tight rate
   limit makes the phrase path safe.
2. **`fragments.js` returned dead URLs.** It was returning the static
   `fragment_*_url` columns from the DB — those are bookkeeping URLs
   without signed-GET tokens. Recipients couldn't fetch encrypted bytes
   in production. Now mints fresh `presign({ method: 'GET', expires: 300 })`
   URLs per fragment.
3. **`fragments.js` IV decoding broken in production.** Postgres returns
   BYTEA as `\x...` hex strings via PostgREST. Frontend does
   `atob(iv)` (base64). Added `ivBase64()` that handles both formats.
4. **`fragments.js` `wrappedPrivateKey` JSON parse broken.** Same root
   cause — BYTEA hex string was being passed to JSON.parse as if it
   were UTF-8. Added `byteaToString()` helper.
5. **`onboarding-tour.js` orphan elements on restart.** `finish()` has
   a 350ms remove timeout; restart could overlap. Added defensive
   `querySelectorAll().forEach(remove)` at start of `start()`.
6. **`audit-sessions.js` race with supabase-client.js.** 250ms fixed
   delay before checking `window.LeafDB`. Replaced with a 4-second
   poll so a slow page load doesn't silently lose the session touch.

**Smoke tests added** — [tests/smoke.spec.js](tests/smoke.spec.js)
- Every page in PAGES (29 pages) renders without uncaught JS errors
- manifest.webmanifest is valid JSON with icons
- service-worker.js, robots.txt, sitemap.xml reachable
- app-shared.css, doc.css 200
- LeafTemplates.list() returns ≥6 templates on recorder
- LeafAudit + getDeviceId exposed once audit-sessions loads
- settings.html exposes refreshAudit, exportAuditCsv, save/resetDelivery, signOutOthers
- inbox.html no-token path doesn't throw

**Verified clean** — `node --check` across all 48 API files + root JS.

**Deferred to next round** — error handling audit (try/catch coverage),
input validation completeness, token expiry edge cases.

### Round 2 (2026-05-08) — error handling + token edge cases

**Bugs fixed**

7. **`readJsonBody()` memory leak.** When body exceeded 10MB the
   promise rejected but listeners stayed attached, growing memory and
   then attempting to JSON.parse the truncated buffer on `end`. Fixed:
   `done` flag, `req.removeAllListeners()`, `req.destroy()` on bail.
   Reduced default `maxBytes` to 1MB (configurable per call).
8. **Token expiry checks accepted unsigned-`exp` tokens.** Multiple
   endpoints used `if (payload.exp && payload.exp < ...)` — a token
   with omitted `exp` would silently pass. Switched to
   `if (!payload.exp || payload.exp < ...)` across redeem.js,
   verify.js, fragments.js, invite-redeem.js, invite-complete.js,
   release/trigger.js, verifier/cases.js.
9. **Timing-leak HMAC comparisons.** invite-complete.js,
   invite-redeem.js, fragments.js, verifier/cases.js used `===` /
   `!==` to compare HMAC digests — exploitable via remote timing.
   Switched all to `crypto.timingSafeEqual` after length check.
10. **`LEAF_INTERNAL_SECRET` compared with `===`.** Same timing-leak
    concern in release/trigger.js. Replaced with timingSafeEqual.
11. **`invite-complete.js` would 500 on malformed token payload.**
    Bare `JSON.parse` outside try/catch. Wrapped.
12. **Sessions touch accepted any 64-char string as device id.**
    Tightened to `^d_[a-z0-9_]{4,60}$` matching the frontend's
    generator format.

**Tests added** — [tests/errors.spec.js](tests/errors.spec.js) (10 tests)
- inbox.html / invite.html / verify.html / recipient.html with
  garbage params do not throw uncaught errors
- settings.html in demo mode renders without crashing
- LeafTemplates.apply rejects bad ids and mutates Composer on good ids
- AES-GCM round-trip + PBKDF2 deriveBits exercised in browser context
- Delivery message + quiet hours round-trip through localStorage

**Deferred to next round** — race conditions during concurrent
verify, N+1 queries in cron paths, memory in long-running purge.

### Round 3 (2026-05-08) — stress / performance / scaling

**Bugs fixed**

13. **N+1 in release-delivery: per-account audit-log lookup.** For each
    pending account we made a separate query to find the
    `state.release_pending` timestamp. Changed to one `IN (...)` query
    that buckets in memory.
14. **N+1 in release-delivery: per-recipient vault count.** Same
    pattern — N queries to count posts per recipient. Replaced with a
    single `select recipient_id .in(recipients)`, count in JS.
15. **N+1 in release-delivery: per-recipient existing-event check.**
    Same pattern. Batched.
16. **Sequential email send in check-ins step-3.** With 3 verifiers ×
    100 stasis-expired accounts, that's 300 sequential ESP round-trips.
    Pulled all verifiers in one query, then `Promise.allSettled` per
    account.
17. **9 sequential DELETEs per account in purge worker.** All FKs use
    ON DELETE CASCADE so order is irrelevant; switched to
    `Promise.allSettled` for ~10× round-trip reduction.
18. **No row limits on cron queries.** A bug or burst could load
    millions of rows. Added `.limit()` per query: 500 reminders, 200
    stasis-escalations, 100 final-notices, 50 purges, 50 release
    deliveries. The unprocessed remainder rolls to the next tick.
19. **`rate_limit_consume` ran prune DELETE on every call.** Probabilistic
    (~1% chance per call) so we don't burn cycles every request.

**Tests added** — [tests/stress.spec.js](tests/stress.spec.js) (5 tests)
- 200-block composer insert under 4s and <50MB heap growth
- Removing all blocks resets to single empty block
- Vaults page main-thread responsive after 1000 posts in storage
- 500 audit log entries render + filter in under 1s
- 100 random reorder operations preserve all 10 blocks (no losses)
- 100 recipients render in under 3s

**Deferred to next round** — XSS audit, CSRF audit, auth bypass
attempts, header/CSP completeness.

### Round 4 (2026-05-09) — security audit

**Bugs fixed**

20. **XSS in vaults.html / recorder.html post header.** `${initial}`
    derived from `session.name` was injected raw. Two-character slice
    limited blast radius but a `<` could still produce a partial
    unclosed tag. Wrapped in `escapeHtml()`.
21. **XSS in settings.html session list.** `device_name`, `os`,
    `browser`, `location`, and `id` were all interpolated raw. Added
    a local `esc()` helper and wrapped every dynamic substitution.
22. **Open redirect via Origin header in stripe/checkout.** Fallback
    used `req.headers.origin` if `cfg.meta.domain` wasn't set —
    attacker-controlled. Now requires meta.domain or returns 503.
23. **Stripe priceId not validated against tier.** Anyone could
    request checkout against an arbitrary Stripe price by passing
    a forged `priceId`. Now requires `priceId === ALLOWED_PRICES[tier]`
    where ALLOWED_PRICES comes from `STRIPE_PRICE_*` env vars.
24. **Verifier sign-in had no rate limit.** Could be abused to spam
    a verifier's inbox with magic links. Limited to 5/hr per email
    address (identity-bound, not IP-bound — protects the target).
25. **invite-complete.js accepted unbounded payloads.** `publicKey`
    and `wrappedPrivateKey` had no size limits — could bloat storage
    or hit denial-of-service via huge bodies. Capped at 512 bytes
    and 8 KB respectively. Method also constrained to enum.

**Confirmed safe (no bugs found)**

- **CSRF**: every mutating endpoint requires `Authorization: Bearer …`.
  No cookie-based auth anywhere, so cross-origin CSRF is closed.
  `grep -rn "req\.headers\.cookie\|req\.cookies" api/` returns nothing.
- **Frame protection**: `X-Frame-Options: DENY` and CSP
  `frame-ancestors 'none'` set in both vercel.json and netlify.toml.
- **Admin endpoints**: `OPERATOR_USER_IDS` allowlist required + valid
  JWT.

**Tests added** — [tests/security.spec.js](tests/security.spec.js) (12 tests)
- 4 XSS tests: hostile session.name, recipient name, audit-log
  detail entries do not execute (uses `window.__pwned` canary)
- 7 token-tampering tests: inbox.html survives every malformed
  token shape (empty, traversal, oversize, NUL, script, SQLi, JWT-shaped)
- Frame-protection assertion against vercel.json + netlify.toml
- CSP allow-list completeness check
- Corrupted session JSON falls back gracefully
- Invalid audit-log shapes filtered without crash

**Known limitations (documented, not fixed)**

- CSP allows `'unsafe-inline'` for scripts — every inline `<script>`
  in the HTML pages depends on it. Eliminating requires nonces and
  a build step. Out of scope for static-site delivery.
- Verifier magic links are reusable for 24h and leak via referer/history.
  Acceptable because they only enable read of pending cases; any
  attestation requires a separate WebAuthn challenge.
- Server-side passphrase verification is impossible without storing
  a verifier (which would compromise the zero-knowledge property).
  Real cryptographic gate is client-side AES-GCM auth-tag failure;
  rate limit is the abuse-prevention layer.

**Deferred to next round** — schema/migration drift, email-template
variable refs, cron-failure recovery, rate-limit bypass paths.

### Round 5 (2026-05-09) — quality + cross-cutting

**Bugs fixed**

26. **Schema ↔ migration drift.** `rate_limits` and
    `webauthn_challenges` were created in migrations but missing from
    `schema.sql`. `email_suppressions` was the reverse — added to
    schema.sql but no migration. Reconciled both directions.
    Created [20260507000005_email_suppressions.sql](supabase/migrations/20260507000005_email_suppressions.sql).
27. **Functions missing from schema.sql.** `psql -f schema.sql` direct
    setups didn't get `cleanup_stale_sessions()` or
    `rate_limit_consume()`. Added both at the bottom of schema.sql so
    fresh installs match `supabase db reset`.
28. **Release templates referenced unsupplied vars.** `{{deliveryDays}}`
    and `{{previewQuote}}` rendered as empty strings in
    release-{ghost,sentinel,sarcophagus}.html — emails read
    "should arrive within  business days" with empty `<div class="quote">`.
    Cron now passes a default for deliveryDays and a wrapped
    `previewQuoteHtml` (empty when no preview, full block when set).
    Templates renamed `{{previewQuote}}` → `{{previewQuoteHtml}}`.
29. **Admin test-link minted wrong issuer.** `iss: 'leaf-test'` could
    never pass `redeem.js` which requires `iss === 'leaf-release'`.
    Aligned + added `body.eventId` / `body.recipientId` overrides so
    operators can point a test link at a real DB row.

**Tests added** — [tests/quality.spec.js](tests/quality.spec.js) (10 tests)
- Schema vs migration drift in both directions
- Migration filenames sort lexicographically + unique timestamps
- Every migration is non-empty + starts with comment
- Every key in `email.js SUBJECTS` has a template file
- Every `{{var}}` in a template is supplied by some caller
- Every `env('NAME', { required: true })` is in `.env.example`
- CSP `connect-src` covers Supabase, Resend, Stripe
- LAUNCH-CHECKLIST references every cron in vercel.json
- QA-LOG.md tracks all 5 rounds
- Every dependency in package.json is imported somewhere

**5-round summary**

29 bugs found and fixed across 5 rounds. ~50 new tests across
[smoke](tests/smoke.spec.js), [errors](tests/errors.spec.js),
[stress](tests/stress.spec.js), [security](tests/security.spec.js),
[quality](tests/quality.spec.js). Backend syntax-clean, schema/migration
in sync, every email template variable accounted for.

### Round 6 (2026-05-09) — accessibility + concurrency

**Bugs fixed**

30. **Form inputs missing accessible names.** Audit found 59
    `<input>`/`<textarea>`/`<select>` elements across 12 pages where
    the visible label had no `for=` attribute, so screen readers
    couldn't announce the label and clicking the label didn't focus
    the field. Bulk-fixed 40 by adding `for=` to adjacent labels;
    addressed the remaining 19 case-by-case (added `aria-label` for
    icon-only search inputs, added missing ids on a few `<input>`s in
    settings/recorder/profile).
31. **`dashboard.html` had no `<h1>`.** The personalized greeting was
    an `<h2>` and there was no h1 anywhere on the page. Promoted the
    greeting to `<h1>` and updated the `.welcome` CSS rule. Helps
    screen-reader page-summary navigation and SEO.
32. **`profile.html` had two `<h1>`s.** Hero `id="hero-name"` was an
    h1 alongside the page title h1. Demoted to h2 and moved the
    `.profile-hero h1` style rule to `.profile-hero h2` so the visual
    is unchanged.
33. **`invite-complete.js` race: two concurrent enrollments.** The
    `if (recipient.public_key) return 409` check is TOCTOU — both
    callers could pass it before either committed. Two
    `recipient_keys` rows + two audit-log entries + two "now enrolled"
    emails to the sender. Fixed with a conditional UPDATE
    `.is('public_key', null)` — only the first caller's update
    succeeds; the second sees a null return and 409s cleanly.
34. **`release/trigger.js` race: two simultaneous quorum-crossings.**
    Two concurrent calls each see `acct.state === 'active'` and both
    write the `state.release_pending` audit row. The
    release-delivery cron (R3 #13) reads that audit timestamp to
    compute the 24h grace — duplicate rows give two timestamps to
    choose from. Fixed with a conditional UPDATE that excludes
    `release-pending`/`released`/`purged` so only the first caller
    transitions the state and writes the audit row.
35. **`release-delivery` cron: overlapping ticks send duplicate
    emails.** If a tick is invoked while the previous run is still
    in flight (manual trigger, slow tick), both pull the same
    pending account, both run the `alreadyInitiated` check (still
    empty), both insert `release_events`, both send the recipient
    email. Fixed at the DB level with a partial unique index
    `release_events_one_active_per_recipient` on
    `(account_id, recipient_id) WHERE status IN
    ('initiated','verified','delivered','opened')`. Cron handler
    catches Postgres error code `23505` (unique_violation) and skips
    cleanly. Refused/expired statuses are excluded so a recovery
    resend still works.
    Migration: [20260509000001_release_event_uniqueness.sql](supabase/migrations/20260509000001_release_event_uniqueness.sql).
36. **`check-ins` cron step 1: overlapping ticks send duplicate
    reminders.** Two ticks both pull the same `dueAccounts` (the
    `lte('next_reminder_at')` filter doesn't atomically claim).
    Fixed with a conditional UPDATE on
    `(reminder_step = oldStep AND next_reminder_at <= NOW)` BEFORE
    sending — the second tick claims zero rows and skips.
37. **`check-ins` cron step 2: overlapping ticks double-fire stasis
    transition.** Same pattern: two `stasis-began` emails + two
    `missed-checkin` release signals (which then push that account
    closer to quorum from a single missed-checkin event). Fixed by
    moving the state UPDATE to the top of the loop body and gating
    on `state = 'active'`.

**Tests added** — [tests/a11y.spec.js](tests/a11y.spec.js) (10 tests)
- Every page has `<html lang="…">`
- Every interactive input/textarea/select has an accessible name
- dashboard.html has at least one h1
- Every `<img>` has an `alt` attribute
- Every `<button>` has either text content, `aria-label`, or `title`
- Schema declares the partial unique index for release_events
- Cron handles 23505 cleanly
- Cron uses conditional claims for reminder + stasis transitions
- Trigger uses conditional state claim on quorum
- Invite-complete uses `is('public_key', null)` claim

**6-round summary**

37 bugs across 6 rounds; 60+ tests across
[smoke](tests/smoke.spec.js), [errors](tests/errors.spec.js),
[stress](tests/stress.spec.js), [security](tests/security.spec.js),
[quality](tests/quality.spec.js), [a11y](tests/a11y.spec.js). Cron
ticks now safe under overlap, mutating endpoints idempotent under
concurrency, every form labeled.

### Round 7 (2026-05-14) — correctness, durability & partial-failure handling

R6 closed the obvious cron-overlap races on steps 1 and 2 of `check-ins`
plus the quorum-crossing in `release/trigger`. This round picked up the
threads R6 left, plus the state-machine logic, recovery flows, and
operational table growth that hadn't been seriously audited before.

**Bugs fixed**

38. **`api/recipient/verify.js` passkey path used `payload.eventId` as the
    WebAuthn challenge.** WebAuthn's whole point is single-use random
    challenges — using the predictable, long-lived event id meant a
    captured assertion could be replayed against `/api/recipient/verify`
    for the lifetime of the release token (90 days). The counter-bump
    defence wasn't a real backstop because the same select() didn't pull
    the row's `id` column, so the subsequent `update('webauthn_credentials',
    cred.id, …)` was effectively `eq('id', undefined)` and matched
    zero rows. Fix: pull the assertion's `credential.id`, look up the
    matching cred row by `credential_id` (also fixes recipients with
    multiple enrolled devices — the old code picked whichever was
    `last_used_at` most recently), read the real challenge from
    `webauthn_challenges` (populated by `/api/passkey/authenticate-options`),
    enforce a 5-minute window, delete the challenge after a successful
    verify so it can't be replayed.
39. **`api/passkey/{authenticate,register}-verify.js` BYTEA round-trip
    was broken.** authenticate-options stores `Buffer.from(options.challenge)`
    where options.challenge is already a base64url-encoded string —
    BYTEA then holds the UTF-8 bytes of that string. PostgREST returns
    BYTEA as `\x...` hex (acknowledged elsewhere in the codebase: see
    fragments.js byteaToString). `Buffer.from(cached.challenge).toString('base64url')`
    therefore yielded "base64url of the UTF-8 bytes of the hex string of
    the UTF-8 bytes of the original challenge" — never the original
    challenge. Added a `byteaToBase64Url()` helper that handles Buffer,
    `\x...` hex, and plain string shapes, then routed the
    `expectedChallenge` through it in both register-verify and
    authenticate-verify. R1 #3/#4 fixed the same pattern in fragments.js;
    the passkey endpoints were silently broken by an analogous bug.
40. **`api/release/trigger.js` allowed verifier-token callers to fire
    `manual-executor` signals.** Combined with `verifier-attestation`,
    a single verifier could contribute two of the three distinct signal
    types required for quorum — collapsing a 3-of-N council vote into a
    2-of-N council vote. Tightened the verifier check to
    `signal !== 'verifier-attestation'`. `manual-executor` is reserved
    for the legal-executor flow.
41. **`api/release/trigger.js` internal-secret check could crash on
    multi-byte UTF-8 headers.** `string.length` is UTF-16 code units;
    `Buffer.from(str)` is UTF-8 bytes. A header whose char count matched
    the secret's but whose byte count didn't blew up inside
    `timingSafeEqual` with an uncaught throw. Switched to comparing on
    the encoded `Buffer` byte lengths.
42. **`api/recipient/redeem.js` first-open evidence merge overwrote
    `dispatched_at`.** The select() didn't include `evidence`, so
    `{ ...(event.evidence || {}), first_opened_at }` evaluated to just
    `{ first_opened_at }` — the cron's dispatched_at audit field was
    lost on every recipient's first click. Fix: include `evidence` in
    the select, gate the write on `!event.evidence?.first_opened_at`
    so re-opens don't tick the timestamp.
43. **Four endpoints wrote raw `X-Forwarded-For` into `audit_log.ip`
    (INET).** Multi-proxy XFF is a CSV like `"1.2.3.4, 5.6.7.8"` —
    Postgres INET rejects the CSV, the surrounding try/catch swallows
    the error, and the audit row is silently dropped. Added a
    `clientIp(req)` helper to `_lib/config.js` that picks the first
    hop, and routed `account/delete.js`, `account/cancel-delete.js`,
    `account/checkin.js`, `audit/log.js` through it.
44. **`api/account/checkin.js` happily resurrected `released` and
    `purged` accounts.** A user clicking the dashboard check-in button
    after their vaults had been delivered (state=released) or after
    their data was wiped (state=purged) silently flipped state back to
    `active` — the recipients had already gotten their emails; the
    archive was gone; an active-looking state was a lie. Added a guard
    that returns 409 for both terminal states.
45. **`api/cron/check-ins.js` step 3 (long-pause transition) had no
    conditional state claim.** Same pattern R6 fixed for steps 1 and 2:
    two overlapping ticks pulled the same `stasisExpired` cohort, both
    fan-out the verifier notification emails, both wrote the
    `state.long_pause` audit row. Fixed with a conditional UPDATE
    gated on `state='stasis'`.
46. **`api/cron/check-ins.js` step 4 (final-notice) had no conditional
    state claim.** Two overlapping ticks both sent the final-notice
    email and both wrote the `state.final_notice` audit row. Fixed with
    a conditional UPDATE gated on `state='long-pause'`.
47. **`api/cron/check-ins.js` step 5 (inactivity-purge) had no
    conditional state claim and only deleted two of the eight child
    tables.** The R6 release_events partial unique index didn't help
    here — purge doesn't insert into release_events. Two overlapping
    ticks ran the destructive deletes against the same account. Also,
    the inactivity-purge keeps the `accounts` row (state='purged') so
    FK cascades do *not* fire — but only `media` and `posts` were being
    deleted explicitly. `recipient_keys`, `recipients`, `verifiers`,
    `sessions`, `push_subscriptions`, `webauthn_credentials` (and
    sensitive crypto material in particular) lingered forever. Fixed
    the claim, expanded the delete fan-out, kept `release_signals` and
    `release_events` because they're the dead-man's-switch trail and
    `audit_log` because compliance.
48. **`api/cron/check-ins.js` step 3 verifier email injected raw
    user-supplied display names.** A user whose `full_name` contained
    HTML would have it executed in any verifier's HTML-rendering inbox.
    Low blast-radius (one recipient at a time, email clients sandbox
    aggressively) but real. Added an `escHtml()` helper at the bottom
    of the file, wrapped `v.name` and `acct.full_name`.
49. **`api/cron/purge-accounts.js` parallel-deleted with one FK that
    didn't cascade.** `release_events.recipient_id` had no
    `ON DELETE` clause (defaulted to NO ACTION), so deleting `recipients`
    in parallel with `release_events` sometimes failed depending on
    which finished first. Fix: serialize the deletes in a sensible
    order (children before parents), and add an `ON DELETE SET NULL`
    on `release_events.recipient_id` so a future surgical recipient
    delete from the operator console isn't blocked by historical
    release_events. Migration:
    [20260514000001_round7_helpers.sql](supabase/migrations/20260514000001_round7_helpers.sql).
50. **`api/cron/purge-accounts.js` had no conditional state claim either.**
    Same race as the inactivity-purge. Added a conditional UPDATE on
    `scheduled_purge_at` so only the first tick proceeds.
51. **`api/stripe/webhook.js` had no idempotency dedup.** Stripe retries
    any non-2xx delivery (and occasionally a slow 2xx). The same
    `event.id` arriving twice for `customer.subscription.deleted`
    inserted two `release_signals` (billing-lapse) rows; arriving twice
    for any event duplicated `audit_log` entries. Added a
    `processed_webhook_events` table (PK `(provider, event_id)`) and a
    short-circuit on 23505. New rows are pruned daily after 30 days
    (Stripe stops retrying long before that).
52. **`webauthn_challenges` had no cleanup.** Every register/authenticate
    ceremony inserts a row, and nothing removed expired ones — the
    table grew without bound. Added
    `cleanup_webauthn_challenges(retention_minutes INT)` to schema.sql
    and the migration, invoked daily from `purge-accounts` cron after
    the existing sessions cleanup.
53. **`api/passkey/authenticate-options.js` interpolated `identifier`
    into a PostgREST `.or()` filter without validation.** A specially-
    crafted identifier containing `,` or `)` could break out of the
    intended filter shape and widen the query. Identifier should only
    ever be a UUID — added a strict regex gate before the .or() call.

**Tests added** — [tests/correctness.spec.js](tests/correctness.spec.js) (~20 tests)

- All three new conditional state claims in check-ins.js (steps 3, 4, 5)
- escHtml() wraps verifier.name and account.full_name in step 3
- Inactivity-purge explicitly deletes all eight child tables
- purge-accounts.js claims the row, orders deletes correctly, runs
  the two new cleanup RPCs
- Stripe webhook inserts the dedup row, returns 200 + `deduped:true`
  on 23505
- Recipient verify.js uses webauthn_challenges + matches credential
  by assertion id + includes id in the select + burns the challenge
- Release trigger forbids manual-executor from verifiers
- Internal-secret check uses byte-length comparison
- redeem.js select includes evidence; first_opened_at gated on absence
- Four endpoints use clientIp(req); helper exists with CSV split
- Checkin.js refuses released/purged accounts
- authenticate-options validates identifier as UUID before .or()
- Round 7 migration exists and is non-trivial
- processed_webhook_events + cleanup_webauthn_challenges are present
  in both schema.sql and the migration
- release_events.recipient_id is ON DELETE SET NULL in schema.sql
- release-delivery audit detail carries sent/failed/skipped breakdown
- send-failure path preserves dispatched_at via spread merge

**7-round summary**

53 bugs across 7 rounds; ~80 tests across
[smoke](tests/smoke.spec.js), [errors](tests/errors.spec.js),
[stress](tests/stress.spec.js), [security](tests/security.spec.js),
[quality](tests/quality.spec.js), [a11y](tests/a11y.spec.js),
[correctness](tests/correctness.spec.js). Every cron step now claims
its row before acting; passkey verification uses real challenges and
the correct credential; webhook deliveries dedupe; XFF parses safely;
two long-running tables get pruned daily; FK cascades match the
purge order.

### Round 8 (2026-05-14) — auth-bypass sweep + webhook signature fail-mode

R7 chased data-integrity and partial-failure paths. R8 walked the
endpoints R7 didn't open and looked for the simplest possible auth
mistakes: client-trusted flags, fail-open signature checks, and rows
that aren't scoped to their owner. The verifier-portal flow turned out
to have a full server-side auth bypass that nothing previously had
exercised. That was the headline find.

**Bugs fixed**

54. **`api/verifier/attest.js` trusted `assertion.verified` from the
    request body.** The endpoint reads `{ caseId, choice, assertion }`;
    pre-R8 the gate was literally
    `if (!assertion.verified || !assertion.identityId) return 401`.
    Any caller who knew (or guessed) a verifier UUID could POST
    `{ assertion: { verified: true, identityId: <uuid> } }` and have
    the server treat it as a verified attestation. They could then
    fire `alive-well` (resurrect a Stasis'd account about to fire),
    `alive-incapacitated` (extend Stasis to keep a real death buried),
    or `release` (contribute to quorum and trigger delivery).
    **Fix**: pivot auth to the signed verifier token (same HMAC the
    cases endpoint already verifies — `iss=leaf-verifier`,
    `verifierIds`, `exp`). The token's verifierIds are intersected
    with the target account's active verifiers; if no row falls in
    that intersection, 403. Added a per-verifier rate limit, a strict
    `case_<uuid>` shape check on `caseId`, and ditched the
    `assertion`-as-auth path entirely (the WebAuthn evidence can
    still ride along inside `release_signals.evidence` for the audit
    trail, but it is no longer authoritative).
55. **`api/verifier/attest.js` could resurrect terminal accounts.**
    `alive-well` and `alive-incapacitated` both did unconditional
    `update(accounts, …)` — a late attestation on a `released` or
    `purged` account would set `state` back to `active` or `stasis`,
    leaving the audit trail nonsensical (recipients already got
    their emails). Added a pre-flight `state in (released,purged)`
    guard returning 409, and the state UPDATEs themselves now use
    `.not('state', 'in', '(released,purged)')` so any race still
    resolves correctly.
56. **`api/verifier/attest.js` quorum-cross had no conditional state
    claim.** R6 #34 fixed the same race in `release/trigger.js` but
    the verifier-attest path was missed because nothing had tested
    it under concurrency. Two simultaneous attestations both saw
    `distinct.size >= 2`, both wrote `state.release_pending` audit
    rows — the release-delivery cron then had two timestamps to
    choose from for the 24h grace window. Fixed with the same
    conditional UPDATE pattern: only the first crosser wins.
57. **`api/email/webhook.js` failed open when `RESEND_WEBHOOK_SECRET`
    was unset.** The gating line was `if (secret && !verifySvixSignature(...))` —
    when the env var was missing the conjunction short-circuited and
    every unsigned request was accepted. An attacker who learned the
    webhook URL could POST forged bounce/complaint events for any
    email address and that address would land permanently in
    `email_suppressions`, blocking real deliveries to that recipient.
    Fixed: missing secret returns 503 ("Webhook not configured —
    set RESEND_WEBHOOK_SECRET") instead of bypassing verification.
58. **`api/sessions/touch.js` allowed cross-account session-row hijack.**
    Sessions PK is just `id`, not `(account_id, id)`. The handler
    upserted `onConflict: 'id'`, so anyone who learned (or guessed —
    the id format `d_<base36>{4,60}` is small) another user's device
    id could send a touch request that flipped that row's
    `account_id` to themselves. Read paths use RLS by `account_id`, so
    the victim's "Trusted devices" list silently lost the row. Fixed
    with a write-or-insert pattern: UPDATE scoped by
    `(id, account_id=current_user)`; if zero rows match, INSERT a
    fresh row; on `23505` (id already owned by someone else) return
    409 so the frontend regenerates the local id.
59. **`api/verifier/cases.js` returned cases for revoked verifiers.**
    The query did `in('id', payload.verifierIds)` with no status
    filter. A verifier whose row had been revoked (e.g. the account
    holder rotated them out) retained case visibility for the lifetime
    of the magic-link token (24h). Fixed by adding `.eq('status', 'active')`.
60. **`api/verifier/cases.js` didn't validate the verifierIds shape.**
    A forged token (impossible without the HMAC secret, but defense
    in depth) — or simply a misformed token — could carry an
    arbitrarily large or non-array `verifierIds`. Now requires an
    array of length 1–100 and returns 401/400 otherwise. Same
    bound applied in `attest.js` token verification.
61. **`api/verifier/sign-in.js` accepted any-shape `email`.** The body
    `email` had no validation: an object value would JSON-stringify
    into the token's payload and into the rate-limit identity
    (`'email:' + String(emailObj).toLowerCase()` = `email:[object object]`
    — every malformed request shared one rate-limit bucket). Added
    a basic email-format regex plus a `typeof === 'string'` guard,
    and the token now carries the normalized lowercase `trimmedEmail`
    so downstream consumers see a canonical value.
62. **`api/storage/sign-upload.js` accepted client-supplied `contentType`.**
    Fragments are always opaque AES-GCM ciphertext, but the handler
    let callers pass any value (defaulting to `application/octet-stream`).
    SigV4 doesn't sign the Content-Type when SignedHeaders=host, so
    the server didn't enforce it — but the browser still sends it
    on the PUT, and a hostile caller could upload `text/html` or
    `image/svg+xml` fragments. If a bucket is ever misconfigured to
    serve publicly, the upload becomes a confused-deputy XSS / phish
    vector. Pinned to `application/octet-stream` server-side.
63. **`api/recipient/invite-complete.js` self-notification email
    contained an XSS path.** The sender notification used
    `${recipient.name}` raw in HTML, where recipient.name is
    user-supplied (by the sender, going back to the sender, so the
    blast radius is self-XSS — but a hostile email client could
    still execute markup before the sender realized it was their
    own content). Added a local `esc()` helper and routed
    `recipient.name`, `cfg.brand?.name`, and `cfg.meta?.domain`
    through it.
64. **`verifier.html` DOM-XSS via `${escapeHtml(c.accountName)}` inside
    a JS string literal.** The case-card rendering had
    `onclick="openAttestation('${c.id}', '${escapeHtml(c.accountName)}')"`.
    `escapeHtml` is correct for HTML *content*, but a JS string
    literal inside an HTML attribute is a different context: a name
    like `Bob'); alert(1); ('` becomes `Bob&#39;); alert(1); (&#39;`
    after the helper, then the browser HTML-decodes back to the
    string-breakout form when it parses the onclick. Replaced with
    `data-act` / `data-case-id` / `data-account-name` attributes and
    a single `addEventListener('click', …)` on the container — every
    attribute value goes through `escapeHtml` and never reaches a JS
    parser.
65. **`verifier.html` attestation POST didn't forward the magic-link
    token.** After R8 #54 made `token` required server-side, the
    portal would 401 on every attestation submit. Added `token` to
    the `/api/verifier/attest` request body alongside the existing
    `assertion` (which is now audit-evidence only).

**Tests added** — [tests/auth-bypass.spec.js](tests/auth-bypass.spec.js) (~16 tests)

- Verifier attest: no `!assertion.verified` gate; HMAC verifier function
  present; intersect token verifierIds × account_id × status=active;
  refuse released/purged; alive-* transitions exclude released/purged;
  quorum claim excludes release-pending/released/purged; `case_<uuid>`
  shape check; rate limit bucket exists
- Email webhook: no `secret && ...` short-circuit; 503 + "Webhook not
  configured" copy present
- Sessions touch: no `onConflict: 'id'` upsert; update is account-
  scoped; insert handles 23505 with a clean 409
- Verifier cases: status=active filter; bounded verifierIds shape
- Verifier sign-in: typeof string check; EMAIL_RE regex; token carries
  `trimmedEmail`
- Sign-upload: `contentType` is a const, not destructured from body
- Invite-complete: `safeName` is used in the HTML; raw `${recipient.name}`
  next to "has completed enrollment" no longer present

### Round 9 (2026-05-15) — frontend hardening

R7 + R8 swept the server side. R9 walked the static-site half: anywhere
that touches user-authored content, anywhere `innerHTML` meets a
template literal, the service-worker's deploy-time fragility, and the
fragment-encoding path that everyone assumed worked because their test
posts were short.

**Bugs fixed**

66. **`vault-crypto.js` `bytesToB64` / `_b2b64` crash on long posts.**
    Both helpers were `btoa(String.fromCharCode(...b))`. The spread
    pushes every byte as a separate function argument; V8 caps
    function arity around ~125,000 and the spread throws "Maximum
    call stack size exceeded" past that. The IV sites are tiny (12
    bytes) so they worked in development, but `postSave` runs
    `bytesToB64(ciphertext)` on the full encrypted post envelope —
    any post above ~125 KB crashed at save time. README explicitly
    advertises envelopes up to ~1 MB. Added a `_bytesToB64Chunked`
    helper using `String.fromCharCode.apply(null, subarray(i, i+0x8000))`
    in 32 KB slices and routed both `_b2b64` and `bytesToB64` through it.
67. **`recipient-crypto.js` `b2b64` had the same shape.** Today every
    caller passes ≤ 200 bytes (SPKI keys, wrapped DEKs) so the bug
    was latent — but if anyone later wraps the post envelope itself
    rather than just the DEK, the spread would crash. Applied the
    same chunked-encoding helper. Convention-by-convention with
    vault-crypto so an audit reading either file sees the same shape.
68. **`inbox.html` preview-as-recipient rendered sender-authored HTML
    raw.** `composer.js` stores `block.html = el.innerHTML` from a
    contentEditable region. Paste into that element preserves
    arbitrary markup; browsers strip `<script>`-via-innerHTML on
    insert but `<img src=x onerror=…>` still fires. The preview path
    (line 753 area) interpolated `${item.html}` directly into the
    page — letting any pasted-in payload run JS in the sender's own
    browser. Self-XSS today, but extends to recipient-XSS the moment
    the real release flow renders text blocks (which is documented
    as a forthcoming feature). Added a 50-line allowlist sanitizer
    (`sanitizeAuthoredHtml`): DOMParser → element walk → tag
    allowlist (formatting tags only) + attribute allowlist (`style`
    globally, `href/target/rel` for anchors) + URL gate against
    `javascript:` / `data:` / `vbscript:`. Anchors get `target=_blank`
    + `rel=noopener noreferrer` forced.
69. **`admin.html` operator users-table template was XSS-ready for
    live data.** The table currently renders demo data (`users_list`
    is a hardcoded array), so today's bug is latent — but the
    `loadReal()` stub right next to it is wired to hydrate from
    `/api/admin/stats`, at which point every field (`u.name`,
    `u.email`, `u.tier`, `u.signedUp`, `u.state`) becomes
    user-controlled and lands in the operator's browser via raw
    `${}` interpolation. Added an `esc()` helper and routed every
    field through it so the live-data cutover doesn't quietly
    introduce an operator-XSS.
70. **`service-worker.js` install used `cache.addAll` with a
    swallowed `.catch(() => {})`.** `addAll` is all-or-nothing — if
    any one URL 404s mid-deploy (e.g., a stale tab opens with the
    new SW spec but a file hasn't propagated yet), the *entire*
    shell cache stays empty and the user has no offline shell until
    the next install fires. Replaced with
    `Promise.allSettled(SHELL_URLS.map(u => fetch(u) → cache.put))`
    so partial success still delivers offline.
71. **`service-worker.js` `notificationclick` opened arbitrary URLs.**
    `event.notification.data?.url` was passed straight to
    `clients.openWindow`. Source values come from the server-side
    push payload today (`api/_lib/push.js`) which is server-controlled
    — but a future endpoint that lets users template their own
    notification body could otherwise route through to
    `javascript:` or off-origin URLs. Gate the value through
    `new URL(raw, self.location.origin)`, require same-origin +
    `^https?:$` protocol, and fall back to `/dashboard.html` on
    parse error.

**Tests added** — [tests/hardening.spec.js](tests/hardening.spec.js) (~10 tests)

- `vault-crypto.js` + `recipient-crypto.js` no longer use the
  spread-into-fromCharCode form; both use the chunked helper at 0x8000
- `inbox.html` has `sanitizeAuthoredHtml`; the tag allowlist excludes
  `script`/`iframe`/`object`/`embed`/`form`/`input`/`meta`/`link` and
  includes the formatting tags it's supposed to render; URL gate
  blocks `javascript:`/`data:`/`vbscript:`; the paragraph fallback
  now writes `${safe}` not `${item.html}`
- `admin.html` users table escapes name/email/state/tier/signedUp;
  raw `${u.name}` no longer appears next to `<strong>` or `class="id"`
- Service worker install uses `Promise.allSettled` (not `cache.addAll`);
  `notificationclick` validates same-origin via `new URL`/`parsed.origin`
  and restricts to `^https?:$`

**9-round summary**

71 bugs across 9 rounds; ~105 tests across
[smoke](tests/smoke.spec.js), [errors](tests/errors.spec.js),
[stress](tests/stress.spec.js), [security](tests/security.spec.js),
[quality](tests/quality.spec.js), [a11y](tests/a11y.spec.js),
[correctness](tests/correctness.spec.js),
[auth-bypass](tests/auth-bypass.spec.js),
[hardening](tests/hardening.spec.js). Sender-authored HTML is
sanitized before render, the bytes-to-base64 helpers stop crashing
on real-world post sizes, the SW recovers from mid-deploy 404s, and
notification clicks can't be coerced into off-origin or
`javascript:`-protocol jumps.

