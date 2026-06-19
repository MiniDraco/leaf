# Launch checklist

Run through this top-to-bottom before pointing real users at a Leaf
deployment. Items are ordered so each step depends only on what comes
before it. The crypto / data items live near the top because they're
the ones that bite hardest if missed.

---

## 0. Prerequisites

- [ ] You own a domain and DNS is delegated to a provider you can edit
      (Cloudflare, Route 53, etc.).
- [ ] You have a Supabase project (or self-hosted Postgres + GoTrue +
      Storage equivalent).
- [ ] You have a Resend account with the sending domain verified
      (DKIM + SPF + DMARC). Inbox-test it once before continuing.
- [ ] You have three different object-storage providers (Cloudflare R2
      + AWS S3 + Backblaze B2 is the suggested mix). One bucket per
      provider, all in **different jurisdictions** if possible.
- [ ] You have legal sign-off on the templates in `privacy.html`,
      `terms.html`, `stasis.html`. The shipped versions are placeholders.

---

## 1. Database & schema

- [ ] Apply every migration in order:
      ```
      npx supabase db push
      ```
      This runs the four 20260506 migrations plus the 20260507 ones
      (`sessions`, `account_deletion`).
- [ ] In the Supabase dashboard, confirm RLS is enabled on every table
      under `public`. The schema enables it explicitly, but a sanity
      check costs nothing.
- [ ] Smoke-test RLS: with the **anon** key, a logged-out client
      should get zero rows from `select * from accounts` and a
      permission error from any insert/update.
- [ ] Confirm the `handle_new_user` trigger exists on `auth.users`.
      Sign up through `/login.html` and watch a row appear in
      `public.accounts`.

## 2. Secrets & environment

- [ ] Copy `.env.example` to your hosting provider's environment
      variables panel. Every value marked **REQUIRED** must be set.
- [ ] Generate `LEAF_RELEASE_SECRET`, `LEAF_VERIFIER_SECRET`,
      `LEAF_INVITE_SECRET`, `LEAF_INTERNAL_SECRET`, `CRON_SECRET`
      with `openssl rand -hex 32`. **Do not reuse** any value.
- [ ] Generate VAPID keys: `npx web-push generate-vapid-keys`. Put the
      public key in **both** `.env` and `leaf-config.json` (so the
      browser can subscribe).
- [ ] `WEBAUTHN_RP_ID` matches your real domain (no protocol, no path).
      `WEBAUTHN_ORIGIN` is the full origin including https://.
- [ ] `RESEND_FROM` uses an address on a verified domain.

## 3. Configuration bake

- [ ] Open `/config.html` and fill in every field. Click each
      "Test connection" button and confirm green.
- [ ] Click **Bake** and download `leaf-config.json`. Replace the file
      in your repo and commit (or upload to your CDN if you serve it
      separately).

## 4. Deploy

- [ ] `npm run deploy:vercel` (or `:netlify`). First deploy primes
      the cron schedule.
- [ ] Confirm the four crons are listed in your Vercel dashboard:
      - `/api/cron/check-ins` — hourly
      - `/api/cron/release-delivery` — hourly (offset by 15m)
      - `/api/cron/purge-accounts` — daily at 03:30 UTC
      - `/api/cron/attest` — quarterly
- [ ] Hit `/api/health` from the public internet. Every dependency
      should report `ok`.

## 5. End-to-end smoke test

Use a throwaway Supabase project (or a test account) for this.

- [ ] **Sign-up** via `/login.html` → an `accounts` row appears.
- [ ] **Set a passphrase** in `/settings.html#security`.
- [ ] **Add a recipient** via `/recipients.html`. Provide a real email
      you control.
- [ ] **Vault a post** via `/recorder.html`. Confirm the `posts` row
      lands and the encrypted ciphertext is non-empty.
- [ ] **Open the recipient invitation email** that just arrived.
      Tap the link → `/invite.html` should accept the token and walk
      through enrollment.
- [ ] **Trigger the dead-man switch manually** by setting the test
      account's `next_reminder_at` to `NOW() - interval '1 day'` and
      `reminder_step` to `4`. On the next cron tick the account moves
      to `stasis`.
- [ ] **Force a release** by inserting three distinct
      `release_signals` rows for the test account (any three of the
      five signal types). The next `release-delivery` tick should:
        - move the account to `released`
        - create one `release_events` row per recipient
        - send each recipient the appropriate `release-{package}` email
- [ ] **Open the recipient release email** → `/inbox.html` walks the
      verification flow → ciphertext decrypts to plaintext.

## 6. Account-deletion flow

- [ ] In `/settings.html#export`, click **Close my account** and type
      `DELETE`. Confirm:
        - `accounts.scheduled_purge_at` is set ~24h out
        - the `account-deletion` email arrives
- [ ] Sign in again before the 24h elapses. The dashboard's
      `cancel-delete` hook should clear the column and send the
      `deletion-canceled` email.
- [ ] Re-trigger deletion, then manually run the cron:
        ```
        curl -H "Authorization: Bearer $CRON_SECRET" https://yourdomain/api/cron/purge-accounts
        ```
      Confirm every row tied to the account (posts, media, recipients,
      sessions, push subs, webauthn creds, audit_log, signals,
      events, subscriptions) is gone, and the auth.users row is
      deleted.

## 7. Security posture

- [ ] CSP headers — confirm via `curl -I https://yourdomain.com`. The
      `X-Frame-Options`, `X-Content-Type-Options`,
      `Referrer-Policy`, and `Permissions-Policy` headers all appear.
- [ ] HTTPS only. No mixed content. Run through
      [securityheaders.com](https://securityheaders.com).
- [ ] Test that a logged-out POST to `/api/account/delete` returns
      401, not 200.
- [ ] Test that a logged-in user A cannot read user B's posts via
      RLS — try to `select` directly with a known UUID using A's
      JWT.
- [ ] Run `npm test` (Playwright) and confirm green.

## 8. Crypto end-to-end

This is the part the README is honest about — the default fragmentation
is a thirds-split, not Shamir Secret Sharing. Before live data:

- [ ] **Decide** whether the thirds-split is acceptable for your
      threat model, or swap in Shamir (the `secrets.js-grempe`
      package is already in `package.json`).
- [ ] Round-trip test: encrypt a known plaintext, write fragments to
      all three buckets, delete the local copy, fetch fragments,
      decrypt, byte-compare. Automate this and add it to CI.
- [ ] Cold key custody: the README admits the current flow derives
      the key purely from passphrase. If your offering claims hardware
      key custody or council signing, **wire that before launch** —
      don't ship a promise you can't deliver.

## 9. Operational

- [ ] Set up uptime monitoring (Uptime Robot, Pingdom, or your
      provider's built-in) on `/api/health` at 1-minute intervals.
- [ ] Wire `ADMIN_ALERT_EMAIL` to a paging service (Pagerduty,
      Opsgenie, or just SMS via Twilio).
- [ ] Review Resend's bounce / complaint webhook. A 1% complaint
      rate gets you suspended — invest in proper preference centres
      and unsubscribe links.
- [ ] Schedule quarterly disaster-recovery drill: simulate losing one
      storage node and confirm 2/3 fragments still recover. (If you
      stayed with thirds-split this won't work — see crypto item.)

## 10. Legal / governance

- [ ] Privacy policy reviewed by a real lawyer in your jurisdiction.
- [ ] Terms of service ditto.
- [ ] Stasis clause and release authorization signed by founders
      and executors.
- [ ] Council members named, signed agreements on file. The
      attestation flow assumes ≥2 of N signatures — make sure N ≥ 3.
- [ ] Backup of the `.env` and `leaf-config.json` stored in a
      different physical location (e.g. a paper printout in a safe).
- [ ] Decide and **document** what happens to the company itself if
      you (the operator) die. Recursion is the whole point.

---

When every box is checked, you're ready. Welcome to live.
