# KRL BOTS Marketplace Architecture

**Version:** 1.0  
**Status:** Phase 2 — Approved for Implementation Planning  
**Date:** Sat Dec 26 2026  
**Author:** Principal Software Architecture

---

## Table of Contents

1. [Executive Summary](#executive-summary)
2. [Business Model](#business-model)
3. [High-Level Architecture](#high-level-architecture)
4. [Architecture Comparison](#architecture-comparison)
5. [Recommended Architecture](#recommended-architecture)
6. [Component Diagram](#component-diagram)
7. [Data Flow Diagrams](#data-flow-diagrams)
8. [API Boundaries](#api-boundaries)
9. [Integration Points](#integration-points)
10. [Dependencies](#dependencies)
11. [Out of Scope](#out-of-scope)

---

## Executive Summary

KRL BOTS will evolve from a single-player, local-first AI workspace into a three-part product:

1. **AI Workspace** — Local desktop + PWA application where users run agents, rooms, and tools on their own machine.
2. **AI Marketplace** — Cloud-hosted catalog where users buy and sell AI agents, prompts, workflows, teams, and MCP integrations.
3. **Creator Economy** — Sellers earn income from listed products; KRL BOTS earns a 20% commission (15% for approved high-volume sellers).

**Key constraint:** The marketplace is a cloud-connected overlay. The core desktop application remains local-first, offline-capable, and fully functional without marketplace connectivity. Marketplace data lives in a managed cloud PostgreSQL database; local workspace data remains in SQLite on the user's machine.

---

## Business Model

| Element | Decision |
|---|---|
| Commission (standard) | 20% of gross transaction |
| Commission (approved seller) | 15% |
| Free products | 0% commission |
| Currency support | Multi-currency (USD, ZAR, etc.) at purchase time |
| Seller payout | Administrator-managed initially; automated later |
| Marketplace revenue recognition | Commission recognized at purchase completion |
| Free tier interaction | Free tier users can browse and buy paid products; license key unlocks entitlements |

---

## High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         KRL BOTS ECOSYSTEM                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────┐      HTTPS/WSS      ┌─────────────────────────────────┐  │
│  │  CLIENT LAYER│◄────────────────────►│   CLOUD PLATFORM (Render/AWS) │  │
│  │              │                      │                               │  │
│  │  Desktop App │                      │  ┌─────────────────────────┐   │  │
│  │  (Electron)  │                      │  │   Marketplace API       │   │  │  │
│  │              │                      │  │   (Node/Express)        │   │  │
│  │  PWA Browser │                      │  └───────────┬────────────┘   │  │
│  │              │                      │              │              │  │
│  └──────┬───────┘                      │  ┌───────────▼────────────┐   │  │
│         │                              │  │   PostgreSQL (Managed) │   │  │
│         │    HTTPS (token)             │  │   • Users              │   │  │
│         ▼                              │  │   • Sellers            │   │  │
│  ┌──────────────┐                      │  │   • Products           │   │  │
│  │   Local SQLite│                      │  │   • Purchases          │   │  │
│  │   Workspace   │◄────────────────────►│  • Transactions          │   │  │
│  │   (per user)  │    local-only        │  • Commissions           │   │  │
│  │              │    (no cloud sync)     │  • Seller payouts        │   │  │
│  │  bots, rooms, │                      │  • Reviews               │   │  │
│  │  messages,    │                      │  • Installed products    │   │  │
│  │  tools, audit │                      │  └─────────────────────────┘   │  │
│  └──────────────┘                      │             ▲                │  │
│                                        │             │                │  │
│                                        │  HTTPS (webhook)             │  │
│                                        └───────────────────────────────┘  │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Architecture Comparison

We evaluated two architectural approaches for the marketplace layer.

### Option A: Fully Cloud-Native Marketplace

**Description:** All marketplace functionality (catalog, search, purchases, reviews, seller dashboards) runs entirely in the cloud. The desktop app is a thin client that fetches product data over HTTP and downloads purchased packages.

| Aspect | Assessment |
|---|---|
| **Development speed** | Fast — standard web patterns |
| **Offline marketplace browsing** | Not possible |
| **Local-first integrity** | Preserved — marketplace is purely additive |
| **Scalability** | High — cloud scales independently |
| **Operational complexity** | Medium — requires cloud DB, auth, payment webhooks |
| **Cost** | Moderate — managed PostgreSQL + object storage |

### Option B: Hybrid Local-First Marketplace (RECOMMENDED)

**Description:** The desktop app maintains a local read-only cache of the marketplace catalog in SQLite. Product discovery and search work offline using cached data. Purchases require online verification via Polar/Stripe webhook. Installed products are written to the local workspace.

| Aspect | Assessment |
|---|---|
| **Development speed** | Moderate — requires sync/cache logic |
| **Offline marketplace browsing** | Yes — cached catalog |
| **Local-first integrity** | Strongly preserved — purchases are local file writes |
| **Scalability** | High — cloud API is stateless; reads can be cached |
| **Operational complexity** | Medium-High — cache invalidation logic |
| **Cost** | Moderate — managed PostgreSQL + object storage |

### Recommendation: Option B

**Justification:**
1. **Preserves the core product value proposition** — KRL BOTS is sold as a local-first, offline-capable workspace. Making the marketplace require constant connectivity would undermine that promise.
2. **Users can browse and evaluate products without connectivity** — important for users in regions with intermittent connectivity.
3. **Purchase/installation is inherently online** — payment verification and license issuance require network access anyway, so the cache is only for discovery.
4. **Lower long-term cloud costs** — read-heavy marketplace browsing can be served from local cache rather than repeated API calls.

---

## Recommended Architecture

### Logical Layers

| Layer | Technology | Responsibility |
|---|---|---|
| **Client Desktop** | Electron + React + SQLite | Local workspace, marketplace browsing (cached), product installation |
| **Client PWA** | React + Service Worker + IndexedDB | Same as desktop, browser-based |
| **Edge / CDN** | Static asset hosting | Landing page, product images, package downloads |
| **Cloud API** | Node.js + Express | Marketplace CRUD, auth, purchase verification, commission calculation |
| **Cloud Database** | Managed PostgreSQL | Users, sellers, products, purchases, commissions, payouts |
| **Object Storage** | S3-compatible | Product package files, seller avatars, product screenshots |
| **Payment Provider** | Polar.sh (merchant of record) | Checkout, tax, payouts, subscription management |
| **Auth Provider** | Custom (email/password) + OAuth optional | User registration, login, password reset, roles |

### Component Responsibilities

| Component | Owns | Does NOT |
|---|---|---|
| **Desktop App** | Local workspace, SQLite, tool execution, approval cards | Marketplace catalog authority, payment processing, seller verification |
| **Cloud API** | Marketplace business logic, auth sessions, purchase verification | Local file writes, tool execution, LLM tool routing |
| **Polar.sh** | Payment processing, tax calculation, seller payouts (future) | Product catalog curation, local installation |

---

## Component Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         CLIENT: KRL BOTS DESKTOP                            │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────┐  ┌───────────────┐  │
│  │   Chat UI   │  │  Sidebar    │  │   Inspector     │  │ Marketplace   │  │
│  │  (React)    │  │  (React)    │  │   (React)       │  │   (React)     │  │
│  └──────┬──────┘  └──────┬──────┘  └────────┬────────┘  └──────┬────────┘  │
│         │               │                   │                  │            │
│         └───────────────┴───────────────────┴──────────────────┘            │
│                             │                                               │
│                    ┌────────▼────────┐                                       │
│                    │   API Client    │  fetch + SSE + SSE reconnect         │
│  ┌─────────────────┴─────────────────┴─────────────────────────────────────┐│
│  │                    LOCAL STORAGE (SQLite + JSON)                         ││
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────────┐ ┌───────────────┐  ││
│  │  │   Bots      │ │   Rooms     │ │   Tools         │ │ Marketplace   │  ││
│  │  │   Messages  │ │   Audit     │ │   Purchases     │ │   Installed   │  ││
│  │  │   Providers │ │   Schedules │ │   Providers     │ │   Products*   │  ││
│  │  │   MCP       │ │   Connectors│ │   Schedules     │ │   Products*   │  ││
│  │  └─────────────┘ └─────────────┘ └─────────────────┘ └───────────────┘  ││
│  │                     * cached from cloud, read-only when offline          ││
│  └──────────────────────────────────────────────────────────────────────────┘│
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
                              │ HTTPS + JWT token
                              ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                         CLOUD: MARKETPLACE API                              │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────┐  ┌───────────────┐  │
│  │   Auth      │  │  Catalog    │  │   Commerce      │  │   Admin       │  │
│  │   (JWT)     │  │   (CRUD)    │  │   (Checkout)    │  │   (Moderation)│  │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────────┘  └──────┬────────┘  │
│         │               │                   │                  │            │
│         └───────────────┴───────────────────┴──────────────────┘            │
│                             │                                               │
│                    ┌────────▼────────┐                                       │
│                    │  PostgreSQL     │  Users, Sellers, Products,            │
│                    │  (Managed)      │  Purchases, Commissions, Payouts      │
│                    └────────┬────────┘                                       │
│                             │                                               │
│                    ┌────────▼────────┐                                       │
│                    │  Object Storage │  Product packages, images, docs       │
│                    │  (S3-compat)    │                                       │
│                    └────────┬────────┘                                       │
│                             │                                               │
│                    ┌────────▼────────┐                                       │
│                    │   Polar.sh      │  Checkout, tax, payouts, tax docs     │
│                    │   (Merchant)    │                                       │
│                    └─────────────────┘                                       │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Data Flow Diagrams

### Flow 1: Product Discovery (Offline-Capable)

```
User opens Marketplace tab
    │
    ▼
Desktop app reads marketplace_products from local SQLite
    │
    ├─► If online AND cache stale (>24h): 
    │       GET /api/marketplace/products → cloud API
    │       → Upsert into local SQLite
    │
    ▼
Render product cards from local cache
    │
    ▼
User searches/filters → filtered locally in SQLite
    │
    ▼
User clicks product → GET /api/marketplace/products/:id (online only)
    │
    ▼
Render product detail page with images, price, reviews
```

### Flow 2: Purchase and License Issuance

```
User clicks "Buy" on product page
    │
    ▼
Desktop app opens Polar Checkout Link (external browser)
    │
    ▼
Customer pays via Polar
    │
    ▼
Polar redirects to /checkout/success?checkout_id={id}
    │
    ▼
Desktop app calls GET /v1/checkouts/{id} via Polar API
    │
    ▼
If status == "succeeded":
    → signLicenseKey(tier, seats, days, email)
    → Store license key locally (license.json)
    → Record purchase in local marketplace_purchases
    → Broadcast SSE: license_updated
    │
    ▼
User sees license key → clicks "Activate" → POST /api/license
    │
    ▼
App unlocks entitlements (custom tools, more bots, etc.)
```

### Flow 3: Product Installation

```
User opens My Purchases
    │
    ▼
Selects purchased product → "Install"
    │
    ▼
Desktop app downloads package from Object Storage (signed URL)
    │
    ▼
Validate package signature + schema
    │
    ▼
Show installation confirmation dialog (permissions requested)
    │
    User confirms
    │
    ▼
Write to workspace:
  - Custom tools → db.tools (available in LLM toolset)
  - Bot files → data/bots/<slug>/
  - Memory → MEMORY.md
  - Room notes → data/rooms/<id>/NOTES.md
    │
    ▼
Record in marketplace_installed (workspace_id, product_id)
    │
    ▼
Broadcast SSE: tool_created / bot_created / room_created
    │
    ▼
Tool appears in LLM toolset; approval flow applies on first call
```

---

## API Boundaries

### Public Endpoints (no auth required)
| Endpoint | Method | Purpose |
|---|---|---|
| `GET /api/marketplace/products` | GET | List active products (with filters) |
| `GET /api/marketplace/products/:id` | GET | Product detail |
| `GET /api/marketplace/categories` | GET | Category list |
| `GET /checkout/success` | GET | Polar checkout success page |
| `GET /api/health` | GET | Service health |

### Authenticated Endpoints (JWT required)
| Endpoint | Method | Purpose |
|---|---|---|
| `POST /api/marketplace/sellers/register` | POST | Seller registration |
| `GET /api/marketplace/sellers/me` | GET | Seller profile + earnings |
| `POST /api/marketplace/products` | POST | Create product (seller only) |
| `PATCH /api/marketplace/products/:id` | PATCH | Edit product (owner only) |
| `DELETE /api/marketplace/products/:id` | DELETE | Unpublish (owner only) |
| `GET /api/marketplace/purchases` | GET | My purchases |
| `GET /api/marketplace/installed` | GET | Installed products (current workspace) |
| `POST /api/marketplace/installed/:id/install` | POST | Install purchased product |
| `DELETE /api/marketplace/installed/:id` | DELETE | Uninstall product |
| `POST /api/marketplace/products/:id/reviews` | POST | Add review (verified purchase only) |
| `POST /api/marketplace/payouts/request` | POST | Request payout (seller) |

### Admin Endpoints (admin role required)
| Endpoint | Method | Purpose |
|---|---|---|
| `GET /api/marketplace/admin/products` | GET | All products (moderation queue) |
| `PATCH /api/marketplace/admin/products/:id/approve` | PATCH | Approve product |
| `PATCH /api/marketplace/admin/products/:id/reject` | PATCH | Reject product |
| `GET /api/marketplace/admin/sellers` | GET | All sellers |
| `PATCH /api/marketplace/admin/sellers/:id/verify` | PATCH | Verify seller |
| `GET /api/marketplace/admin/transactions` | GET | All transactions |
| `PATCH /api/marketplace/admin/payouts/:id/approve` | PATCH | Approve payout |
| `GET /api/marketplace/admin/commission-config` | GET/POST | Commission rates |

---

## Integration Points

| Integration Point | Technology | Purpose |
|---|---|---|
| **License key verification** | `server/license.ts` (Ed25519 offline) | Marketplace purchases issue license keys that unlock entitlements |
| **Checkout success page** | `server/checkout.ts` | Polar/Stripe session verification → license issuance |
| **`buildToolset()`** | `server/tools.ts` | Purchased custom tools appear in LLM toolset after installation |
| **`/api/license`** | `server/index.ts` | License activation/removal |
| **SSE broadcast** | `server/events.ts` | Real-time UI updates when products are installed |
| **Audit trail** | `recordAudit()` in `server/store.ts` | Record purchases, installs, uninstalls |
| **Workspace switching** | `desktop/main.cjs` | Marketplace purchases are per-workspace; switching workspaces reloads service with new SQLite |

---

## Dependencies

### New Dependencies
| Package | Purpose | Why |
|---|---|---|
| `pg` or `@neondatabase/serverless` | PostgreSQL client | Cloud marketplace database |
| `@aws-sdk/client-s3` or `minio` | Object storage | Product packages, images |
| `zod` (already present) | Schema validation | Product/package validation |
| `bcryptjs` or `argon2` | Password hashing | User authentication |
| `jsonwebtoken` | JWT | Session management |
| `nodemailer` | Email | Verification, password reset |

### Existing Dependencies (reused)
| Package | Current Use | Marketplace Use |
|---|---|---|
| `zod` | Schema validation | Product/package validation |
| `express` | Web server | Marketplace API routes |
| `node:crypto` | License signing | Product package signing |
| `node:fs` | File system | Local cache, package extraction |
| `lucide-react` | UI icons | Marketplace UI components |
| `react-markdown` | Markdown rendering | Product descriptions |

---

## Out of Scope (Phase 2)

The following are explicitly NOT part of Phase 2 architecture:
- Actual payment provider account creation (Stripe/Polar production accounts)
- Cloud database provisioning (managed PostgreSQL)
- Object storage bucket creation
- Any code changes to existing application files
- Deployment or CI/CD pipeline setup
- Marketplace frontend implementation
- Seller/buyer authentication implementation

---

## Next Steps

Upon approval of this architecture:
1. Create `MARKETPLACE_DATABASE_SCHEMA.md` with detailed table definitions
2. Create `MARKETPLACE_AUTHENTICATION_ARCHITECTURE.md` with auth flows
3. Create `MARKETPLACE_PAYMENT_ARCHITECTURE.md` with provider comparison
4. Create `MARKETPLACE_FINANCIAL_LEDGER.md` with commission math
5. Create `MARKETPLACE_PACKAGE_SPECIFICATION.md` with package format
6. Create `MARKETPLACE_SECURITY_ARCHITECTURE.md` with threat model
7. Create `MARKETPLACE_DEPLOYMENT_PLAN.md` with infrastructure
8. Create `MARKETPLACE_PHASED_IMPLEMENTATION_PLAN.md` with sprint breakdown

---

**End of Architecture Document — Awaiting Phase 2 Approval**