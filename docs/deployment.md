# Deployment & Operations Guide

## 1. Render Free Tier Configuration

Deployment configuration is defined in [render.yaml](file:///e:/Ai-Voice-Interviewer/backend/render.yaml):

- **Runtime**: Node.js `24` (`NODE_VERSION=24`)
- **Plan**: `free` (512 MB RAM, shared CPU)
- **Build Command**: `pnpm install --frozen-lockfile --prod=false && pnpm build`
- **Start Command**: `pnpm start` (`node dist/server.js`)
- **Health Check Path**: `/ready`
- **Listening Address**: `0.0.0.0` on Render-injected `PORT`

> [!NOTE]
> If connecting a monorepo root (`Ai-Voice-Interviewer`) on Render instead of `backend/`, set Render's **Root Directory** to `backend` and place `.github/workflows/ci.yml` at the repository root with `working-directory: backend`.

### Free-Tier Operational Limitations

- **Cold Starts**: Render Free Tier services spin down after 15 minutes of inactivity. The next request incurs container wake-up plus initial MongoDB Atlas connection latency (typically several seconds).
- **Ephemeral Filesystem**: Do not store uploaded audio or logs on local disk; logs stream to stdout for Render log drain.
- **In-Memory State**: In-memory rate limits (`RATE_LIMIT_STORE=memory`) and the LRU revocation cache reset on restart and are isolated to a single instance.
- **No Guaranteed SLA**: Free hosting does not provide uptime guarantees or horizontal autoscaling.

## 2. MongoDB Atlas Setup (Free M0 Cluster)

1. Create an **M0 Sandbox** cluster in the same region as your Render service to minimize latency.
2. Create a dedicated **least-privilege database user** (`readWrite` scoped only to the application database—never use Atlas admin/org owner keys).
3. Configure **Network Access** cleanly:
   - On Render Free Tier (without static outbound IPs), either allow Render outbound CIDRs or restrict access via strong TLS + SCRAM-SHA-256 credentials and tight database role scoping.
4. Set `MONGODB_URI` in Render's **Environment Variables** dashboard (never commit credentials).

### Production Index Creation

Automatic index creation (`autoIndex`) is disabled when `NODE_ENV=production`. Run the explicit index creation script after deployment or schema changes:

```bash
pnpm db:indexes
```

This script invokes `createIndexes()` for `UserModel` and `SessionModel` without dropping existing production indexes.

## 3. Generating Production Secrets

Generate two independent 64-byte secrets locally:

```bash
node -e "console.log(require('node:crypto').randomBytes(64).toString('hex'))"
```

Configure `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` separately in Render Environment Variables (or allow `render.yaml` `generateValue: true` on initial Blueprint creation).

## 4. Vercel Frontend Compatibility (Same-Origin Proxy)

To avoid third-party cookie restrictions across browsers, configure Vercel (`frontend/vercel.json`) to proxy `/api/*` requests to Render so the browser treats auth cookies as **same-origin**:

```json
{
  "rewrites": [
    {
      "source": "/api/:path*",
      "destination": "https://your-render-service.onrender.com/api/:path*"
    }
  ]
}
```

### Required Production Alignment

- Set `FRONTEND_URL=https://your-frontend.vercel.app` in Render.
- Set `TRUST_PROXY=true` in Render so Render/Cloudflare proxy headers are parsed securely.
- Refresh cookies use `HttpOnly`, `Secure`, `SameSite=Lax`, and `Path=/api/v1/auth`, which work seamlessly over Vercel's HTTPS same-origin `/api/*` rewrite.
- Frontend fetch calls must include `credentials: 'include'`, `X-CSRF-Token` (matching the `csrf_token` cookie or returned `csrfToken`) on `/api/v1/auth/refresh` and `/api/v1/auth/logout`, and keep the short-lived `accessToken` strictly in memory.
- **Future WebSockets**: Vercel serverless rewrites do not proxy long-lived WebSocket connections; future WSS connections will connect directly to `wss://your-render-service.onrender.com` with origin checks and short-lived handshake tokens.

## 5. Rollback Procedure

1. In the Render Dashboard, open **Events / Deploys** for `ai-voice-interviewer-backend`.
2. Select the last known-healthy deploy and click **Rollback to this deploy** (note: do not run destructive index drops during rollback).
3. If a compromised secret or token-family incident occurred, rotate `JWT_ACCESS_SECRET` and/or `JWT_REFRESH_SECRET` in Render Environment Variables and trigger a deploy restart to invalidate active tokens immediately.
