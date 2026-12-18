# Pocket Docs

Lightweight, hardened document store for ≤3 trusted users. Google Drive = file blobs,
Google Sheet = metadata index (source of truth), Vercel = host. No passwords anywhere.

## Security layers (defense in depth)

| Layer | Mechanism | Where |
|------|-----------|-------|
| 0 — device | mTLS client certificate | Cloudflare edge (optional, last) |
| 1 — identity | Google OAuth2, allow-listed emails | `users` tab |
| 2 — possession | Passkey / WebAuthn, user-verification required | `credentials` tab |
| session | encrypted httpOnly cookie, staged `google_ok → full`, SameSite=Lax | `iron-session` |
| authz | per-request server-side row filtering | `lib/authz.ts` |
| audit | append-only log of every auth/view/download/admin action | `audit` tab |

Revocation is immediate: disabling a user or revoking a passkey takes effect on the next
request (the session re-checks `active` from cache, not just at cookie expiry).

### Two lifetimes, so the installed app stays an app

The cookie and the access it grants expire separately:

| | Default | Controls |
|---|---|---|
| `SESSION_TTL_SECONDS` | 3 days | How long one passkey unlock grants access |
| `DEVICE_TTL_SECONDS` | 30 days | How long the cookie lives — how long the device stays remembered |

When access lapses, `applyAccessWindow` demotes the session `full → google_ok` while keeping
the remembered email, so the user lands on `/unlock` (passkey, **inside** the app) rather
than `/login` (Google OAuth, which throws an installed PWA out into Chrome/Safari and
strands the user there). Only when the cookie itself expires is a full Google sign-in needed.

Raising `SESSION_TTL_SECONDS` trades security for convenience: it is how long a found,
unlocked phone has access without a biometric prompt. Lower it if that matters more than
the prompts.

## Performance (why pages load instantly)

- Pages are **static shells** — zero Google work on render; one client fetch for data.
- **Middleware is CPU-only** — security headers + cookie presence + mTLS header. No network.
- Hot path (list/session/ACL) reads the **cache**, never the Sheet. Writes invalidate it.
- Scoped `@googleapis/*` packages + a reused service-account client → small cold starts.
- Service-account token is fetched once per warm instance, not per request.

---

## 1. Google Sheet — create these tabs

The `documents` tab already has your columns. Add three more tabs, each with **row 1** as
the header exactly as below (order matters):

**`users`**
```
email	role	display_name	access	active	created_at
```
**`credentials`**
```
email	credential_id	public_key	counter	transports	device_name	created_at	last_used_at
```
**`audit`**
```
ts	email	event	detail	ip	user_agent
```

Share the whole spreadsheet **and** the Drive folder with the service-account email
(Editor). That account is the only principal that touches your data.

## 2. Bootstrap the first admin (chicken-and-egg)

The admin UI adds users, but you need one admin to reach it. So add yourself **by hand**
once, as a row in the `users` tab:
```
you@gmail.com	admin	Your Name	all	true	2026-12-07T00:00:00Z
```
`access` = `all`, or a comma list of folders/types (e.g. `bills,tax`). After this, add the
other ≤2 users from the Admin page.

## 3. Local dev

```bash
cp .env.example .env.local   # then fill it in
npm install
npm run dev                  # http://localhost:3000
```
Fill `.env.local`:
- `GOOGLE_SERVICE_ACCOUNT_JSON_B64` = `base64 -i service-account.json | tr -d '\n'`
- `SHEET_ID`, `DRIVE_FOLDER_ID` = from the URLs of your Sheet / Drive folder
- `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` = a Google OAuth **Web** client; add redirect URI
  `http://localhost:3000/api/auth/google/callback`
- `SESSION_SECRET` = `openssl rand -base64 48`
- `RP_ID=localhost`, `WEBAUTHN_ORIGIN=http://localhost:3000`
- Upstash vars optional in dev (in-memory cache fallback kicks in).

First run: open `/` → Sign in with Google (the bootstrapped admin) → register a passkey
(Touch ID / Chrome DevTools virtual authenticator) → you're in.

```bash
npm test         # ACL + row-mapping self-checks
npm run typecheck
npm run build
```

### Local mode — no Google, no passkey

For UI work you don't want to hit the real Sheet, the real Drive, or a real sign-in.
`NEXT_PUBLIC_DEV_LOCAL=true` in `.env.local` (already set) swaps both Google boundaries
for files under `.devdata/` (gitignored) and puts two one-tap sign-in buttons on `/login`:

| Account | Role | Sees |
|---|---|---|
| `admin@local.test` | admin | everything, plus the Admin panel |
| `user@local.test` | user | the shared vault, minus other people's private items |

`.devdata/sheet.json` is the Sheet; `.devdata/files/` holds the blobs. It seeds itself on
first read with ~28 realistic items (overdue and upcoming bills, IDs, notes, nested folders,
image and PDF attachments), with dates generated relative to today. Delete `.devdata/` to
get a fresh set.

**This cannot reach production.** `lib/devmode.ts` requires `NODE_ENV !== "production"`,
and `next build` sets `NODE_ENV=production`, so a deployed bundle has the flag compiled to
`false`: the dev buttons are tree-shaken out of the client bundle, `/api/auth/dev` is not in
the middleware's public list (so it 401s before the handler), and the handler itself 404s.
Verified against a production build. Leave `NEXT_PUBLIC_DEV_LOCAL` unset in Vercel.

## 4. Deploy to Vercel

1. Push to a Git repo, import into Vercel.
2. Add **every** `.env.local` value as a Vercel Environment Variable (Production).
   - Set `APP_URL` / `WEBAUTHN_ORIGIN` to your real `https://` domain.
   - Set `RP_ID` to the bare domain (e.g. `pocketdocs.example.com`, no scheme/port).
3. Add `https://<domain>/api/auth/google/callback` to the OAuth client's redirect URIs.
4. Create a free **Upstash Redis** DB (Vercel Marketplace) → set `UPSTASH_REDIS_REST_URL`
   and `UPSTASH_REDIS_REST_TOKEN`. (Strongly recommended in prod: shared cache + real rate
   limiting across serverless instances.)

A passkey registered on `localhost` won't work on the prod domain — re-register once on the
real domain (RP ID is domain-bound; that's the anti-phishing property).

## 5. Layer 0 — mTLS via Cloudflare (optional, do last)

1. Put the domain behind Cloudflare (free). SSL/TLS → Client Certificates → create a CA,
   issue one client cert **per device**.
2. Enable an mTLS rule requiring a valid client cert for the hostname.
3. Transform Rule → set request header `x-pocketdocs-client-verified: SUCCESS` when
   `cf.tls_client_auth.cert_verified` is true (and ensure it's stripped/false otherwise).
4. In Vercel set `ENFORCE_MTLS=true`. Now any device without an installed cert is blocked
   at the edge before the app runs.
5. Install the client cert per device: iOS/iPadOS via a `.mobileconfig` profile, Android as
   a user certificate.

> This is the fiddliest layer and overkill-ish for 3 users; the app is fully secure on
> layers 1+2 without it. Add it only if you want the device-cert gate.

## Deliberately deferred (YAGNI)

- Files >4 MB (Vercel body cap) — needs resumable/direct-to-Drive upload.
- Redis session store — stateless cookie + active-check revocation covers 3 users.
- Polished UI — functionality first, as requested.
