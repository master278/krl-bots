# KRL BOTS Marketplace Financial Ledger

**Version:** 1.0  
**Status:** Phase 2 — Architecture Finalization  
**Date:** Sat Dec 26 2026

---

## Table of Contents

1. [Overview](#overview)
2. [Ledger Design Principles](#ledger-design-principles)
3. [Chart of Accounts](#chart-of-accounts)
4. [Transaction Types](#transaction-types)
5. [Commission Calculation Model](#commission-calculation-model)
6. [Balance Model](#balance-model)
7. [Transaction Flow Examples](#transaction-flow-examples)
8. [Refunds & Disputes](#refunds--disputes)
9. [Payouts](#payouts)
10. [Financial Reconciliation](#financial-reconciliation)
11. [Database Schema](#database-schema)
12. [API Endpoints](#api-endpoints)
13. [Audit & Compliance](#audit--compliance)
14. [Edge Cases](#edge-cases)

---

## Overview

The financial ledger is the **system of record** for all KRL BOTS marketplace money movement. Every cent that flows through the platform must be recorded as an immutable, auditable transaction. The ledger uses **integer minor currency units** (cents) throughout to prevent floating-point rounding errors.

**Core principle:** Every financial event creates an immutable ledger entry. No entry is ever deleted or modified; corrections are made via reversing entries.

---

## Ledger Design Principles

| Principle | Description |
|---|---|
| **Double-entry concepts** | Every payment affects at least two ledger entries (gross → commission + seller net) |
| **Immutability** | Ledger entries are never deleted or modified; corrections use reversing entries |
| **Idempotency** | Same purchase/checkout cannot create duplicate ledger entries |
| **Auditability** | Every ledger entry references its source transaction (checkout ID, purchase ID) |
| **Integer math** | All amounts stored in cents (minor currency units) |
| **Balances derivable** | All balances are calculated from ledger entries, not stored as standalone counters |
| **Multi-currency ready** | Currency stored per transaction; conversion rates stored at time of transaction |

---

## Chart of Accounts

### Platform Accounts (KRL BOTS)

| Account Code | Account Name | Type | Description |
|---|---|---|---|
| `PLATFORM_REVENUE` | Platform Revenue | Revenue | Commission earned from marketplace sales |
| `PLATFORM_REFUNDS` | Platform Refunds | Contra-Revenue | Commission reversed on refunds |
| `PLATFORM_PROCESSING_FEES` | Processing Fees | Expense | Payment processor fees borne by platform |

### Seller Accounts (Per Seller)

| Account Code | Account Name | Type | Description |
|---|---|---|---|
| `SELLER_GROSS_EARNINGS` | Seller Gross Earnings | Revenue | Total gross sales before commission |
| `SELLER_COMMISSION_PAID` | Seller Commission Paid | Expense | Commission paid to KRL BOTS |
| `SELLER_NET_EARNINGS` | Seller Net Earnings | Revenue | Gross earnings minus commission |
| `SELLER_PAYOUTS` | Seller Payouts | Expense | Payouts sent to seller |
| `SELLER_REFUNDS` | Seller Refunds | Contra-Revenue | Refunds issued to buyers |

### System Accounts

| Account Code | Account Name | Type | Description |
|---|---|---|---|
| `PLATFORM_CASH` | Platform Cash | Asset | Money received from buyers (before payout) |
| `PLATFORM_PAYABLE` | Platform Payable | Liability | Money owed to sellers (pending payout) |

---

## Transaction Types

| Type | Code | Description | Debit Account | Credit Account |
|---|---|---|---|---|
| Purchase completed | `purchase.completed` | Customer pays for product | `PLATFORM_CASH` | `SELLER_GROSS_EARNINGS` |
| Commission accrued | `commission.accrued` | Platform commission on sale | `SELLER_GROSS_EARNINGS` | `PLATFORM_REVENUE` |
| Seller net credited | `seller.net_credited` | Seller's net after commission | `SELLER_GROSS_EARNINGS` | `SELLER_NET_EARNINGS` |
| Processing fee | `processing.fee` | Payment processor fee | `PLATFORM_REVENUE` | `PLATFORM_PROCESSING_FEES` |
| Payout approved | `payout.approved` | Payout approved for seller | `PLATFORM_PAYABLE` | `SELLER_PAYOUTS` |
| Payout paid | `payout.paid` | Payout sent to seller | `SELLER_PAYOUTS` | `PLATFORM_CASH` |
| Refund issued | `refund.issued` | Customer refund processed | `PLATFORM_REFUNDS` | `PLATFORM_CASH` |
| Commission reversed | `commission.reversed` | Commission reversed on refund | `PLATFORM_REVENUE` | `SELLER_COMMISSION_PAID` |
| Seller refund | `seller.refund` | Seller's share of refund | `SELLER_NET_EARNINGS` | `SELLER_REFUNDS` |

---

## Commission Calculation Model

All calculations use **integer minor currency units** (cents).

### Standard Commission (20%)

```
gross_cents = product.price_cents
commission_cents = floor(gross_cents * 20 / 100)
seller_net_cents = gross_cents - commission_cents
```

### Approved Seller Commission (15%)

```
gross_cents = product.price_cents
commission_cents = floor(gross_cents * 15 / 100)
seller_net_cents = gross_cents - commission_cents
```

### Free Product (0%)

```
gross_cents = 0
commission_cents = 0
seller_net_cents = 0
```

### Rounding Policy

All commission calculations use **floor division** (round down). The platform always rounds in its own favor to avoid overpaying sellers. Any remainder from division remains with the platform.

**Example:** R103 sale at 20% commission:
- commission_cents = floor(103 * 20 / 100) = floor(20.6) = 20 cents
- seller_net_cents = 103 - 20 = 83 cents

### Commission Rate Determination

| Condition | Rate |
|---|---|
| Free product (price_cents = 0) | 0% |
| Standard seller | 20% |
| Approved high-volume seller | 15% |
| Seller suspended | N/A (no new sales) |

The commission rate is **locked at purchase time** and stored in `marketplace_commissions.commission_rate`. Subsequent rate changes do not affect existing purchases.

---

## Balance Model

All balances are **derived from ledger entries**, not stored as standalone counters. This ensures consistency and auditability.

### Seller Balance Calculation

```
available_balance_cents =
  SUM(commission_cents WHERE status = 'completed' AND seller_id = X)
- SUM(payout_cents WHERE status = 'paid' AND seller_id = X)
- SUM(refund_cents WHERE seller_id = X AND status = 'completed')

pending_balance_cents =
  SUM(commission_cents WHERE status = 'pending' AND seller_id = X)

total_earned_cents =
  SUM(commission_cents WHERE seller_id = X AND status IN ('pending', 'paid'))
```

### Platform Balance Calculation

```
platform_revenue_cents =
  SUM(commission_cents WHERE status IN ('pending', 'paid'))

platform_payable_cents =
  SUM(seller_net_cents WHERE status = 'pending' AND seller_id = X)
  - SUM(payout_cents WHERE status = 'paid' AND seller_id = X)
```

---

## Transaction Flow Examples

### Example 1: Standard Purchase (R100, 20% commission)

```
Transaction 1: Purchase completed
  DR PLATFORM_CASH         10000 cents
  CR SELLER_GROSS_EARNINGS 10000 cents

Transaction 2: Commission accrued
  DR SELLER_GROSS_EARNINGS  2000 cents
  CR PLATFORM_REVENUE        2000 cents

Transaction 3: Seller net credited
  DR SELLER_GROSS_EARNINGS  8000 cents
  CR SELLER_NET_EARNINGS    8000 cents

Result:
  Platform cash: +10000 cents
  Platform revenue: +2000 cents
  Seller gross: +10000 cents
  Seller commission: -2000 cents
  Seller net: +8000 cents
  Seller available balance: +8000 cents
```

### Example 2: Refund (R100 purchase, 20% commission)

```
Transaction 1: Refund issued
  DR PLATFORM_REFUNDS      10000 cents
  CR PLATFORM_CASH         10000 cents

Transaction 2: Commission reversed
  DR PLATFORM_REVENUE       2000 cents
  CR SELLER_COMMISSION_PAID  2000 cents

Transaction 3: Seller refund
  DR SELLER_NET_EARNINGS     8000 cents
  CR SELLER_REFUNDS          8000 cents

Result:
  Platform cash: -10000 cents (refunded to buyer)
  Platform revenue: -2000 cents (commission reversed)
  Seller gross: unchanged (10000)
  Seller commission: -2000 cents (reversed)
  Seller net: -8000 cents (refunded)
  Seller available balance: -8000 cents
```

### Example 3: Payout (Seller requests R800 payout)

```
Transaction 1: Payout approved
  DR PLATFORM_PAYABLE      8000 cents
  CR SELLER_PAYOUTS        8000 cents

Transaction 2: Payout paid
  DR SELLER_PAYOUTS        8000 cents
  CR PLATFORM_CASH         8000 cents

Result:
  Platform payable: -8000 cents
  Seller payouts: +8000 cents
  Platform cash: -8000 cents
  Seller available balance: -8000 cents
```

---

## Refunds & Disputes

### Refund Lifecycle

| Status | Description | Ledger Impact |
|---|---|---|
| `requested` | Customer requested refund | No ledger entry |
| `approved` | Admin approved refund | Commission reversed, seller net debited |
| `processing` | Refund being processed by payment provider | Platform cash debited |
| `completed` | Refund completed | License revoked |
| `rejected` | Admin rejected refund | No ledger entry |

### Refund Accounting

When a refund is approved:
1. Platform cash debited (gross amount returned to customer)
2. Platform revenue credited (commission reversed)
3. Seller net earnings debited (seller's share returned)
4. License key marked as revoked

### Dispute Lifecycle

| Status | Description | Ledger Impact |
|---|---|---|
| `open` | Customer disputed charge | No ledger entry (license remains valid) |
| `won_by_customer` | Customer won dispute | Refund processed (same as refund flow) |
| `won_by_seller` | Seller won dispute | License remains valid, no ledger change |
| `under_review` | Evidence being collected | No ledger entry |

---

## Payouts

### Payout Request Flow

```
Seller requests payout → POST /api/marketplace/payouts/request
    │
    ▼
1. Validate seller has available balance >= minimum threshold
2. Create payout record with status='pending'
3. Record pending payout in ledger:
   DR PLATFORM_PAYABLE    amount_cents
   CR SELLER_PAYOUTS      amount_cents
4. Return payout ID to seller
    │
    ▼
Admin reviews payout request
    │
    ▼
Admin approves:
    → Update payout status to 'approved'
    → Payment processor sends funds to seller
    │
    ▼
Admin marks as paid:
    → Update payout status to 'paid'
    → No additional ledger entry (already recorded at approval)
```

### Payout State Machine

```
pending ──(admin approves)──> approved ──(processor confirms)──> paid
  │                          │
  └─(admin rejects)────> cancelled
  │
  └─(processor fails)────> failed ──(retry)──> pending
```

### Minimum Payout Threshold

- Default: R500 (50000 cents) or equivalent
- Configurable by admin
- Seller cannot request payout below threshold

---

## Database Schema

### `marketplace_commissions`

```sql
CREATE TABLE marketplace_commissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purchase_id UUID NOT NULL REFERENCES marketplace_purchases(id),
    seller_id UUID NOT NULL REFERENCES seller_profiles(id),
    gross_cents BIGINT NOT NULL,
    commission_rate DECIMAL(5,2) NOT NULL,
    commission_cents BIGINT NOT NULL,
    seller_net_cents BIGINT NOT NULL,
    payment_processor_fee_cents BIGINT DEFAULT 0,
    status VARCHAR(20) DEFAULT 'pending', -- pending, paid, refunded, disputed
    paid_at TIMESTAMPTZ,
    payout_id UUID REFERENCES marketplace_payouts(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_marketplace_commissions_purchase ON marketplace_commissions(purchase_id);
CREATE INDEX idx_marketplace_commissions_seller ON marketplace_commissions(seller_id);
CREATE INDEX idx_marketplace_commissions_status ON marketplace_commissions(status);
CREATE INDEX idx_marketplace_commissions_created_at ON marketplace_commissions(created_at DESC);
```

### `marketplace_payouts`

```sql
CREATE TABLE marketplace_payouts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seller_id UUID NOT NULL REFERENCES seller_profiles(id),
    amount_cents BIGINT NOT NULL,
    currency CHAR(3) DEFAULT 'USD',
    status VARCHAR(20) DEFAULT 'pending', -- pending, approved, paid, failed, cancelled
    payment_reference TEXT,
    requested_at TIMESTAMPTZ DEFAULT NOW(),
    approved_at TIMESTAMPTZ,
    approved_by UUID REFERENCES users(id),
    paid_at TIMESTAMPTZ,
    failure_reason TEXT
);

CREATE INDEX idx_marketplace_payouts_seller ON marketplace_payouts(seller_id);
CREATE INDEX idx_marketplace_payouts_status ON marketplace_payouts(status);
CREATE INDEX idx_marketplace_payouts_created_at ON marketplace_payouts(created_at DESC);
```

---

## API Endpoints

### Seller Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `GET /api/marketplace/commissions` | GET | Seller's commission history |
| `GET /api/marketplace/payouts` | GET | Seller's payout history |
| `POST /api/marketplace/payouts/request` | POST | Request payout (must exceed minimum threshold) |
| `GET /api/marketplace/balance` | GET | Seller's available and pending balance |

### Admin Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `GET /api/marketplace/admin/commissions` | GET | All commissions (filter by seller, status, date) |
| `GET /api/marketplace/admin/payouts` | GET | All payouts |
| `PATCH /api/marketplace/admin/payouts/:id/approve` | PATCH | Approve payout |
| `PATCH /api/marketplace/admin/payouts/:id/reject` | PATCH | Reject payout |
| `PATCH /api/marketplace/admin/commission-config` | PATCH | Configure commission rates (20% / 15%) |
| `GET /api/marketplace/admin/financial-summary` | GET | Platform financial summary (revenue, commissions, payouts) |

---

## Audit & Compliance

| Requirement | Implementation |
|---|---|
| **Immutable ledger** | No DELETE on commission/payout tables; corrections via reversing entries |
| **7-year retention** | Financial data retained 7 years; archived to cold storage after 2 years |
| **Idempotency** | Each purchase generates commission once; duplicate webhooks rejected |
| **Balance reconciliation** | Automated daily job verifies derived balances match ledger sums |
| **Audit trail** | Every commission/payout references purchase ID and checkout session ID |
| **Tax reporting** | Commission and payout data exportable for tax reporting |

### Reconciliation Query

```sql
-- Verify platform cash balance matches ledger
SELECT 
  SUM(CASE WHEN account = 'PLATFORM_CASH' AND type = 'credit' THEN amount_cents
           WHEN account = 'PLATFORM_CASH' AND type = 'debit' THEN -amount_cents
           ELSE 0 END) as calculated_balance
FROM ledger_entries;

-- Should match actual platform cash account balance
```

---

## Edge Cases

| Scenario | Handling |
|---|---|
| **Refund exceeds seller net earnings** | Seller net earnings can go negative; seller must earn future sales to cover |
| **Commission rate change mid-period** | Existing purchases keep original rate; new purchases use new rate |
| **Currency conversion** | Each transaction stores its currency; conversion rates stored at transaction time |
| **Partial refund** | Refund amount proportional to original purchase; commission reversed proportionally |
| **Chargeback** | Treated as refund; license revoked; commission reversed |
| **Negative seller balance** | Seller cannot request payout until balance positive; future sales applied to negative balance first |

---

## Next Steps

Upon approval of this financial ledger architecture:

1. Implement `marketplace_commissions` and `marketplace_payouts` tables
2. Implement commission calculation service
3. Implement payout request and approval workflow
4. Implement financial reconciliation job
5. Create financial reports for admin dashboard

---

**End of Financial Ledger Document — Awaiting Review**