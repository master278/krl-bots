# KRL BOTS Marketplace Authentication Architecture

**Version:** 1.0  
**Status:** Phase 2 — Architecture Finalization  
**Date:** Sat Dec 26 2026

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture Comparison](#architecture-comparison)
3. [Recommended Authentication Model](#recommended-authentication-model)
4. [User Registration Flow](#user-registration-flow)
5. [Email Verification Flow](#email-verification-flow)
6. [Login & Session Management](#login--session-management)
7. [Password Reset Flow](#password-reset-flow)
8. [Roles & Privileges](#roles--privileges)
9. [Session Security](#session-security)
10. [Account Recovery](#account-recovery)
11. [Token Boundaries](#token-boundaries)
12. [API Endpoints](#api-endpoints)
13. [Security Considerations](#security-considerations)

---

## Overview

KRL BOTS requires a marketplace authentication system that is **completely separate** from the existing `KRL_BOTS_TOKEN` desktop access token. The existing token is a per-install, per-workspace access control mechanism for the local desktop service. Marketplace authentication is for cloud-based user identity (buyers, sellers, administrators) that persists across devices and workspaces.

**Key principle:** A user can log into KRL BOTS from any desktop installation and access their marketplace purchases, seller dashboard, and purchase history. The local desktop token does not grant marketplace access; marketplace authentication is separate and cloud-based.

---

## Architecture Comparison

### Option A: Third-Party Auth Provider (Auth0 / Supabase Auth / Firebase Auth)

**Description:** Delegate authentication entirely to a managed identity provider.

| Aspect | Assessment |
|---|---|
| **Development speed** | Very fast — pre-built auth UI, email verification, password reset |
| **Cost** | Moderate — free tier available, paid at scale |
| **Vendor lock-in** | High — migrating away requires user re-onboarding |
| **Data residency** | User data stored with third party (may be concern for EU/South African users) |
| **Customization** | Limited — constrained by provider's auth model |
| **Integration complexity** | Low — SDK-based integration |

### Option B: Custom Auth with JWT (RECOMMENDED)

**Description:** Build a custom authentication system using JWT access tokens + refresh tokens, with passwords hashed using bcrypt/argon2, stored in managed PostgreSQL.

| Aspect | Assessment |
|---|---|
| **Development speed** | Moderate — requires building login, register, reset, email verification |
| **Cost** | Low — only database and email service costs |
| **Vendor lock-in** | Low — full control over user data and auth logic |
| **Data residency** | Full control — user data in own PostgreSQL |
| **Customization** | High — custom roles, seller verification, admin flows |
| **Integration complexity** | Moderate — must implement securely from scratch |

### Recommendation: Option B (Custom Auth with JWT)

**Justification:**
1. **Data sovereignty** — KRL BOTS emphasizes local-first and user control; sending user identities to a third-party auth provider contradicts this philosophy.
2. **Cost** — Auth0 and similar services become expensive at scale; custom auth costs essentially nothing beyond email sending.
3. **Flexibility** — Custom roles (buyer, seller, admin), seller verification workflows, and admin moderation are easier to implement in-house.
4. **Existing security patterns** — The codebase already uses `node:crypto` for license key signing (Ed25519) and `bcrypt`-compatible patterns; extending to password hashing is straightforward.

---

## Recommended Authentication Model

### Token Architecture

| Token Type | Algorithm | Expiry | Storage | Purpose |
|---|---|---|---|---|
| **Access Token** | JWT (HS256) | 15 minutes | Memory only (not persisted) | API authentication |
| **Refresh Token** | Opaque random string (256-bit) | 30 days | `httpOnly`, `Secure`, `SameSite=Strict` cookie | Obtain new access tokens |
| **Email Verification Token** | Opaque random string (256-bit) | 24 hours | Database (hashed) | Email verification |
| **Password Reset Token** | Opaque random string (256-bit) | 1 hour | Database (hashed) | Password reset |
| **License Key** | Ed25519 signed (`KRL1.<payload>.<sig>`) | Varies (set at purchase) | Local `license.json` | Unlock marketplace entitlements |

**Token separation:**
- `KRL_BOTS_TOKEN` — Desktop service access token (existing, per-install)
- Marketplace access token — Cloud API authentication (per-user session)
- License key — Offline entitlement proof (per-purchase)

These three tokens are **independent**. Possession of one does not imply possession of another.

---

## User Registration Flow

```
1. User visits /register
   ├── Shows registration form: email, display_name, username, password
   │
   ▼
2. Client validates input client-side
   ├── Email format validation
   ├── Password strength (min 12 chars, mixed case, number, symbol)
   └── Username availability (client-side hint, server-validated)
   │
   ▼
3. POST /api/auth/register
   ├── Server checks email uniqueness
   ├── Server checks username uniqueness
   ├── Server hashes password with bcrypt (cost 12)
   ├── Server creates user with role='buyer', status='active'
   ├── Server generates email_verification_token (hashed in DB)
   ├── Server stores user (email_verified=FALSE)
   ├── Server sends verification email with token link
   └── Returns 201 Created (does not reveal if email exists)
   │
   ▼
4. User receives email with verification link
   │
   ▼
5. User clicks link → GET /api/auth/verify-email?token=...
   ├── Server validates token (hashed comparison)
   ├── Server sets email_verified=TRUE
   ├── Server invalidates token
   └── Returns 200 OK (redirect to login page)
   │
   ▼
6. User logs in (see Login Flow)
```

**Important:** Registration does **not** auto-verify email. Unverified users can browse the marketplace but cannot purchase or sell until email is verified.

---

## Email Verification Flow

```
GET /api/auth/verify-email?token=...
    │
    ▼
1. Server extracts token from query
2. Server hashes token with same algorithm used at generation
3. Server looks up user by hashed token
4. If token expired or invalid → 400 error
5. Server sets user.email_verified = TRUE
6. Server deletes/uses the token (single-use)
7. Server returns 200 OK with redirect to login page
```

**Resend verification:** `POST /api/auth/resend-verification` — rate-limited to 3 per hour per email. Re-sends verification email only if user exists and is unverified (does not reveal whether email exists).

---

## Login & Session Management

### Login Flow

```
POST /api/auth/login
    │
    ▼
1. Server validates email format
2. Server looks up user by email
3. If user not found → 401 (generic error, no user enumeration)
4. Server verifies password with bcrypt.compare()
5. If password incorrect → 401 (generic error, no timing difference)
6. Server checks user.status !== 'suspended' → 403 if suspended
7. Server checks user.email_verified → 403 if unverified (redirect to verify)
8. Server generates:
   - Access token (JWT, 15 min, HS256)
   - Refresh token (random 256-bit, stored hashed in DB)
9. Server sets refresh token as HttpOnly, Secure, SameSite=Strict cookie
10. Server returns access token in JSON body
    │
    ▼
11. Client stores access token in memory (not localStorage)
12. Client includes access token in Authorization: Bearer header for API calls
```

### Token Refresh

```
POST /api/auth/refresh
    │
    ▼
1. Server reads refresh token from HttpOnly cookie
2. Server validates token against stored hash
3. Server checks user.status === 'active'
4. Server generates new access token (15 min)
5. Server returns new access token in JSON body
6. (Optional) Rotates refresh token — issues new refresh token, invalidates old
```

### Logout

```
POST /api/auth/logout
    │
    ▼
1. Server reads refresh token from cookie
2. Server invalidates refresh token in database
3. Server clears refresh token cookie
4. Client clears access token from memory
5. Returns 200 OK
```

### Session Security

| Security Measure | Implementation |
|---|---|
| **Access token storage** | In-memory JavaScript variable (not localStorage) — prevents XSS theft |
| **Refresh token storage** | `httpOnly`, `Secure`, `SameSite=Strict` cookie — prevents XSS and CSRF |
| **Access token expiry** | 15 minutes — limits damage from token theft |
| **Refresh token expiry** | 30 days — requires periodic re-login |
| **Password hashing** | bcrypt with cost 12 — resistant to brute force |
| **Token comparison** | `timingSafeEqual` — prevents timing attacks |
| **Rate limiting** | 5 login attempts per 15 minutes per IP + email — prevents brute force |
| **Session fixation** | New refresh token on login; invalidated on logout |
| **Concurrent sessions** | Allowed (multiple devices), each with own refresh token |

---

## Roles & Privileges

| Role | Can Browse Marketplace | Can Purchase | Can Sell | Can Moderate | Can Admin |
|---|---|---|---|---|---|
| **buyer** | ✅ | ✅ (after email verify) | ❌ | ❌ | ❌ |
| **seller** | ✅ | ✅ | ✅ (after verification) | ❌ | ❌ |
| **admin** | ✅ | ✅ | ✅ | ✅ | ✅ |

### Role Transition

- **buyer → seller:** User submits seller application → admin reviews → `status` changes from `pending` to `verified`
- **seller → admin:** Admin manually sets `role = 'admin'` in database (no self-service)
- **Any role → suspended:** Admin sets `status = 'suspended'` with reason; user cannot login

---

## Account Recovery

### Password Reset Flow

```
1. User requests password reset → POST /api/auth/password-reset/request
   ├── Server looks up user by email (does not reveal if exists)
   ├── Server generates password_reset_token (hashed in DB, 1 hour expiry)
   ├── Server sends reset email with token link
   └── Returns 200 OK (regardless of whether email exists)
   
2. User clicks reset link → GET /api/auth/password-reset/verify?token=...
   ├── Server validates token
   ├── Server shows password reset form (client-side)
   │
   ▼
3. User submits new password → POST /api/auth/password-reset/confirm
   ├── Server validates token
   ├── Server validates new password strength
   ├── Server hashes new password with bcrypt (cost 12)
   ├── Server invalidates token
   ├── Server invalidates ALL existing refresh tokens for user (force re-login)
   └── Returns 200 OK
```

### Account Recovery (Lost Access)

If a user loses access to their email:
1. User contacts support with proof of identity (purchase receipt, license key, etc.)
2. Admin verifies manually
3. Admin resets email and sends temporary password
4. User forced to change password on next login

---

## Token Boundaries

| Token | Stored Where | Sent Via | Used For | Lifetime |
|---|---|---|---|---|
| `KRL_BOTS_TOKEN` | Desktop config (DPAPI encrypted) | `x-krl-bots-token` header or `?token=` query | Desktop service access | Permanent (regenerated if deleted) |
| Marketplace access token | JavaScript memory | `Authorization: Bearer` header | Marketplace API calls | 15 minutes |
| Marketplace refresh token | HttpOnly cookie | Automatic cookie header | Refresh access token | 30 days |
| License key | `license.json` (local file) | `POST /api/license` body | Unlock marketplace entitlements | Per-purchase (365 days typical) |

**Critical separation:** The `KRL_BOTS_TOKEN` is **never** sent to the marketplace API. The marketplace access token is **never** sent to the desktop service. The license key is used for both (it unlocks local entitlements and is issued by the marketplace).

---

## API Endpoints

### Public Endpoints

| Endpoint | Method | Body | Response | Description |
|---|---|---|---|---|
| `POST /api/auth/register` | POST | `{email, display_name, username, password}` | `201 Created` | Register new user |
| `POST /api/auth/login` | POST | `{email, password}` | `200 OK {access_token}` | Authenticate user |
| `POST /api/auth/logout` | POST | none | `200 OK` | Invalidate refresh token |
| `POST /api/auth/refresh` | POST | (cookie only) | `200 OK {access_token}` | Get new access token |
| `GET /api/auth/verify-email` | GET | `?token=` query | `200 OK` | Verify email |
| `POST /api/auth/resend-verification` | POST | `{email}` | `200 OK` | Resend verification |
| `POST /api/auth/password-reset/request` | POST | `{email}` | `200 OK` | Send reset link |
| `POST /api/auth/password-reset/confirm` | POST | `{token, password}` | `200 OK` | Set new password |

### Authenticated Endpoints (JWT required)

| Endpoint | Method | Body | Response | Description |
|---|---|---|---|---|
| `GET /api/auth/me` | GET | none | `200 OK {user}` | Get current user profile |
| `POST /api/auth/change-password` | POST | `{current_password, new_password}` | `200 OK` | Change password (authenticated) |

---

## Security Considerations

| Threat | Mitigation |
|---|---|
| **Password brute force** | Rate limit: 5 attempts per 15 minutes per IP + per email |
| **Credential stuffing** | bcrypt cost 12; rate limiting; monitor for breached passwords (future integration with HaveIBeenPwned API) |
| **Session hijacking** | `httpOnly` cookie + short access token lifetime (15 min) + refresh token rotation |
| **XSS stealing tokens** | `httpOnly` cookie prevents JS access to refresh token; access token in memory only |
| **CSRF** | `SameSite=Strict` cookie + no cookie-based auth for state-changing non-GET endpoints without same-origin check |
| **Email enumeration** | Generic error messages for login/register/password reset (never reveal if email exists) |
| **Timing attacks** | `timingSafeEqual` for all token and password comparisons |
| **Email verification bypass** | Server checks `email_verified` before allowing purchase/sell actions |
| **Privilege escalation** | Server-side role checks on every admin/seller endpoint |
| **Refresh token theft** | Refresh token rotation + short access token lifetime limits damage window |

---

## What Is NOT Handled Here

- **OAuth2 / Social login** (Google, GitHub, etc.) — can be added later as additional login methods
- **Multi-factor authentication (MFA)** — can be added in Phase 3
- **Enterprise SSO (SAML/OIDC)** — enterprise feature, post-launch
- **Impersonation / support login** — admin feature, post-launch

---

## Next Steps

Upon approval of this authentication architecture:

1. Create `server/auth.ts` with registration, login, logout, refresh, password reset routes
2. Create `server/authMiddleware.ts` with JWT verification middleware
3. Add `users` table to PostgreSQL schema
4. Create `src/lib/auth.ts` client-side auth helper
5. Add login/register pages to `public/` or integrate into existing UI flow
6. Create email templates (verification, password reset)
7. Configure SMTP provider for transactional email

---

**End of Authentication Architecture Document — Awaiting Review**