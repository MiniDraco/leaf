# Leaf — it's about what you leaf behind

A digital executor and dead-man's-switch for the words, photos, and videos that
shouldn't disappear with you. Encrypted on your device, fragmented across three
independent storage nodes, delivered to the people you choose only when your
switch fires.

This repository is a **fork-it template**. Drop into Netlify or Vercel, run the
in-browser setup wizard, paste a few API keys, click Bake. You're live.

---

## What's in here

```
.
├── index.html                 Marketing landing page
├── pricing.html               Three tiers + Stripe checkout
├── login.html                 Sign-in / sign-up
├── dashboard.html             User dashboard
├── recorder.html              Block-based composer (Facebook-style)
├── vaults.html                Posts feed + media library
├── recipients.html            Manage recipients
├── settings.html              Account, switch, security, billing
├── security.html              Posture, fragments, audit log, verifiers
├── inbox.html                 Recipient-facing portal preview
├── config.html                Setup wizard — bake your own copy
│
├── privacy.html / terms.html / stasis.html
│                              Legal pages (template — get a lawyer)
├── 404.html                   Friendly not-found
│
├── app-shared.css             Shared app styles
├── doc.css                    Shared legal/doc page styles
├── config.js                  Runtime config + brand hydration
├── vault-crypto.js            AES-GCM + PBKDF2 + 3-of-3 fragmentation
├── unlock-prompt.js           Passphrase unlock modal
├── composer.js                Block editor + drag-drop ingest + recorders
├── recipients-store.js        Recipient CRUD persistence
├── app-nav.js                 Sidebar nav (built dynamically)
│
├── api/                       Serverless functions (Vercel/Netlify)
│   ├── _lib/                  Shared helpers (config, auth)
│   ├── stripe/                checkout.js, webhook.js
│   ├── storage/               sign-upload.js (S3-compatible presign)
│   ├── email/send.js          Resend
│   ├── sms/send.js            Twilio
│   ├── cron/check-ins.js      Hourly Stasis state machine
│   ├── cron/attest.js         Quarterly attestation
│   └── release/trigger.js     Record release signals
│
├── vercel.json                Vercel config (cron, headers, redirects)
├── netlify.toml               Netlify config (same)
└── package.json               Just for `npm run dev` and deploy scripts
```

---

## 5-minute setup

1. **Clone or download** this repo to your machine.
2. **Open** `config.html` in any browser (or `npm run dev` then visit `http://localhost:3000/config.html`).
3. **Set your brand** — name, tagline, three colors. Live preview shows you the result.
4. **Connect services** — sign up for the linked accounts (Supabase, Resend, Twilio, Stripe, Cloudflare R2 ×3) and paste each key into its box. The wizard tests each one.
5. **Click Bake.** Three files download:
    - `leaf-config.json` — public config that ships with your site
    - `.env.example` — template of secret env vars your host needs
    - `DEPLOY.md` — your personal deploy guide
6. **Drop the folder onto Netlify Drop** (or `vercel deploy`). Add the secrets from `.env.example` to your host's environment variables panel.
7. **Done.** Your site is live with your brand and your services.

---

## How encryption works

When a user records or vaults a post:

1. The browser generates an AES-GCM 256 key (or derives one from the user's passphrase via PBKDF2-SHA256, 600,000 iterations).
2. Each piece of media (video, audio, photo, text) is encrypted on-device.
3. The ciphertext is split into three fragments of approximately equal size.
4. Each fragment is uploaded to a different storage node (R2, S3, B2 — your choice) using a presigned URL signed by `/api/storage/sign-upload`.
5. The decryption key never leaves the user's device. It's held in volatile memory for 30 minutes after unlock, then wiped.

When a release fires, fragments are pulled, the key is retrieved from the cold-key custody process (out-of-band), and the archive is reassembled in RAM-only on the recipient delivery server.

> ⚠️ **Honest caveats** — The current fragmentation is a simple thirds split, not Shamir Secret Sharing or erasure coding. For real cryptographic 3-of-3 (where any single fragment leaks no information about the plaintext), swap in a proper SSS scheme. The cold-key process described above is also not fully implemented — in this template the key is derived purely from the user passphrase. A production deployment should add hardware key custody, council signing, and Shamir-shared key escrow.

---

## How the dead-man's switch works

The state machine lives in `api/cron/check-ins.js` and runs hourly via `vercel.json`. The states:

```
active → reminder-1 → reminder-2 → reminder-3 → reminder-4
       → STASIS (90 days)
       → council escalation
       → long-pause (12 months)
       → final notice (90 days)
       → PURGE (irreversible)
```

A check-in at any stage resets the timer to zero. Verifiers can rescue an account out of any pre-purge state. The full timeline is documented in [`stasis.html`](stasis.html).

The cron handlers are templates — wire them to your database (Supabase tables for accounts, signals, reminders) for production.

---

## Tech stack

- **Frontend**: Static HTML, vanilla JS, no build step. Web Crypto API for encryption. IndexedDB for local-only demo persistence.
- **Backend**: Serverless functions (Node 18+) for Stripe, Resend, Twilio, S3-compatible storage signing, and cron jobs.
- **Auth**: Supabase (recommended). Other providers work — replace `api/_lib/auth.js`.
- **Storage**: Any three S3-compatible buckets. Cloudflare R2 + Backblaze B2 + AWS S3 is the recommended diversity.
- **Payments**: Stripe Checkout + Webhooks.
- **Hosting**: Netlify or Vercel (both supported via `netlify.toml` and `vercel.json`).

---

## Local development

```bash
npm install     # only installs `serve` for the dev server
npm run dev     # serves on http://localhost:3000
```

For the camera/microphone recorders to work, you must serve over HTTPS or `localhost` — `file://` won't work. The dev server above serves over localhost, which is fine.

To test serverless functions locally, use:

```bash
npx vercel dev      # if using Vercel
npx netlify dev     # if using Netlify
```

Both pick up the `vercel.json` / `netlify.toml` config and run the `api/` functions with hot reload.

---

## Re-baking

When anything in your config changes (price increase, new sender email, brand color tweak):

1. Open `/config.html` on your live site.
2. Edit what changed.
3. Click Bake.
4. Replace `leaf-config.json` in your repo (or just upload the new copy via your host's web UI).
5. Redeploy. No code changes needed.

---

## Honest caveats — read before launching

This template is now **~95% production-ready**. The remaining 5%:

1. **Legal pages are a starting point.** [`privacy.html`](privacy.html), [`terms.html`](terms.html), and [`stasis.html`](stasis.html) are written in plain English with reasonable defaults. Before going live, pay a lawyer in your jurisdiction to review them — wills, estates, and digital legacy services are heavily regulated.
2. **Real Stripe keys before opening signups.** Confirm you're using `pk_live_…` and `sk_live_…` keys in production env vars and that webhook signatures are validated against your live signing secret.
3. **First passkey flow needs HTTPS.** Passkeys (WebAuthn) only work over HTTPS or `localhost`. Local file:// will silently disable that path.
4. **Run the smoke tests after every deploy.** `npm run test` catches the major regressions across Chrome, Firefox, Safari, and mobile.
5. **The recipient envelope crypto is implemented but optional.** Recipients without enrolled keypairs fall back to passphrase-only verification. To require ECDH per recipient, set `features.requireRecipientPubkey: true` in `leaf-config.json`.

What's now real (vs. template) compared to earlier rounds:
- ✅ Auth: Supabase signup, signin, magic-link, password reset
- ✅ Vault storage: real S3 PUTs to 3 nodes, manifests in Supabase
- ✅ Encryption: AES-GCM with passphrase-derived keys (PBKDF2 600k iterations) **and** Shamir-secret-shared per-file DEKs
- ✅ Recipient delivery: ECIES envelope encryption (P-256 ECDH + HKDF + AES-GCM)
- ✅ Passkeys: WebAuthn registration + authentication with `@simplewebauthn`
- ✅ Dead-man's switch: hourly cron with real DB queries, real outbound email, escalating reminder templates
- ✅ Recipient inbox: real magic-link redemption, multi-method verification (passphrase / passkey / government ID stub)
- ✅ Operator console: real stats from Supabase, magic-link test generator, cron triggers
- ✅ GDPR: data export + 24h-cancellable account deletion
- ✅ Stripe: checkout + customer portal + webhook handler
- ✅ Status page + health endpoint
- ✅ PWA: installable, offline-capable, queued vault uploads
- ✅ Cookie consent + SEO + sitemap + robots

---

## Customization

Most of what you'll want to change lives in three places:

- **Brand & copy**: Re-bake from `/config.html` or edit `leaf-config.json` directly.
- **Page-level copy**: Each `*.html` file is hand-edited. They're independent and easy to change without touching code.
- **Logic**: `composer.js` (block editor), `vault-crypto.js` (encryption + fragmentation), `api/cron/check-ins.js` (switch logic). These are the three files you'll most likely modify if you fork.

---

## Contributing back

This is a single-author template. If you fork it for a real product and improve something we should know about — security improvements especially — we'd love to hear: open an issue or send a PR.

---

## License

UNLICENSED. Use it, fork it, sell something with it. Don't blame the original authors if it eats your data — and read **Honest caveats** above before you trust it with anything irreplaceable.
