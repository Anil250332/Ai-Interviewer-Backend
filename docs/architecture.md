# Architecture Documentation

## 1. Architectural Style

The AI Voice Interviewer backend is structured as a **Feature-Based Modular Monolith** enforcing a strict **Five-Layered Architecture** optimized for low memory (~512 MB RAM) and single-instance free-tier deployment on Render while remaining extensible for horizontal scaling and future AI/voice modules.

## 2. Five-Layered Architecture

Every module follows a unidirectional dependency rule:

```text
Layer 1: Routing Layer        (src/modules/*/*.routes.ts, src/routes/*)
   ↓
Layer 2: Controller Layer     (src/modules/*/*.controller.ts)
   ↓
Layer 3: Service Layer        (src/modules/*/*.service.ts)
   ↓
Layer 4: Repository Layer     (src/modules/*/*.repository.ts)
   ↓
Layer 5: Data Access Layer    (src/modules/*/*.model.ts, src/infrastructure/database/mongodb.ts)
```

### Layer Responsibilities

1. **Routing Layer** (`*.routes.ts`, `src/routes/v1.routes.ts`, `src/routes/index.ts`):
   - Defines OpenAPI-annotated REST contracts (`createRoute` via `@hono/zod-openapi`).
   - Attaches authentication, authorization, origin/CSRF, rate-limit, body-limit, and content-type middleware.
   - Delegates validated inputs to controllers. Contains zero business logic or DB queries.
2. **Controller Layer** (`*.controller.ts`):
   - Extracts validated inputs, authenticated context (`c.get('user')`), and cookies (`hono/cookie`).
   - Invokes service methods and maps outcomes into standardized JSON responses (`sendSuccess`, `sendPaginated`) and secure `HttpOnly` / CSRF cookies.
   - Contains zero business logic or database operations.
3. **Service Layer** (`*.service.ts`):
   - Implements core domain rules (password hashing concurrency control, constant-work credential checks, JWT signing, refresh token rotation, token-reuse detection, family revocation, profile management).
   - Remains completely independent of Hono's `Context`.
4. **Repository Layer** (`*.repository.ts`):
   - Executes MongoDB queries via Mongoose with `.lean()`, explicit `.select()` projections, bounded cursor pagination, ObjectId validation, and atomic `findOneAndUpdate` operations.
   - Abstracts persistence models from services.
5. **Data Access Layer** (`*.model.ts`, `src/infrastructure/database/mongodb.ts`):
   - Defines Mongoose schemas, strict mode settings, TTL/compound/unique indexes, and singleton connection lifecycle management.

## 3. Request Pipeline Order

```text
Incoming Request
  └─▶ Request ID & Client IP Extraction & Pino Access Logger
        └─▶ Security Headers (strict API CSP, or nonce-based CSP on /docs)
              └─▶ CORS Origin Allowlist (/api/*)
                    └─▶ General Rate Limiter (/api/*)
                          └─▶ Body Size Limit (1 MiB default, 16 KiB auth)
                                └─▶ Request Timeout (15s)
                                      └─▶ Route Origin / CSRF Verification
                                            └─▶ Route Endpoint Rate Limiters
                                                  └─▶ JWT Authentication & Session Family Check
                                                        └─▶ Zod OpenAPI Input Validation
                                                              └─▶ RBAC Authorization
                                                                    └─▶ Controller → Service → Repository → MongoDB
```

Global `onError` and `notFound` handlers wrap the entire pipeline in `src/app.ts`.

## 4. Technology Rationale

| Choice                            | Reason                                                                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Hono.js + `@hono/node-server`** | Minimal memory footprint, native middleware (`secure-headers`, `cors`, `body-limit`, `timeout`, `cookie`), zero Express bloat.         |
| **ESM + NodeNext TypeScript**     | Native ESM alignment with Node.js 24 LTS, strict compiler safety (`noUncheckedIndexedAccess`, `noImplicitAny`).                        |
| **Mongoose + MongoDB Atlas**      | Schema enforcement, `sanitizeFilter`, `strictQuery`, TTL indexes for ephemeral sessions, Atlas M0 free tier.                           |
| **`jose` + `argon2`**             | Standards-compliant JWT signing/verification without Node-legacy crypto pitfalls; OWASP-aligned Argon2id hashing bounded by `p-limit`. |
| **`@hono/zod-openapi` + Scalar**  | Single source of truth for request/response validation and OpenAPI 3.1 generation; zero schema duplication.                            |
| **`lru-cache`**                   | Bounds memory of in-memory rate limiting (max 10k buckets) and fast revocation cache (max 5k families).                                |
| **Pino**                          | Low-overhead structured JSON logging to stdout with automatic path redaction.                                                          |

## 5. Future Extensibility Boundaries

Planned modules (`interview`, `question`, `feedback`, `realtime`, and `infrastructure/providers/{ai,speech,email,storage}`) are intentionally omitted until required, preserving a clean foundation without stub code:

- **Provider Interfaces**: `src/core/types/common.types.ts` defines `AIProviderBoundary` and `SpeechProviderBoundary` using `AbortSignal` and `ReadableStream<Uint8Array>` so future OpenAI/Gemini/STT/TTS adapters remain decoupled from business services.
- **Audio & File Storage**: Future audio recordings must upload via pre-signed object-storage URLs or stream directly through providers—never stored in MongoDB or permanently on Render's ephemeral disk.
- **Distributed Rate Limiting**: `src/infrastructure/cache/rate-limit-store.ts` already includes `UpstashRestRateLimitStore` using native `fetch` with a bounded memory fallback when `RATE_LIMIT_STORE=upstash`.
- **WebSockets**: Future real-time voice interviews will connect via WSS directly to Render using short-lived authenticated handshake tokens, strict origin checks, message size caps, heartbeats, and backpressure handling.
