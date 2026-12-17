# Deployment Guide

| Piece | Host | Address |
|---|---|---|
| Frontend | Cloudflare Pages | `pick-yum.com` |
| Backend | Railway, built from `server/Dockerfile` | `api.pick-yum.com` |
| Database, OAuth, photo storage | Supabase | |
| DNS and inbound email | Cloudflare | |

Railway and Cloudflare Pages both deploy from GitHub when `main` changes. GitHub Actions only runs CI.

The frontend and API must share the `pick-yum.com` domain. The login cookie is `SameSite=Strict`, so signing in won't work from a `*.pages.dev` or `*.up.railway.app` address.

---

## Part 1: Moving over from AWS

Do these in order. The current Amplify site keeps serving until step 3.

1. **Backend.** Set up Railway (Part 2) and check `/api/health/ready` on the temporary Railway address.
2. **API domain.** Add `api.pick-yum.com` in Railway and replace the old `api` record in Cloudflare (2.3). Then test on `pick-yum.com`: sign in, search, and run a group vote.
3. **Frontend.** Set up Cloudflare Pages (Part 3), check the `*.pages.dev` address, then move `pick-yum.com`.
4. **Clean up** after a few days without problems:
   - Delete the Amplify app, and `amplify.yml` from this repo.
   - Delete the ECR repository, the Lightsail certificate `pickyum-api-cert`, and the GitHub deploy IAM role.
   - Remove the `AWS_*` and `APP_RUNNER_*` GitHub secrets and variables.

---

## Part 2: Backend on Railway

### 2.1 Create the service

1. Railway → New Project → Deploy from GitHub repo → this repo.
2. In the service settings:

| Setting | Value |
|---|---|
| Root Directory | `/server` |
| Watch Paths | `/server/**` |
| Healthcheck Path | `/api/health/ready` |
| Wait for CI | On |

Railway finds `server/Dockerfile` by itself. The container applies pending database migrations each time it starts.

There is no `railway.json` on purpose: Railway has deprecated that format, and existing files stop working on 2027-01-01.

3. Optional: add a Redis database to the project and set `REDIS_URL` on the backend to reference it. Without it, live votes are lost on every deploy or restart.

### 2.2 Environment variables

These must be set on the backend service before first boot. Server startup
[validates them](server/src/lib/validateEnv.ts) and will `process.exit(1)`
in production if any required-in-prod var is missing — better to fail at
boot than to serve a broken app.

**Always required:**

| Variable | Notes |
|---|---|
| `JWT_SECRET` | 48+ random bytes. Generate with `openssl rand -base64 48`. Different per environment. |
| `DATABASE_URL` | Supabase pooler URL (port 6543, `?pgbouncer=true`). |
| `DIRECT_URL` | Supabase **session pooler** URL (port 5432, `postgres.<ref>` user), not `db.<ref>.supabase.co`, which is IPv6-only. Used only by `prisma migrate deploy`. |

**Required in production:**

| Variable | Value | Why required-in-prod |
|---|---|---|
| `NODE_ENV` | `production` | Triggers prod-mode logging + security + this validation set. |
| `CLIENT_URL` | `https://pick-yum.com` | CORS allowlist + outbound email link base. |
| `API_URL` | `https://api.pick-yum.com` | OAuth callback URL construction. Silent breakage if missing — Google/Facebook would callback to localhost. |
| `GOOGLE_PLACES_API_KEY` | from Google Cloud Console | Core feature (nearby search). Restrict the key to Places API + your backend IP if possible. |

**Strongly recommended (degrade gracefully if missing, but you want them):**

| Variable | Value | Without it |
|---|---|---|
| `TRUST_PROXY_HOPS` | `2` (see 2.2) | All visitors share one rate limit, and the audit log records the proxy's address. |
| `REDIS_URL` | from Railway Redis | Sessions stored in process memory, lost on restart. Multi-instance broken. |
| `RESEND_API_KEY` | from Resend dashboard | Verify-email + password-reset emails silently no-op. |
| `EMAIL_FROM` | `PickYum <noreply@pick-yum.com>` | Defaults to Resend sandbox address, which most providers flag as spam. |
| `SENTRY_DSN` | from Sentry backend project | No error reporting. |
| `SUPABASE_SERVICE_ROLE_KEY` | Settings → API → service_role | Restaurant photo storage disabled — cards render no photos after materialize. **Server-only; never expose to the client.** |
| `SUPABASE_STORAGE_BUCKET` | `restaurant-photos` (default) | Bucket name override if you've named it differently in the Supabase dashboard. |

**Optional:**

| Variable | Notes |
|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Enables `/api/auth/supabase` for Supabase OAuth flow. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Direct Google OAuth via Passport. Skip if using Supabase OAuth. |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | Direct Facebook OAuth. |
| `SENTRY_RELEASE` | Tags errors with the build commit. Wire via `git rev-parse HEAD` in CI. |
| `LOG_LEVEL` | Override log verbosity. Defaults to `info` in prod. |
| `SESSION_TTL_HOURS` | Group voting session lifetime. Defaults to `4`. |
| `BULK_REFRESH_LIMIT_MAX` | Cap on `/me/refresh-places` calls per 15-min window. Default 10 (≈$13/hr worst case). Bump in dev when refilling many stale rows. |
| `PER_ROW_REFRESH_LIMIT_MAX` | Cap on `/me/refresh-restaurant/:id` calls per 15-min window. Default 60. Photo-backfill JIT refreshes use this; raise if users routinely have >60 saved rows with stale Google data. |

**⛔ Never set in production:**

| Variable | Why |
|---|---|
| `E2E_TEST_HOOKS` | Exposes `/api/__test/*` routes — security hole if enabled in prod. |

### Checking `TRUST_PROXY_HOPS`

Railway puts two proxies in front of the app, so the value is `2` (tested 2026-12-16). Railway doesn't document this, so check again if rate limiting misbehaves:

```bash
for i in 1 2 3 4 5 6; do
  curl -s -o /dev/null -D- -H "X-Forwarded-For: 198.51.100.$i" \
    'https://api.pick-yum.com/api/places-v2/nearby?lat=45.5&lng=-122.6&radiusMeters=200' \
    | grep -i '^ratelimit-remaining'
done
```

The number should drop by one each time.

- **It jumps between two or more countdowns:** the value is too low, and visitors are sharing limits.
- **It stays at 59:** the value is too high, and visitors can dodge limits with a forged address.

Keep the Cloudflare record for `api` on **DNS only**. Proxying it adds another hop.

### 2.3 Custom domain

1. Railway → service → Settings → Networking → add `api.pick-yum.com`.
2. In Cloudflare DNS, replace the existing `api` record with the records Railway shows. Keep it **DNS only** (gray cloud).

### 2.4 Connection limits

Railway ends any request after 15 minutes, or after 5 minutes with no data. Live updates send a keep-alive every 25 seconds, and the browser reconnects when a connection ends.

---

## Part 3: Frontend on Cloudflare Pages

### 3.1 Create the project

Cloudflare → Workers & Pages → create a Pages project from this repo.

| Setting | Value |
|---|---|
| Production branch | `main` |
| Build command | `npm run build` |
| Output directory | `dist` |
| Root directory | leave blank |

Page refreshes on routes like `/socials` work without a rewrite rule, as long as the site has no top-level `404.html`. Caching for hashed files is set in `public/_headers`.

### 3.2 Environment variables

These are built into the bundle, so redeploy after changing one.

| Variable | Value |
|---|---|
| `VITE_API_BASE_URL` | `https://api.pick-yum.com` |
| `VITE_SUPABASE_URL` | Supabase project settings |
| `VITE_SUPABASE_ANON_KEY` | Supabase project settings (safe to expose) |
| `VITE_GOOGLE_MAPS_API_KEY` | Google Cloud Console; restrict to `pick-yum.com` |
| `VITE_SENTRY_DSN` | Optional |
| `VITE_OPENTABLE_PARTNER_ID` | Optional |

Copy the current values from Amplify before deleting it.

### 3.3 Check, then move the domain

On the `*.pages.dev` address, check that pages load and that refreshing a route works. API calls are blocked there because the backend only accepts requests from `CLIENT_URL`.

Then add `pick-yum.com` under the project's Custom domains, and let Cloudflare replace the record that points to Amplify. Repeat for `www` if you use it.

### 3.4 Broken builds

Pages doesn't wait for GitHub Actions. Protect `main` (GitHub → Settings → Branches) so that the CI checks must pass before merging.

---

## Part 4: Operations

### Health checks

- `/api/health`: the process is running.
- `/api/health/ready`: the database and Redis are reachable too. Point UptimeRobot here; the regular traffic also helps keep a free Supabase project from pausing.

### Logs

Backend logs are in the Railway service's Deployments tab. Frontend build logs are in the Cloudflare Pages project.

### Bundle size

Frontend bundle visualizer is opt-in:

```bash
npm run build:analyze
open dist/stats.html
```

Generates an interactive treemap (gzip + brotli sizes) of every chunk. Worth running before adding a heavy dependency, or after a big refactor, to catch unintended growth. Normal `npm run build` skips the analyzer step.

### Rollbacks

Both dashboards can redeploy an earlier version. Rolling back the backend does not undo database migrations.
