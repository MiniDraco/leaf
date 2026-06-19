# Supabase setup for Leaf

Two paths. Pick the one that fits where you are.

- **A. Local development** — entirely on your laptop, no internet needed, free forever. Best for building and testing before showing anyone.
- **B. Hosted production** — a real Supabase project with a public URL. Best for deploying to actual users.

You'll typically do **both**: build locally, then push the same schema to a hosted project when ready.

---

## A. Local development (5 minutes)

### What you need

- **Docker Desktop** installed and running. ([Get it here](https://docs.docker.com/get-docker/) — free.)
- **Node.js 18+** (you probably already have this).

That's it. The Supabase CLI handles everything else.

### Step 1 — Install the Supabase CLI

```bash
# Windows (PowerShell, with scoop)
scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
scoop install supabase

# macOS (with Homebrew)
brew install supabase/tap/supabase

# Linux / cross-platform (npm)
npm install -g supabase
```

Verify it works:

```bash
supabase --version
```

### Step 2 — Start the local stack

From the Leaf project root:

```bash
supabase start
```

First run will pull a few Docker images (~2 minutes). When it's done, you'll see:

```
Started supabase local development setup.

         API URL: http://127.0.0.1:54321
     GraphQL URL: http://127.0.0.1:54321/graphql/v1
          DB URL: postgresql://postgres:postgres@127.0.0.1:54322/postgres
      Studio URL: http://127.0.0.1:54323
    Inbucket URL: http://127.0.0.1:54324
      JWT secret: super-secret-jwt-token-with-at-least-32-characters-long
        anon key: eyJhbGciOiJIUzI1NiI...        ← copy this
service_role key: eyJhbGciOiJIUzI1NiI...        ← and this
```

The schema in `supabase/migrations/` is applied automatically. The seed in `supabase/seed.sql` runs too.

### Step 3 — Drop the values into Leaf's setup wizard

Open `config.html` in your browser. In the **Auth** section:

1. Click the **"Local"** tab.
2. Click the **Quick-fill local dev** button — this auto-pastes the well-known local URLs and keys.
3. (Optional) **Test connection** — should turn green immediately.

Now sign up at `/login.html`. You'll see the user appear in **Studio** at `http://127.0.0.1:54323`.

### Useful commands

```bash
supabase status         # see what's running and the keys
supabase stop           # stop the stack (data persists)
supabase db reset       # wipe DB and re-apply migrations + seed
supabase db diff -f my_change   # generate a new migration from changes you made in Studio
supabase migration new my_change  # create an empty migration file
```

### Where local data lives

- Database files: Docker volume `supabase_db_leaf` (survives `supabase stop`)
- Email inbox (Inbucket): `http://127.0.0.1:54324` — every signup confirmation lands here, no real mail sent

---

## B. Hosted production (10 minutes)

### Step 1 — Create the project

1. Go to [supabase.com](https://supabase.com) and sign in (free tier is fine to start).
2. Click **New project**.
3. Name it whatever you like. Pick a region close to your users.
4. Set a strong database password — **save it in a password manager**, you'll need it for migrations.
5. Wait ~2 minutes for the project to provision.

### Step 2 — Apply the schema

Two ways. Pick one.

**Option A — Paste it (no CLI required, easiest)**

1. In Supabase, open **SQL Editor** (left sidebar).
2. Click **New query**.
3. Open `supabase/schema.sql` in your editor, copy everything, paste it in.
4. Click **Run**. You should see "Success. No rows returned."
5. Open **Table Editor** to confirm the 9 tables exist.

**Option B — Push from CLI (better for ongoing changes)**

```bash
supabase login                          # opens browser to sign in
supabase link --project-ref <YOUR_REF>  # find ref in your project URL
supabase db push                        # applies all migrations
```

### Step 3 — Configure Auth

In your Supabase dashboard:

1. **Authentication → Providers → Email**: enable email + password. Toggle "Confirm email" to your preference (off = faster onboarding, on = safer).
2. **Authentication → URL Configuration**:
    - **Site URL**: your production domain, e.g. `https://yourdomain.com`
    - **Redirect URLs**: add `https://yourdomain.com/login.html`, `https://yourdomain.com/dashboard.html`
3. (Optional) **Authentication → Providers → Google / Apple**: enable for OAuth signups. Each provider has a "How to set up" link with step-by-step instructions.

### Step 4 — Grab your keys

In Supabase: **Project Settings → API**.

You need four values. The first two are public; the last two are secret.

| Where it goes | What it is | Where to find it |
|---|---|---|
| **`leaf-config.json`** (public) | Project URL | Top of API settings page |
| **`leaf-config.json`** (public) | `anon` / `public` key | "Project API keys" section |
| **Server env var** `SUPABASE_SERVICE_ROLE` (secret) | `service_role` key | Same section — click the eye to reveal |
| **Server env var** `SUPABASE_JWT_SECRET` (secret) | JWT secret | Scroll down to "JWT Settings" |

Plus from **Project Settings → Database**:

| Where it goes | What it is | Where to find it |
|---|---|---|
| **Server env var** `SUPABASE_DB_PASSWORD` (secret) | The DB password you set in Step 1 | You saved this, right? If not, reset it here. |

### Step 5 — Drop the values into Leaf's setup wizard

Open `/config.html`. In the **Auth** section, click the **"Hosted"** tab and paste the four values into the boxes. Click **Test connection** — green means good. Click **Bake** when you're ready.

The bake produces `.env.example` listing every server-side secret you need to add to your hosting provider's environment variables panel (Netlify: Site settings → Environment / Vercel: Project Settings → Environment Variables).

---

## What gets created in your database

The schema (`supabase/schema.sql`) creates 9 tables, all behind row-level security:

| Table | Holds |
|---|---|
| `accounts` | One row per user. State machine for the dead-man's switch lives here. |
| `recipients` | People who'll receive vaults on release. |
| `posts` | Encrypted post envelopes (block content). |
| `media` | One row per encrypted media file with three fragment URLs. |
| `verifiers` | Cross-verifiers who can attest your status. |
| `release_signals` | Append-only log of switch signals. |
| `release_events` | Append-only log of actual releases. |
| `audit_log` | Append-only audit trail. |
| `subscriptions` | Stripe subscription state synced via webhook. |

Plus a trigger that automatically creates an `accounts` row when a Supabase user signs up, and triggers that maintain `updated_at` columns.

---

## Switching between local and hosted

You can run both. The setup wizard remembers which mode you're in. To switch:

1. Open `/config.html`.
2. In the Auth section, click the other tab.
3. Click **Bake** to update `leaf-config.json`.
4. Reload your app pages — they'll connect to the new endpoint.

For local dev, no further action needed. For hosted, also update your hosting provider's env vars.

---

## Common problems

- **"Failed to connect to local Docker daemon"** — Docker Desktop isn't running. Open it.
- **"Port 54321 already in use"** — another Supabase instance is running. `supabase stop` first.
- **Hosted: "permission denied for table accounts"** — RLS is on but you're querying without an auth token. The service_role key bypasses RLS; the anon key doesn't. Use the right one for the call.
- **`auth.uid()` returns null** — you haven't signed in, or the JWT isn't being sent in the `Authorization` header.
- **Local dev keys are committed to my repo** — that's fine. The local Supabase keys are well-known, public, and only work against your local Docker setup. They give nobody access to anything real.

---

## What this gives you vs what's still local-only

After completing this guide:

- **Authentication is real.** Signup creates a row in `auth.users`. Login returns a JWT. Sessions survive page reloads, work across devices.
- **Data sync is real.** Vaulted posts, recipients, audit events all live in Postgres. A user signing in on a new device sees their full history.
- **Row-level security is real.** Even with the API keys in plain sight, no user can read another user's data.

What's still client-side only (by design):

- **Encryption keys.** Master keys never leave the user's device. We never store plaintext.
- **Encryption operations.** Browser does the AES-GCM. Server only ever sees ciphertext.
- **Fragment storage.** The DB holds *URLs* to fragments; the bytes themselves live in your three S3-compatible buckets (configured separately in `/config.html`).
