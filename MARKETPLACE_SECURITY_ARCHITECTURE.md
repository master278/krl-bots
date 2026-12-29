# KRL BOTS Marketplace Security Architecture

**Version:** 1.0  
**Status:** Phase 2 — Architecture Finalization  
**Date:** Sat Dec 26 2026

---

## Table of Contents

1. [Overview](#overview)
2. [Security Principles](#security-principles)
3. [Threat Model](#threat-model)
4. [Authentication & Authorization](#authentication--authorization)
5. [Product Security](#product-security)
6. [Purchase & Payment Security](#purchase--payment-security)
7. [Data Security](#data-security)
8. [Network Security](#network-security)
9. [Infrastructure Security](#infrastructure-security)
10. [Audit & Monitoring](#audit--monitoring)
11. [Incident Response](#incident-response)
12. [Security Boundaries](#security-boundaries)

---

## Overview

KRL BOTS Marketplace security is built on the principle that **the desktop application remains the trust boundary**. The marketplace is a cloud-connected overlay that must never compromise the security of the local workspace. All marketplace interactions are mediated through verified, server-side validation, and no marketplace code executes within the desktop application context.

---

## Security Principles

| Principle | Description |
|---|---|
| **Local-first security** | The desktop app remains the trust boundary; marketplace cannot compromise local security |
| **Zero-trust marketplace** | All marketplace data (products, purchases, users) is treated as untrusted until verified |
| **No arbitrary code execution** | Marketplace products are configuration-only; no executable code from sellers |
| **Approval preserved** | The existing tool approval architecture is never bypassed |
| **Defense in depth** | Multiple layers of validation (client, API, database) |
| **Least privilege** | Users, sellers, and admins have minimum necessary permissions |
| **Audit everything** | All security-relevant events are logged and retained |

---

## Threat Model

### Threat Actors

| Actor | Capabilities | Motivations |
|---|---|---|
| **External attacker** | Network access, credential theft, phishing | Steal data, disrupt service, financial gain |
| **Malicious seller** | Can upload products, create listings | Distribute malware, scam buyers, manipulate ratings |
| **Malicious buyer** | Can purchase products, leave reviews | Fraudulent refunds, review manipulation, service abuse |
| **Insider (admin)** | Database access, admin panel | Data exfiltration, unauthorized payouts, suppression |
| **Compromised desktop** | Local malware, physical access | Steal API keys, license keys, local data |

### Threat Scenarios & Mitigations

| Threat | Impact | Likelihood | Mitigation |
|---|---|---|---|
| **Malicious product upload** | High | Medium | Package validation, signature verification, no executable files, admin approval |
| **Payment fraud** | High | Medium | Server-side verification, idempotency, webhook signature validation |
| **License key theft** | Medium | Medium | Short-lived keys, offline verification, key revocation |
| **Seller account takeover** | High | Low | Strong auth, MFA option, email verification, suspicious activity detection |
| **Direct database access** | Critical | Low | Encrypted database, least-privilege DB access, audit logging |
| **Webhook forgery** | High | Medium | Webhook signature verification, IP allowlisting |
| **Cross-site scripting (XSS)** | Medium | Medium | CSP headers, input sanitization, output encoding |
| **Cross-site request forgery (CSRF)** | Medium | Medium | SameSite cookies, origin validation, CSRF tokens for state changes |
| **API key leakage** | Critical | Low | Environment variables, secrets management, key rotation |
| **License key cracking** | Medium | Low | Ed25519 signatures, offline verification, key revocation |

---

## Authentication & Authorization

### Authentication Architecture

KRL BOTS Marketplace uses a **dual-token model**:

| Token | Purpose | Storage | Lifetime |
|---|---|---|---|
| **Access Token** (JWT) | API authentication | Memory only (JS variable) | 15 minutes |
| **Refresh Token** | Token refresh | HttpOnly cookie | 30 days |
| **License Key** (Ed25519) | Unlock marketplace entitlements | Local `license.json` | Per-purchase (365 days typical) |
| `KRL_BOTS_TOKEN` | Desktop service access | Desktop config (DPAPI) | Permanent |

### Role-Based Access Control

| Role | Can Browse | Can Purchase | Can Sell | Can Moderate | Can Admin |
|---|---|---|---|---|---|
| **buyer** | ✅ | ✅ (after email verify) | ❌ | ❌ | ❌ |
| **seller** | ✅ | ✅ | ✅ (after verification) | ❌ | ❌ |
| **admin** | ✅ | ✅ | ✅ | ✅ | ✅ |

### Authorization Checks

Every API endpoint enforces authorization:

```
GET /api/marketplace/products → Any authenticated user
POST /api/marketplace/products → Seller role only
PATCH /api/marketplace/products/:id → Product owner or admin
DELETE /api/marketplace/products/:id → Product owner or admin
POST /api/marketplace/purchases → Buyer role only
GET /api/marketplace/admin/* → Admin role only
```

### Session Management

- Access tokens: JWT, 15-minute expiry, stored in memory
- Refresh tokens: Opaque, 30-day expiry, `httpOnly` cookie, `SameSite=Strict`
- Token rotation: New refresh token on each refresh
- Logout: Invalidates refresh token, clears client-side access token

---

## Product Security

### Package Validation

All marketplace products undergo validation before installation:

| Check | Enforcement Point |
|---|---|
| ZIP integrity | Client-side unzip |
| Manifest validity | Server-side JSON schema validation |
| Package checksum | SHA-256 of entire package |
| File checksums | Per-file SHA-256 verification |
| No path traversal | Path resolution relative to package root |
| No executables | Extension allowlist (`.json`, `.md`, `.png`, `.jpg`, `.svg`, `.txt` only) |
| No symlinks | ZIP entry type check |
| Package size | ≤ 50 MB |
| File count | ≤ 1000 files |
| Tool name validity | `^[a-zA-Z][a-zA-Z0-9_-]{0,63}$` |

### Package Signing

- Each package is signed by the seller using Ed25519
- Signature verified against seller's registered public key
- Unsigned packages are rejected
- Signature key rotation supported

### Installation Guardrails

1. **User consent** — User must explicitly confirm installation
2. **Permission disclosure** — All required permissions shown before install
3. **Permission granularity** — User can decline individual permissions
4. **Approval flow** — Installed tools require user approval on first use (existing approval card system)
5. **No auto-execution** - No marketplace code executes without user interaction

---

## Purchase & Payment Security

### Payment Verification

**Never trust frontend payment confirmation.** All purchases are verified server-side:

```
1. Customer completes Polar checkout
2. Polar redirects to /checkout/success?checkout_id={id}
3. Server calls Polar API: GET /v1/checkouts/{id}
4. Verify status === "succeeded"
5. Issue license key (Ed25519 signed)
6. Record purchase in database
```

### Webhook Security

- All Polar webhooks verified using Polar webhook secret
- HMAC signature verification on every webhook
- Replay attack prevention via checkout session ID idempotency
- Webhook endpoints rate-limited

### Financial Security

- Commission calculated server-side only
- No frontend manipulation of prices or commissions
- All financial transactions immutable (append-only ledger)
- Refunds require admin approval
- Payouts require admin approval

---

## Data Security

### Data Classification

| Data Type | Sensitivity | Encryption at Rest | Encryption in Transit |
|---|---|---|---|
| User email | Medium | Yes (AES-256) | Yes (TLS 1.2+) |
| User password hash | High | Yes (bcrypt cost 12) | N/A (never transmitted) |
| Seller bank info | High | Yes (AES-256) | Yes (TLS 1.2+) |
| Purchase history | Medium | Yes (AES-256) | Yes (TLS 1.2+) |
| License keys | High | Yes (AES-256) | Yes (TLS 1.2+) |
| Product descriptions | Low | No | Yes (TLS 1.2+) |
| Audit logs | Medium | Yes (AES-256) | Yes (TLS 1.2+) |

### Data Minimization

- Only collect data necessary for marketplace operation
- Passwords never stored in plaintext
- API keys masked in responses (`••••last4`)
- Personal data deleted on account deletion (GDPR/POPIA compliance)

---

## Network Security

### Transport Security

- All API traffic over HTTPS (TLS 1.2+)
- HSTS header enforced
- Certificate pinning optional for desktop app
- No mixed content

### API Security

| Protection | Implementation |
|---|---|
| **Rate limiting** | 100 requests/minute per IP; 10 requests/minute per sensitive endpoint |
| **CORS** | Restricted to known origins |
| **CSP** | `default-src 'self'`, `script-src 'self'`, `connect-src 'self'` |
| **Input validation** | All inputs validated with Zod schemas |
| **Output encoding** | All user-generated content HTML-escaped |
| **File upload scanning** | ClamAV or equivalent (if file upload enabled) |
| **Request size limits** | 3MB max request body |

---

## Infrastructure Security

### Cloud Infrastructure

| Component | Security Measure |
|---|---|
| **PostgreSQL** | Encrypted at rest, SSL in transit, restricted network access |
| **Object Storage** | Private buckets, signed URLs for downloads, no public read |
| **Compute** | Minimal IAM roles, no public SSH access, security groups |
| **Secrets Management** | Environment variables, encrypted at rest, rotation policy |
| **Logging** | Centralized logging, 90-day retention, tamper-evident |

### Desktop Security

| Component | Security Measure |
|---|---|
| **Electron sandbox** | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` |
| **Preload bridge** | Minimal API surface (`krlBots.switchWorkspace` only) |
| **SQLite encryption** | Optional (future) |
| **Local storage** | No sensitive data in localStorage; access tokens in memory only |

---

## Audit & Monitoring

### Audit Events

All security-relevant events are recorded:

| Event | Data | Retention |
|---|---|---|
| User login | user_id, IP, user_agent, timestamp | 90 days |
| User logout | user_id, IP, timestamp | 90 days |
| Product purchase | purchase_id, amount, buyer_id, timestamp | 7 years |
| Product installation | installation_id, product_id, workspace_id, timestamp | 7 years |
| Seller registration | seller_id, IP, timestamp | 7 years |
| Product approval/rejection | product_id, admin_id, timestamp | 7 years |
| Payout request | payout_id, amount, seller_id, timestamp | 7 years |
| License key activation | key_id, user_id, timestamp | 7 years |
| Failed login attempts | email, IP, timestamp | 90 days |

### Monitoring & Alerting

| Alert | Trigger | Notification |
|---|---|---|
| High failed login rate | >50 failures/hour | Email to admin |
| Suspicious purchase volume | >10 purchases/hour from single user | Email to admin |
| Webhook failure | >5 consecutive webhook failures | Email to admin |
| License key anomaly | Same key activated on 5+ workspaces | Email to admin |
| Server error rate | >5% error rate for 5 minutes | Slack/email to admin |

---

## Incident Response

### Incident Classification

| Severity | Definition | Response Time |
|---|---|---|
| **Critical** | Data breach, payment fraud, system compromise | 1 hour |
| **High** | Service degradation, security bypass attempt | 4 hours |
| **Medium** | Minor vulnerability, performance degradation | 24 hours |
| **Low** | Cosmetic issue, informational | 1 week |

### Response Process

1. **Detect** — Monitoring alert or user report
2. **Triage** — Classify severity, assign owner
3. **Contain** — Isolate affected systems, revoke tokens if needed
4. **Investigate** — Determine root cause and scope
5. **Remediate** — Fix vulnerability, restore service
6. **Notify** — Notify affected users if data exposed
7. **Post-mortem** — Document lessons learned

### Key Revocation

In case of key compromise:
1. Revoke compromised signing key
2. Generate new Ed25519 keypair
3. Publish new public key
4. Invalidate all existing license keys signed with old key
5. Notify users to obtain new keys

---

## Security Boundaries

### Trust Boundary: Desktop ↔ Cloud

```
┌─────────────────┐      HTTPS/JWT      ┌──────────────────┐
│   Desktop App   │◄────────────────────►│   Cloud API      │
│  (trust boundary│                      │   (untrusted)    │
│   for local     │                      │                  │
│   workspace)    │                      │                  │
└─────────────────┘                      └──────────────────┘
```

The desktop application is the **trust boundary**. The cloud API is treated as untrusted:
- All API responses validated before use
- All file downloads checksum-verified
- All license keys signature-verified
- No automatic execution of marketplace content

### Trust Boundary: Cloud ↔ Payment Provider

```
┌──────────────────┐     HTTPS/Webhook     ┌──────────────────┐
│   Cloud API      │◄──────────────────────►│   Polar.sh       │
│   (trusted)      │   (verified webhooks)  │   (merchant)     │
└──────────────────┘                      └──────────────────┘
```

Payment provider is trusted for payment processing but **not** for purchase verification — every checkout is verified via API before license issuance.

---

## Security Checklist

- [ ] JWT access tokens with 15-minute expiry
- **Refresh tokens** in `httpOnly`, `Secure`, `SameSite=Strict` cookies
- **Rate limiting** on all auth and checkout endpoints
- **Input validation** with Zod schemas on all inputs
- **Output encoding** for all user-generated content
- **CSP headers** with `script-src 'self'`
- **Package checksum verification** on install
- **Package signature verification** using Ed25519
- **Server-side payment verification** via Polar API
- **Webhook signature verification** for Polar webhooks
- **License key revocation** capability
- **Audit logging** for all security-relevant events
- **Password hashing** with bcrypt cost 12
- **SQL injection prevention** via parameterized queries
- **No secrets in frontend code**
- **Environment variable secrets** for API keys

---

## Next Steps

Upon approval of this security architecture:

1. Implement authentication middleware with JWT verification
2. Implement package validation and signing verification
3. Implement webhook signature verification for Polar
4. Implement rate limiting middleware
5. Create security test suite
6. Conduct third-party security review before launch

---

**End of Security Architecture Document — Awaiting Review**