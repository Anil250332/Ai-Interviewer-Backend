# Security Architecture & Threat Model

## 1. Implemented Security Controls

| Threat / Attack Class                            | Implemented Mitigations                                                                                                                                                                                                                                                   | Status                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Credential Brute Force & Credential Stuffing** | IP-based rate limiters (`5/15m` login, `5/1h` register) + hashed per-account login limiter (`10/15m`), Argon2id (`19 MiB, t=2, p=1`), constant-work dummy verification for unknown emails.                                                                                | Implemented                                           |
| **Password Database Compromise**                 | Argon2id hashing bounded by `p-limit(2)`, `passwordHash` excluded by default (`select: false`), never logged or serialized.                                                                                                                                               | Implemented                                           |
| **JWT Manipulation & Confusion**                 | `jose` verification pinned to `HS256`, `iss`, `aud`, `exp`, plus explicit `type` claim (`access` vs `refresh`) and separate 32+ char secrets.                                                                                                                             | Implemented                                           |
| **Refresh Token Theft & Replay**                 | Raw refresh tokens stored only in `HttpOnly`, `SameSite=Lax`, path-restricted (`/api/v1/auth`) cookies (`Secure` in production). DB stores HMAC-SHA256 hashes (`select: false`). Atomic `findOneAndUpdate` rotation detects reuse and revokes the entire `tokenFamilyId`. | Implemented                                           |
| **Access Token Revocation Lag**                  | Short 15-minute access token TTL paired with `revokedTokenFamilyCache` (bounded LRU) and active-family database verification in `auth.middleware.ts`.                                                                                                                     | Implemented (single-instance cache + DB verification) |
| **CSRF on Cookie Endpoints**                     | `cookieCsrfProtectionMiddleware` checks `Sec-Fetch-Site !== 'cross-site'`, enforces strict allowlisted `Origin`/`Referer` (rejecting missing or untrusted origins), and validates double-submit `csrf_token` cookie vs `X-CSRF-Token` header in constant time.            | Implemented                                           |
| **CORS Misconfiguration**                        | Explicit `FRONTEND_URL` + `CORS_ALLOWED_ORIGINS` allowlist; never uses `*` with `credentials: true`. Note: CORS restricts browser reads and is **not** a substitute for authentication or authorization.                                                                  | Implemented                                           |
| **NoSQL Injection & Mass Assignment**            | Strict Zod schemas (`z.strictObject`) reject unknown keys and operator objects (`$gt`, `$ne`). Mongoose `sanitizeFilter: true`, `strictQuery: true`, `strict: true`, and explicit field allowlists prevent operator injection and mass assignment.                        | Implemented                                           |
| **Prototype Pollution**                          | `z.strictObject` validates keys and rejects unexpected `__proto__`/`constructor` keys in request payloads.                                                                                                                                                                | Implemented                                           |
| **BOLA / IDOR & Privilege Escalation**           | User role forced to `'user'` on registration; `/users/me` and `/auth/sessions` derive ownership exclusively from verified JWT `sub`; `requireRoles` / `requireAdmin` enforce RBAC.                                                                                        | Implemented                                           |
| **Large Payload & Slowloris DoS**                | Global 1 MiB JSON body limit, 16 KiB auth body limit, 15s request timeout (`hono/timeout`), bounded concurrency on Argon2id (`p-limit(2)`), bounded LRU rate-limit keys (10k max).                                                                                        | Implemented                                           |
| **IP Spoofing Rate-Limit Bypass**                | Forwarding headers (`X-Forwarded-For`, `CF-Connecting-IP`, `True-Client-IP`) are completely ignored unless `TRUST_PROXY=true` and peer socket is private/proxy; `X-Forwarded-For` is walked right-to-left and IPv6 addresses are normalized to `/64`.                     | Implemented                                           |
| **Clickjacking, MIME Sniffing & XSS**            | `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, strict API CSP (`default-src 'none'`), per-request nonce CSP strictly isolated to `/docs`.                                                                                    | Implemented                                           |
| **Information Leakage**                          | Pino log redaction for tokens/passwords/cookies/headers; production error handler omits stack traces, database URIs, and internal errors.                                                                                                                                 | Implemented                                           |

## 2. Controls Requiring Future Modules or Infrastructure

- **WAF / DDoS Edge Mitigation**: Volumetric L3/L4 and HTTP flood mitigation depends on Cloudflare / Render edge proxy and Vercel edge network.
- **TLS Termination & HSTS Enforcement**: Enforced by Render & Vercel TLS ingress in production (`Strict-Transport-Security` header active when `NODE_ENV=production`).
- **Distributed Rate Limiting Across Replicas**: In-memory LRU rate limits reset on container restart and are per-instance; multi-instance scaling requires `RATE_LIMIT_STORE=upstash` (or Redis).
- **Future WebSocket, File Upload, and AI Defenses**:
  - WebSocket origin checks, handshake JWT authentication, per-connection message size limits, heartbeat, and backpressure will be implemented with `src/realtime/`.
  - Pre-signed object storage uploads, MIME/magic-byte validation, and virus scanning policies apply when audio upload endpoints are introduced.
  - Prompt-injection boundaries, per-user token quotas, and transcript retention controls apply when AI interview modules are implemented.

## 3. Session Privacy & Data Retention Policy

- **Minimal Metadata**: `SessionModel` stores only `userId`, `sessionId`, `tokenFamilyId`, `refreshTokenHash`, `expiresAt`, `revokedAt`, `replacedBy`, and `revokedReason`. Raw client IP addresses and User-Agent strings are intentionally omitted to minimize PII retention.
- **Automatic Retention Enforcement**: MongoDB TTL index on `SessionModel.expiresAt` (`expireAfterSeconds: 0`) purges expired sessions automatically. All authentication queries also verify `expiresAt > now` and `revokedAt === null` explicitly without relying solely on background TTL cleanup.

## 4. Dependency Audit Policy

- CI executes `pnpm audit --audit-level=high` on every push and pull request.
- High/critical vulnerabilities in production dependencies must be triaged immediately via targeted lockfile updates or official patches rather than blind major-version upgrades.
- Dependabot opens grouped weekly PRs for minor/patch updates.
