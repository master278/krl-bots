# KRL BOTS Marketplace Payment Architecture

**Version:** 1.0  
**Status:** Phase 2 — Architecture Finalization  
**Date:** Sat Dec 26 2026

---

## Table of Contents

1. [Executive Summary](#executive-summary)
2. [Payment Provider Evaluation](#payment-provider-evaluation)
3. [Recommended Payment Architecture](#recommended-payment-architecture)
4. [Commission Calculation](#commission-calculation)
5. [Checkout Flow](#checkout-flow)
6. [Webhook Handling](#webhook-handling)
7. [Idempotency & Duplicate Protection](#idempotency--duplicate-protection)
8. [Refunds & Disputes](#refunds--disputes)
9. [Seller Payouts](#seller-payouts)
10. [South Africa Considerations](#south-africa-considerations)
11. [API Endpoints](#api-endpoints)
14. [Security Considerations](#security-considerations)

---

## Executive Summary

KRL BOTS marketplace payments will be processed through **Polar.sh** as the primary payment provider (merchant of record), with **Stripe** as a documented fallback. Polar is recommended because it:

- Operates in South Africa (seller's location)
- Handles VAT/sales tax automatically
- Handles marketplace payouts to sellers
- Provides checkout sessions with webhook notifications
- Supports both one-time purchases and subscriptions

KRL BOTS earns a **20% commission** on standard sales and **15%** on approved high-volume seller sales. All financial calculations use **integer minor currency units** (cents) to prevent floating-point rounding errors.

---

## Payment Provider Evaluation

### Option A: Stripe

| Criterion | Assessment |
|---|---|
| **South Africa merchant support** | ❌ Limited — Stripe does not support South Africa as a merchant country for direct payouts |
| **International customers** | ✅ Excellent global coverage |
| **Marketplace payments** | ✅ Stripe Connect supports marketplace split payments |
| **Seller payouts** | ✅ Stripe Connect payouts |
| **Webhook support** | ✅ Comprehensive |
| **Tax handling** | ⚠️ Stripe Tax available but requires separate setup |
| **Pricing** | 2.9% + 30¢ per transaction (standard) |
| **Integration complexity** | Moderate — Stripe Connect marketplace setup required |

**Verdict:** Not viable as primary provider for South Africa-based merchant. Could be used as fallback for non-South African sellers.

### Option B: Polar.sh (RECOMMENDED)

| Criterion | Assessment |
|---|---|
| **South Africa merchant support** | ✅ Yes — Polar supports South African merchants |
| **International customers** | ✅ Global payment methods |
| **Marketplace payments** | ✅ Native marketplace/seller payout model |
| **Seller payouts** | ✅ Automated payouts to sellers |
| **Webhook support** | ✅ Checkout session webhooks |
| **Tax handling** | ✅ Built-in VAT/sales tax calculation |
| **Pricing** | Transaction fee + platform fee (competitive) |
| **Integration complexity** | Low — Checkout Links + webhook verification |

**Verdict:** Recommended as primary payment provider.

### Option C: PayFast (South Africa)

| Criterion | Assessment |
|---|---|
| **South Africa merchant support** | ✅ Yes — South African specialist |
| **International customers** | ⚠️ Limited international reach |
| **Marketplace payments** | ❌ No native marketplace split payments |
| **Seller payouts** | ✅ Local bank payouts |
| **Webhook support** | ✅ Payment notifications |
| **Tax handling** | ⚠️ Manual VAT calculation |
| **Pricing** | Competitive local rates |
| **Integration complexity** | Moderate |

**Verdict:** Suitable as secondary option for South African buyers, but lacks marketplace split-payment capability.

### Option D: Peach Payments (South Africa)

| Criterion | Assessment |
|---|---|
| **South Africa merchant support** | ✅ Yes |
| **International customers** | ⚠️ Limited |
| **Marketplace payments** | ❌ No native marketplace split payments |
| **Seller payouts** | ✅ Local payouts |
| **Webhook support** | ✅ Payment notifications |
| **Tax handling** | ⚠️ Manual |
| **Pricing** | Competitive local rates |
| **Integration complexity** | Moderate |

**Verdict:** Suitable as secondary option, but lacks marketplace infrastructure.

### Recommendation: Polar.sh Primary

Polar.sh is recommended because it natively handles the marketplace model (buyer pays → Polar collects → Polar splits commission → pays seller), handles tax compliance, and supports South African merchants. Stripe Connect could be added later for international sellers who require it.

---

## Recommended Payment Architecture

### Payment Flow

```
Buyer clicks "Buy" on product page
    │
    ▼
Desktop app opens Polar Checkout Link (external browser)
    │
    ▼
Customer enters payment details on Polar checkout
    │
    ▼
Polar processes payment, calculates tax, applies commission split
    │
    ▼
Polar redirects to: https://krl-bots.onrender.com/checkout/success?checkout_id={CHECKOUT_ID}
    │
    ▼
Desktop app calls Polar API: GET /v1/checkouts/{checkout_id}
    │
    ▼
If status == "succeeded":
    → Desktop app calls Polar API (via server proxy) to verify
    → Server signs license key via Ed25519
    → Server records purchase in PostgreSQL
    → Server calculates commission (20% or 15%)
    → Server records commission entry
    → License key shown to buyer
    │
    ▼
Buyer activates key in app → POST /api/license
    │
    ▼
Local SQLite stores license key, unlocks entitlements
    │
    ▼
Product installed into workspace (if applicable)
```

### Payment Processing Architecture

```
┌─────────────────┐     ┌──────────────────┐      ┌──────────────────┐
│   Customer      │     │   Polar.sh       │      │   KRL BOTS API   │
│   (Buyer)       │     │   (Merchant)     │      │   (Node/Express) │
└────────┬────────┘     └────────┬─────────┘      └────────┬─────────┘
         │                        │                         │
         │ 1. Checkout redirect   │                         │
         ├────────────────────────>│                         │
         │                        │                         │
         │                        │ 2. Payment processed    │
         │                        │ 3. Webhook notification │
         │                        ├─────────────────────────>│
         │                        │                         │
         │                        │ 4. Verify checkout      │
         │                        ├─────────────────────────>│
         │                        │                         │
         │                        │ 5. Verify response      │
         │                        │<────────────────────────┤
         │                        │                         │
         │ 6. Redirect with       │                         │
         │    checkout_id         │                         │
         ├────────────────────────>│                         │
         │                        │                         │
         │ 7. Verify checkout     │                         │
         │    (server-side)       │                         │
         │<───────────────────────┤                         │
         │                        │                         │
         │ 8. Show license key    │                         │
         ├────────────────────────>│                         │
         │                        │                         │
```

### Server-Side Verification (Critical)

**Never trust frontend payment confirmation.** The server must verify every purchase directly with Polar:

```
GET /v1/checkouts/{checkout_id}
Headers: Authorization: Bearer {POLAR_ACCESS_TOKEN}
Response: { id, status, customer_email, amount, total_amount, currency, metadata }
```

Only `status === "succeeded"` triggers license key issuance.

---

## Commission Calculation

All calculations use **integer minor currency units** (cents) to prevent floating-point rounding errors.

### Commission Rates

| Seller Type | Commission Rate | Seller Receives | KRL BOTS Receives |
|---|---|---|---|
| Standard | 20% | 80% | 20% |
| Approved High-Volume | 15% | 85% | 15% |
| Free Product | 0% | 100% | 0% |

### Calculation Formula

```
gross_cents = price_cents (from product)
commission_cents = floor(gross_cents * commission_rate / 100)
seller_net_cents = gross_cents - commission_cents
```

### Examples (as specified in requirements)

| Product Price | Commission Rate | Seller Receives | KRL BOTS Commission |
|---|---|---|---|
| R100 (10000 cents) | 20% | R80 (8000 cents) | R20 (2000 cents) |
| R250 (25000 cents) | 20% | R200 (20000 cents) | R50 (5000 cents) |
| R500 (50000 cents) | 20% | R400 (40000 cents) | R100 (10000 cents) |
| R1,000 (100000 cents) | 20% | R800 (80000 cents) | R200 (20000 cents) |
| R100 (10000 cents) | 15% (approved) | R85 (8500 cents) | R15 (1500 cents) |

### Payment Processing Fees

Payment processing fees (charged by Polar/Stripe) are **separate** from platform commission:

```
gross_cents = price_cents
processing_fee_cents = polar_fee (varies by payment method)
commission_cents = floor(gross_cents * commission_rate / 100)
seller_net_cents = gross_cents - commission_cents - processing_fee_cents
```

Processing fees are borne by the seller (deducted from seller net) unless the product price explicitly includes them.

---

## Checkout Flow

### 1. Create Checkout Link (Seller/Admin)

Seller creates a Polar Checkout Link via Polar dashboard or API:
- Product selected
- Success URL: `https://krl-bots.onrender.com/checkout/success?checkout_id={CHECKOUT_ID}`
- Metadata: `{tier: "pro", seats: "1", days: "365"}` (controls license tier/duration)
- Optional: discount, tax settings

### 2. Customer Pays

Customer clicks "Buy" → redirected to Polar checkout page → enters payment details → completes payment.

### 3. Server Verifies

```
GET https://api.polar.sh/v1/checkouts/{checkout_id}
Headers: Authorization: Bearer {POLAR_ACCESS_TOKEN}

Response:
{
  "id": "checkout_uuid",
  "status": "succeeded",
  "customer_email": "buyer@example.com",
  "metadata": {
    "tier": "pro",
    "seats": "1",
    "days": "365"
  },
  "amount": 15000,
  "currency": "USD"
}
```

### 4. Server Issues License Key

```
payload = {
  v: 1,
  tier: "pro",
  email: "buyer@example.com",
  seats: 1,
  issuedAt: now,
  expiresAt: now + 365 days
}
key = "KRL1." + base64url(payload) + "." + base64url(ed25519_sign(payload))
```

### 5. Record Purchase

```
INSERT INTO marketplace_purchases (
  id, product_id, buyer_id, price_cents, currency,
  commission_rate, commission_cents, seller_net_cents,
  checkout_session_id, payment_status, license_key,
  license_expires_at, license_seats, metadata, created_at
)
```

---

## Webhook Handling

### Webhook Endpoint

`POST /api/marketplace/webhooks/polar`

Polar sends webhook events for:
- `checkout.succeeded` — Payment completed
- `checkout.failed` — Payment failed
- `checkout.expired` — Checkout expired without payment

### Webhook Processing

```
1. Verify webhook signature (Polar webhook secret)
2. Parse event payload
3. Match checkout_session_id to purchase record
4. If event == checkout.succeeded:
   - Verify purchase not already processed (idempotency)
   - Mark purchase as completed
   - Issue license key (if not already issued)
   - Record commission
   - Broadcast SSE: license_updated
5. Return 200 OK
```

### Duplicate Webhook Protection

- Each checkout session ID is processed only once
- `issued_keys` table stores issued keys keyed by checkout session ID
- Duplicate webhooks for same session return 200 OK without re-issuing
- Idempotency key = `polar:{checkout_id}`

---

## Idempotency & Duplicate Protection

| Scenario | Protection Mechanism |
|---|---|
| Double webhook delivery | Checkout session ID stored after first processing; duplicates rejected |
| User refreshes success page | `existingKey()` check returns cached key without re-contacting Polar |
| User clicks "Buy" twice | Two separate checkout sessions created; each treated independently |
| Network timeout during key issuance | Idempotency key prevents duplicate key generation |
| Database write fails midway | Transaction wraps purchase record + commission record atomically |

---

## Refunds & Disputes

### Refund Flow

```
Customer requests refund → Support ticket created
    │
    ▼
Admin reviews refund request
    │
    ▼
Admin approves refund in Polar dashboard
    │
    ▼
Polar processes refund to customer
    │
    ▼
Polar webhook: checkout.refunded
    │
    ▼
Server marks purchase as refunded
    │
    ▼
Server revokes license key (marks as revoked in DB)
    │
    ▼
Server reverses commission (if already paid to seller, deduct from future payouts)
    │
    ▼
Server broadcasts: license_revoked
    │
    ▼
App next startup: license check fails → reverts to Free tier
```

### Dispute Management

- Customer disputes charge with payment provider
- Polar notifies KRL BOTS via webhook
- Purchase marked as `disputed`
- License key remains valid until dispute resolved
- If dispute resolved in customer's favor: license revoked, commission reversed
- If dispute resolved in seller's favor: license remains valid

---

## Seller Payouts

### Payout Model (Initial: Admin-Managed)

```
Seller requests payout → POST /api/marketplace/payouts/request
    │
    ▼
Admin reviews payout request in admin dashboard
    │
    ▼
Admin approves → Polar payout to seller
    │
    ▼
Payout status updated in database
    │
    ▼
Seller receives funds
```

### Payout States

| State | Meaning |
|---|---|
| `pending` | Seller requested payout, awaiting admin approval |
| `approved` | Admin approved, payout initiated |
| `paid` | Payout confirmed by payment provider |
| `failed` | Payout failed (bank error, etc.) |

### Minimum Payout Threshold

- Default: R500 (50000 cents) or equivalent in seller's currency
- Configurable by admin
- Below threshold: balance remains in `pending_balance`

### Balance Tracking

```
available_balance_cents = sum(completed commission_cents) - sum(paid payouts)
pending_balance_cents = sum(pending commission_cents)
```

Seller cannot request payout exceeding `available_balance_cents`.

---

## South Africa Considerations

| Consideration | Approach |
|---|---|
| **Currency** | ZAR (South African Rand) as primary currency; USD as alternative |
| **VAT/Tax** | Polar handles VAT calculation and remittance for SA customers |
| **Payment methods** | Credit/debit cards, EFT, PayPal (via Polar) |
| **Payout method** | Bank transfer to South African bank account (via Polar) |
| **Regulatory** | POPIA compliance for customer data; FICA if required for high-volume sellers |
| **Currency conversion** | Polar handles ZAR ↔ USD conversion at point of sale |

---

## API Endpoints

### Public Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `GET /api/marketplace/products/:id` | GET | Product detail (includes price) |
| `GET /checkout/success` | GET | Checkout success page (license issuance) |

### Authenticated Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `POST /api/marketplace/purchases` | POST | Record purchase (called after Polar verification) |
| `GET /api/marketplace/purchases` | GET | My purchases |
| `POST /api/marketplace/payouts/request` | POST | Request seller payout |
| `GET /api/marketplace/payouts` | GET | My payout history |
| `GET /api/marketplace/commissions` | GET | My commission history |

### Admin Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `POST /api/marketplace/webhooks/polar` | POST | Polar webhook handler |
| `GET /api/marketplace/admin/commissions` | GET | All commissions |
| `GET /api/marketplace/admin/payouts` | GET | All payouts |
| `PATCH /api/marketplace/admin/payouts/:id/approve` | PATCH | Approve payout |
| `PATCH /api/marketplace/admin/commission-config` | PATCH | Configure commission rates |

---

## Security Considerations

| Threat | Mitigation |
|---|---|
| **Frontend payment spoofing** | Never trust frontend payment status; always verify with Polar API server-side |
| **Webhook forgery** | Verify Polar webhook signature (Polar webhook secret) |
| **Duplicate payments** | Idempotency key per checkout session ID |
| **Commission tampering** | Commission calculated server-side only; frontend cannot set commission rate |
| **Refund abuse** | Refunds require admin approval; license key revoked on refund |
| **Payout fraud** | Admin approval required for all payouts; payout limited to available balance |
| **Currency manipulation** | Price stored in cents; currency fixed at product creation |
| **Invoice tampering** | Invoice/purchase record immutable after creation; corrections via reversal entries only |

---

## What Is NOT Handled Here

- **Stripe Connect marketplace** — Stripe is documented as fallback only; primary integration is Polar.sh
- **Subscription billing** — Marketplace products are one-time purchases; subscriptions not in scope for Phase 2
- **Automated seller payouts** — Initial payouts are admin-managed; automation is Phase 3+
- **Multi-currency display** — Prices stored in seller's currency; conversion displayed at checkout by Polar
- **Sales tax collection by KRL BOTS** — Polar handles tax as merchant of record

---

## Next Steps

1. Set up Polar.sh sandbox account for testing
2. Configure `POLAR_ACCESS_TOKEN`, `POLAR_CHECKOUT_LINK`, `POLAR_API_BASE` environment variables
3. Implement `/checkout/success` verification endpoint (already implemented in `server/checkout.ts`)
4. Implement purchase recording and commission calculation
5. Test complete purchase flow in sandbox mode

---

**End of Payment Architecture Document — Awaiting Review**