# REST API Documentation

Base URL (local): `http://localhost:5000`
API Prefix: `/api/v1`

When `API_DOCS_ENABLED=true` (enabled in development, disabled by default in production):

- **OpenAPI 3.1 JSON**: `GET /openapi.json`
- **Scalar API Reference**: `GET /docs`

## 1. Standard Response Envelopes

### Success Response

```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": {}
}
```

### Paginated Response (Cursor-Based)

```json
{
  "success": true,
  "message": "Active sessions fetched successfully",
  "data": [],
  "meta": {
    "limit": 20,
    "hasNextPage": false,
    "nextCursor": null
  }
}
```

### Error Response

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "errors": [
    {
      "field": "email",
      "message": "Invalid email address"
    }
  ],
  "requestId": "63d7f5bc-6a21-4e7e-9c0e-1234567890ab"
}
```

## 2. System Endpoints

| Method | Path      | Auth   | Description                                                              |
| ------ | --------- | ------ | ------------------------------------------------------------------------ |
| `GET`  | `/health` | Public | Liveness check (`200 OK`).                                               |
| `GET`  | `/ready`  | Public | Readiness check pinging MongoDB (`200 OK` or `503 Service Unavailable`). |
| `GET`  | `/api/v1` | Public | API v1 metadata (`200 OK`).                                              |

## 3. Authentication & User Endpoints

| Method  | Path                      | Auth                   | Rate Limit                    | CSRF / Origin                                        |
| ------- | ------------------------- | ---------------------- | ----------------------------- | ---------------------------------------------------- |
| `POST`  | `/api/v1/auth/register`   | Public                 | 5 / hour (IP)                 | Origin verified if present                           |
| `POST`  | `/api/v1/auth/login`      | Public                 | 5 / 15m (IP), 10 / 15m (acct) | Origin verified if present                           |
| `POST`  | `/api/v1/auth/refresh`    | `refresh_token` cookie | 20 / 15m (IP)                 | Strict `Origin` + `Sec-Fetch-Site` + `X-CSRF-Token`  |
| `POST`  | `/api/v1/auth/logout`     | Cookie or Bearer JWT   | 100 / min (general)           | Strict `Origin` + `X-CSRF-Token` when cookie present |
| `POST`  | `/api/v1/auth/logout-all` | Bearer JWT             | 100 / min (general)           | Origin verified if present                           |
| `GET`   | `/api/v1/auth/sessions`   | Bearer JWT             | 100 / min (general)           | —                                                    |
| `GET`   | `/api/v1/users/me`        | Bearer JWT             | 100 / min (general)           | —                                                    |
| `PATCH` | `/api/v1/users/me`        | Bearer JWT             | 100 / min (general)           | Origin verified if present                           |

## 4. Authentication Flow Details

1. **Register / Login**:
   - Returns `accessToken` (15m JWT, keep in frontend memory), `expiresIn` (seconds), `csrfToken`, and sanitized `user`.
   - Sets `refresh_token` (`HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`, `Secure` in production) and `csrf_token` (`SameSite=Lax`, `Path=/`).
2. **Authenticated Calls**:
   - Include `Authorization: Bearer <accessToken>`.
3. **Token Refresh (`POST /api/v1/auth/refresh`)**:
   - Send credentials (`credentials: 'include'`) plus `Origin` matching `FRONTEND_URL` and `X-CSRF-Token` matching `csrf_token`.
   - Rotates refresh token atomically; replaying an older rotated token revokes the entire session family immediately (`401 TOKEN_REUSED`).
4. **Logout / Logout All**:
   - Revokes current session family (`/logout`) or all user sessions (`/logout-all`), clears auth cookies, and immediately invalidates the corresponding access token family.
