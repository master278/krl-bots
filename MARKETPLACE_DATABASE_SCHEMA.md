# KRL BOTS Marketplace Database Schema

**Version:** 1.0  
**Status:** Phase 2 — Architecture Finalization  
**Date:** Sat Dec 26 2026

---

## Table of Contents

1. [Overview](#overview)
2. [Database Strategy](#database-strategy)
3. [Cloud Schema (PostgreSQL)](#cloud-schema-postgresql)
4. [Local Schema (SQLite)](#local-schema-sqlite)
5. [Entity Relationship Diagram](#entity-relationship-diagram)
6. [Indexing Strategy](#indexing-strategy)
7. [Migration Strategy](#migration-strategy)
8. [Data Retention & Archival](#data-retention--archival)
9. [Backward Compatibility](#backward-compatibility)

---

## Overview

KRL BOTS uses a **dual-database strategy**:

| Database | Location | Purpose | Technology |
|---|---|---|---|
| **Cloud Marketplace DB** | Managed PostgreSQL (Render/AWS) | Users, sellers, products, purchases, commissions, payouts, reviews | PostgreSQL 15+ |
| **Local Workspace DB** | SQLite on user's machine | Bots, rooms, messages, tools, audit, local cache of marketplace products | SQLite (node:sqlite) |

The two databases are **not synchronized in real-time**. The local SQLite caches marketplace product data for offline browsing, but purchases and financial transactions are authoritative only in the cloud PostgreSQL database.

---

## Database Strategy

### Write Path
1. User purchases product via Polar checkout
2. Polar webhook hits cloud API
3. Cloud API verifies with Polar API
4. Cloud API writes purchase to PostgreSQL
5. Cloud API signs license key via `license.ts`
6. License key returned to client
7. Client activates key via `POST /api/license`
8. Local SQLite stores license key and unlocks entitlements

### Read Path (Marketplace Browsing)
1. Desktop app checks local SQLite cache timestamp
2. If cache stale (>24h) AND online: `GET /api/marketplace/products` → cloud API
3. Cloud API reads from PostgreSQL
4. Desktop app upserts products into local SQLite `marketplace_products` table
5. UI renders from local SQLite (offline-capable)

---

## Cloud Schema (PostgreSQL)

### `users`

```sql
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    email_verified BOOLEAN DEFAULT FALSE,
    password_hash VARCHAR(255) NOT NULL,
    display_name VARCHAR(100),
    username VARCHAR(50) UNIQUE,
    country CHAR(2), -- ISO 3166-1 alpha-2
    role VARCHAR(20) DEFAULT 'buyer', -- buyer, seller, admin
    status VARCHAR(20) DEFAULT 'active', -- active, suspended, banned
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    last_login_at TIMESTAMPTZ,
    email_verification_token VARCHAR(255),
    password_reset_token VARCHAR(255),
    password_reset_expires TIMESTAMPTZ
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_username ON users(username);
CREATE INDEX idx_users_role ON users(role);
CREATE INDEX idx_users_status ON users(status);
```

### `seller_profiles`

```sql
CREATE TABLE seller_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    business_name VARCHAR(200),
    business_description TEXT,
    contact_email VARCHAR(255),
    country CHAR(2),
    status VARCHAR(20) DEFAULT 'pending', -- pending, verified, suspended
    commission_rate DECIMAL(5,2) DEFAULT 20.00, -- 20.00 or 15.00
    total_sales INTEGER DEFAULT 0,
    gross_revenue_cents BIGINT DEFAULT 0,
    net_earnings_cents BIGINT DEFAULT 0,
    available_balance_cents BIGINT DEFAULT 0,
    pending_balance_cents BIGINT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    verified_at TIMESTAMPTZ,
    suspended_at TIMESTAMPTZ,
    suspension_reason TEXT
);

CREATE UNIQUE INDEX idx_seller_profiles_user_id ON seller_profiles(user_id);
CREATE INDEX idx_seller_profiles_status ON seller_profiles(status);
CREATE INDEX idx_seller_profiles_commission_rate ON seller_profiles(commission_rate);
```

### `marketplace_products`

```sql
CREATE TABLE marketplace_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seller_id UUID NOT NULL REFERENCES seller_profiles(id) ON DELETE CASCADE,
    category VARCHAR(50) NOT NULL, -- ai-agent, specialist-prompt, prompt-collection, automation-workflow, multi-agent-team, mcp-integration, business-solution, developer-tool
    name VARCHAR(200) NOT NULL,
    short_description VARCHAR(500),
    full_description TEXT,
    price_cents BIGINT DEFAULT 0, -- 0 = free
    currency CHAR(3) DEFAULT 'USD',
    version VARCHAR(50) DEFAULT '1.0.0',
    compatibility TEXT, -- JSON array of compatible KRL BOTS versions
    installation_instructions TEXT,
    requirements TEXT, -- JSON array
    changelog TEXT,
    support_info TEXT,
    refund_policy TEXT,
    images TEXT[], -- array of object storage URLs
    status VARCHAR(20) DEFAULT 'pending', -- pending, approved, rejected, suspended
    audit_trail JSONB DEFAULT '[]', -- array of {actor, action, timestamp, reason}
    download_url TEXT, -- signed object storage URL
    package_checksum VARCHAR(64), -- SHA-256 of package file
    package_size_bytes BIGINT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    approved_at TIMESTAMPTZ,
    approved_by UUID REFERENCES users(id),
    rejected_at TIMESTAMPTZ,
    rejection_reason TEXT
);

CREATE INDEX idx_marketplace_products_seller_id ON marketplace_products(seller_id);
CREATE INDEX idx_marketplace_products_category ON marketplace_products(category);
CREATE INDEX idx_marketplace_products_status ON marketplace_products(status);
CREATE INDEX idx_marketplace_products_price ON marketplace_products(price_cents);
CREATE INDEX idx_marketplace_products_created_at ON marketplace_products(created_at DESC);
CREATE INDEX idx_marketplace_products_search ON marketplace_products USING gin(to_tsvector('english', name || ' ' || short_description || ' ' || full_description));
```

### `marketplace_purchases`

```sql
CREATE TABLE marketplace_purchases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES marketplace_products(id) ON DELETE RESTRICT,
    buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    price_cents BIGINT NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'USD',
    commission_rate DECIMAL(5,2) NOT NULL, -- 20.00 or 15.00 at time of purchase
    commission_cents BIGINT NOT NULL,
    seller_net_cents BIGINT NOT NULL,
    checkout_session_id VARCHAR(255) UNIQUE NOT NULL, -- Polar checkout session ID
    payment_status VARCHAR(20) DEFAULT 'pending', -- pending, completed, failed, refunded, disputed
    license_key TEXT, -- issued license key (references license.json locally)
    license_expires_at TIMESTAMPTZ,
    license_seats INTEGER DEFAULT 1,
    metadata JSONB DEFAULT '{}', -- Polar checkout metadata
    created_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    refunded_at TIMESTAMPTZ,
    refund_reason TEXT
);

CREATE INDEX idx_marketplace_purchases_product_id ON marketplace_purchases(product_id);
CREATE INDEX idx_marketplace_purchases_buyer_id ON marketplace_purchases(buyer_id);
CREATE INDEX idx_marketplace_purchases_checkout_session ON marketplace_purchases(checkout_session_id);
CREATE INDEX idx_marketplace_purchases_payment_status ON marketplace_purchases(payment_status);
CREATE INDEX idx_marketplace_purchases_created_at ON marketplace_purchases(created_at DESC);
```

### `marketplace_product_reviews`

```sql
CREATE TABLE marketplace_product_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES marketplace_products(id) ON DELETE CASCADE,
    purchase_id UUID NOT NULL REFERENCES marketplace_purchases(id) ON DELETE CASCADE,
    reviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
    title VARCHAR(200),
    body TEXT,
    is_verified_purchase BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_marketplace_product_reviews_purchase ON marketplace_product_reviews(purchase_id);
CREATE INDEX idx_marketplace_product_reviews_product ON marketplace_product_reviews(product_id);
CREATE INDEX idx_marketplace_product_reviews_rating ON marketplace_product_reviews(rating);
```

### `marketplace_installed_products`

```sql
CREATE TABLE marketplace_installed_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purchase_id UUID NOT NULL REFERENCES marketplace_purchases(id) ON DELETE CASCADE,
    workspace_id VARCHAR(100) NOT NULL, -- local workspace slug
    product_id UUID NOT NULL REFERENCES marketplace_products(id) ON DELETE RESTRICT,
    installed_at TIMESTAMPTZ DEFAULT NOW(),
    last_used_at TIMESTAMPTZ,
    config JSONB DEFAULT '{}', -- per-install configuration
    status VARCHAR(20) DEFAULT 'active', -- active, uninstalled, disabled
    uninstall_reason TEXT
);

CREATE INDEX idx_marketplace_installed_products_workspace ON marketplace_installed_products(workspace_id);
CREATE INDEX idx_marketplace_installed_products_product ON marketplace_installed_products(product_id);
CREATE INDEX idx_marketplace_installed_products_purchase ON marketplace_installed_products(purchase_id);
CREATE INDEX idx_marketplace_installed_products_status ON marketplace_installed_products(status);
```

### `marketplace_commissions`

```sql
CREATE TABLE marketplace_commissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purchase_id UUID NOT NULL REFERENCES marketplace_purchases(id) ON DELETE CASCADE,
    seller_id UUID NOT NULL REFERENCES seller_profiles(id) ON DELETE CASCADE,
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
    seller_id UUID NOT NULL REFERENCES seller_profiles(id) ON DELETE CASCADE,
    amount_cents BIGINT NOT NULL,
    currency CHAR(3) DEFAULT 'USD',
    status VARCHAR(20) DEFAULT 'pending', -- pending, approved, paid, failed
    payment_reference TEXT, -- Polar payout ID or bank reference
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

## Local Schema (SQLite)

The local SQLite database (`data/krl-bots.db`) adds these tables/collections to the existing `Database` type:

### `marketplace_products` (cache)

Stored in SQLite `items` table with collection `marketplace_products`:

| Column | Type | Description |
|---|---|---|
| id | TEXT | Product UUID |
| name | TEXT | Product name |
| category | TEXT | Product category |
| price_cents | INTEGER | Price in cents |
| currency | TEXT | Currency code |
| version | TEXT | Product version |
| compatibility | TEXT | JSON array |
| images | TEXT | JSON array of image URLs |
| status | TEXT | Product status (approved only) |
| download_url | TEXT | Signed download URL |
| package_checksum | TEXT | SHA-256 of package |
| updated_at | INTEGER | Last sync timestamp |

### `marketplace_purchases` (local copy)

| Column | Type | Description |
|---|---|---|
| id | TEXT | Purchase UUID |
| product_id | TEXT | Product UUID |
| price_cents | INTEGER | Price paid |
| currency | TEXT | Currency |
| commission_rate | REAL | Commission rate at purchase |
| checkout_session_id | TEXT | Polar checkout session ID |
| license_key | TEXT | Issued license key |
| license_expires_at | INTEGER | License expiration timestamp |
| status | TEXT | Purchase status |
| created_at | INTEGER | Purchase timestamp |

### `marketplace_installed_products` (local copy)

| Column | Type | Description |
|---|---|---|
| id | TEXT | Installation UUID |
| purchase_id | TEXT | Purchase UUID |
| workspace_id | TEXT | Local workspace slug |
| product_id | TEXT | Product UUID |
| installed_at | INTEGER | Installation timestamp |
| config | TEXT | JSON configuration |
| status | TEXT | Installation status |

---

## Entity Relationship Diagram

```
┌─────────────────┐      ┌──────────────────┐      ┌─────────────────────┐
│     users       │      │ seller_profiles  │      │ marketplace_products│
│                 │      │                  │      │                     │
│ id (PK) ────┐   │ id (PK) ─────┐   │ id (PK) ─────────┐              │
│ email       │   │ user_id (FK) ─┤   │ seller_id (FK) ─┤              │
│ role        │   │ status        │   │ category        │              │
│ created_at  │   │ commission_rate│   │ price_cents   │              │
└─────────────┘   │ gross_revenue_cents│   │ status        │              │
                  │ net_earnings_cents │   │ created_at    │              │
                  └──────────────────┘   └─────────────────┘              │
                                              │                           │
                                              │ 1:N                       │
                                              ▼                           │
┌─────────────────┐      ┌──────────────────┐      ┌─────────────────────┐
│marketplace_purchases│      │ marketplace_product_reviews │ marketplace_installed_products │
│                 │      │                      │      │                     │
│ id (PK) ──────┐   │ id (PK) ─────┐   │ id (PK) ─────────────┐         │
│ product_id (FK) ─┤   │ product_id (FK) ─┤   │ purchase_id (FK) ───┤         │
│ buyer_id (FK) ────┤   │ purchase_id (FK) ────┤   │ workspace_id    │         │
│ price_cents       │   │ rating           │   │ product_id (FK)   │         │
│ commission_cents    │   │ rating           │   │ installed_at      │         │
│ seller_net_cents      │   │ body             │   │ config (JSON)     │         │
│ checkout_session_id   │   │ reviewer_id (FK)   │   │ status            │         │
│ payment_status        │   │ created_at       │   │                     │         │
│ license_key           │   │                  │   │                     │         │
│ license_expires_at    │   │                  │   │                     │         │
│ created_at            │   │                  │   │                     │         │
└───────────────────────┘   └──────────────────┘   └─────────────────────┘
                                              │
                                              │ 1:N
                                              ▼
                                      ┌─────────────────┐
                                      │marketplace_commissions│
                                      │                     │
                                      │ id (PK)             │
                                      │ purchase_id (FK) ───┤
                                      │ seller_id (FK) ─────┤
                                      │ gross_cents         │
                                      │ commission_cents    │
                                      │ seller_net_cents    │
                                      │ status              │
                                      │ created_at          │
                                      └─────────────────────┘
                                              │
                                              │ 1:N
                                              ▼
                                      ┌─────────────────┐
                                      │marketplace_payouts│
                                      │                 │
                                      │ id (PK)         │
                                      │ seller_id (FK) ─┤
                                      │ amount_cents    │
                                      │ status          │
                                      │ payment_reference│
                                      │ created_at      │
                                      └─────────────────┘
```

---

## Indexing Strategy

### Cloud (PostgreSQL)

| Table | Index | Reason |
|---|---|---|
| `users` | `email` (unique) | Login lookup |
| `users` | `username` (unique) | Public profile lookup |
| `seller_profiles` | `user_id` (unique) | Seller profile lookup |
| `marketplace_products` | `seller_id` | Seller's products |
| `marketplace_products` | `category` | Category filtering |
| `marketplace_products` | `status` | Moderation queue |
| `marketplace_products` | `price_cents` | Price range filtering |
| `marketplace_products` | `created_at DESC` | New releases sorting |
| `marketplace_products` | `to_tsvector(...)` GIN | Full-text search |
| `marketplace_purchases` | `product_id` | Product's purchases |
| `marketplace_purchases` | `buyer_id` | Buyer's purchase history |
| `marketplace_purchases` | `checkout_session_id` (unique) | Webhook lookup |
| `marketplace_purchases` | `payment_status` | Pending payment queries |
| `marketplace_product_reviews` | `purchase_id` (unique) | One review per purchase |
| `marketplace_product_reviews` | `product_id` | Product's reviews |
| `marketplace_commissions` | `purchase_id` | Commission lookup |
| `marketplace_commissions` | `seller_id` | Seller's commission history |
| `marketplace_payouts` | `seller_id` | Seller's payout history |
| `marketplace_payouts` | `status` | Pending payouts queue |

### Local (SQLite)

| Table | Index | Reason |
|---|---|---|
| `marketplace_products` | `id` (primary key) | Product lookup |
| `marketplace_products` | `category` | Category filtering |
| `marketplace_products` | `status` | Filter approved only |
| `marketplace_products` | `updated_at` | Cache freshness check |
| `marketplace_purchases` | `id` (primary key) | Purchase lookup |
| `marketplace_purchases` | `product_id` | Product's purchases |
| `marketplace_purchases` | `checkout_session_id` | Webhook correlation |
| `marketplace_installed_products` | `workspace_id` | Workspace's installed products |
| `marketplace_installed_products` | `product_id` | Product's installations |
| `marketplace_installed_products` | `purchase_id` | Purchase's installations |
| `marketplace_installed_products` | `status` | Active installations |

---

## Migration Strategy

### Initial Migration (v1 → v2)

The existing `Database` type version is `2`. The marketplace migration will increment to version `3`.

```typescript
// In server/seed.ts or a migration script
if ((db.version ?? 1) < 3) {
  db.marketplaceProducts = [];
  db.marketplacePurchases = [];
  db.marketplaceSellers = [];
  db.marketplaceInstalled = [];
  db.version = 3;
}
```

### Migration Steps

1. **Backup** existing SQLite database
2. **Run migration script** that adds new tables to SQLite
3. **Deploy updated server** with new schema code
4. **Verify** existing data integrity with `validateBackup()` equivalent
5. **Monitor** for migration errors in logs

### Rollback Plan

If migration fails:
1. Restore SQLite from backup
2. Revert server code to previous version
3. Re-run migration after fixing issues

---

## Data Retention & Archival

| Data Type | Retention Policy | Archival |
|---|---|---|
| Users | Indefinite (unless deleted) | Anonymize on deletion |
| Seller profiles | Indefinite (unless deleted) | Anonymize on deletion |
| Marketplace products | Indefinite (unless suspended) | Archive suspended after 1 year |
| Marketplace purchases | 7 years (financial records) | Move to cold storage after 2 years |
| Product reviews | Indefinite (unless product removed) | Archive with product |
| Commissions | 7 years (tax records) | Move to cold storage after 2 years |
| Payouts | 7 years (tax records) | Move to cold storage after 2 years |
| Installed products | Indefinite (per workspace) | Archive on workspace deletion |
| Audit entries | Circular 300 entries (existing) | No change |

---

## Backward Compatibility

- Existing `Database` type remains unchanged; new fields are additive
- Existing API endpoints unchanged
- Existing SQLite schema unchanged (new tables added)
- License key format unchanged (`KRL1.<payload>.<signature>`)
- Existing `AuditEntry` shape unchanged; marketplace audit entries use same shape with `tool: "marketplace"` prefix

---

## Schema Version History

| Version | Date | Changes |
|---|---|---|
| 1 | Initial | Original database schema |
| 2 | Pre-existing | Added preset providers (9Router, OmniRouter) |
| 3 | Phase 2 | Added marketplace tables (products, purchases, sellers, installed) |

---

**End of Database Schema Document**