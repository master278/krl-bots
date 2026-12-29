# KRL BOTS Marketplace Phased Implementation Plan

**Version:** 1.0  
**Status:** Phase 2 — Architecture Finalization  
**Date:** Sat Dec 26 2026

---

## Table of Contents

1. [Overview](#overview)
2. [Implementation Principles](#implementation-principles)
3. [Phase Overview](#phase-overview)
4. [Phase 1: Database & API Foundation](#phase-1-database--api-foundation)
5. [Phase 2: Seller Centre](#phase-2-seller-centre)
6. [Phase 3: Buyer Experience](#phase-3-buyer-experience)
7. [Phase 4: Package Import](#phase-4-package-import)
8. [Phase 5: Payments & Commission](#phase-5-payments--commission)
9. [Phase 6: Reviews, Trust & Admin](#phase-6-reviews-trust--admin)
10. [Phase 7: Testing & Documentation](#phase-7-testing--documentation)
11. [Timeline Summary](#timeline-summary)
12. [Dependencies & Blockers](#dependencies--blockers)
13. [Exit Criteria Per Phase](#exit-criteria-per-phase)
14. [Rollback Plan](#rollback-plan)

---

## Overview

This document outlines the phased implementation of the KRL BOTS Marketplace. The plan is designed to deliver value incrementally while maintaining the stability of the existing desktop application.

**Total estimated effort:** 35–45 days (approximately 7–9 weeks for one developer)

**Guiding principle:** Each phase must be independently testable and deployable. No phase should break existing functionality.

---

## Implementation Principles

1. **No breaking changes** to existing API endpoints or data model
2. **Each phase is independently testable** with its own test suite
3. **Existing tests must continue to pass** at the end of every phase
4. **Production build must succeed** at the end of every phase
5. **Rollback is always possible** — no data-destructive changes without backup

---

## Phase Overview

| Phase | Focus | Duration | Deliverable |
|---|---|---|---|
| **Phase 1** | Database & API Foundation | 3–4 days | Marketplace DB schema, product CRUD API |
| **Phase 2** | Seller Centre | 4–5 days | Seller registration, product management, seller dashboard |
| **Phase 3** | Buyer Experience | 4–5 days | Marketplace storefront, product discovery, purchase flow |
| **Phase 4** | Package Import | 4–5 days | Package validation, installation, rollback |
| **Phase 5** | Payments & Commission | 4–5 days | Polar checkout integration, commission calculation, payouts |
| **Phase 6** | Reviews, Trust & Admin | 3–4 days | Review system, moderation, admin dashboard |
| **Phase 7** | Testing & Documentation | 3–4 days | Full test suite, documentation, launch prep |

**Total: 23–36 days** (buffer included for integration and bug fixing)

---

## Phase 1: Database & API Foundation

**Duration:** 3–4 days  
**Goal:** Establish the data model and core API endpoints for the marketplace.

### Tasks

| # | Task | Description | Estimate |
|---|---|---|---|
| 1.1 | Add marketplace types to `server/types.ts` | `MarketplaceProduct`, `MarketplacePurchase`, `SellerProfile`, `InstalledProduct` | 4 hours |
| 1.2 | Add marketplace collections to `server/store.ts` | CRUD helpers for new collections, snapshot/restore support | 6 hours |
| 1.3 | Add `/api/marketplace/products` CRUD endpoints | Create, read, update, delete products (seller only) | 6 hours |
| 1.4 | Add `/api/marketplace/products/:id` detail endpoint | Public product detail view | 2 hours |
| 1.5 | Add `/api/marketplace/categories` endpoint | Category list | 2 hours |
| 1.6 | Write marketplace unit tests | Product validation, CRUD, category listing | 4 hours |
| 1.7 | Update frontend `src/lib/api.ts` | Marketplace API client methods | 2 hours |
| 1.8 | Update `src/lib/types.ts` | Mirror new marketplace types | 2 hours |

### Exit Criteria

- [ ] All new API endpoints return correct status codes
- [ ] Product CRUD works end-to-end (create → read → update → delete)
- [ ] Product filtering by category works
- [ ] All 6 new tests pass
- [ ] Existing test suite still passes (no regressions)
- [ ] Typecheck clean, lint clean

---

## Phase 2: Seller Centre

**Duration:** 4–5 days  
**Goal:** Enable users to become sellers and manage their products.

### Tasks

| # | Task | Description | Estimate |
|---|---|---|---|
| 2.1 | Add `SellerProfile` type and DB table | Seller profile with status, commission rate, stats | 4 hours |
| 2.2 | Add seller registration API | `POST /api/marketplace/sellers/register` | 4 hours |
| 2.3 | Add seller dashboard API | `GET /api/marketplace/sellers/me` | 3 hours |
| 2.4 | Add product update/delete API | `PATCH`/`DELETE /api/marketplace/products/:id` (owner only) | 4 hours |
| 2.5 | Add seller approval workflow | Admin approve/reject products | 4 hours |
| 2.6 | Build SellerDashboardModal | React component for seller dashboard | 8 hours |
| 2.7 | Build ProductEditModal | Product creation/editing form | 6 hours |
| 2.8 | Wire Sidebar `onOpenSeller` handler | Add seller button to sidebar | 2 hours |

### Exit Criteria

- [ ] Seller can register and get `pending` status
- [ ] Seller can create, edit, and unpublish products
- [ ] Admin can approve/reject products
- [ ] Seller dashboard shows sales stats (mock data acceptable)
- [ ] All new tests pass
- [ ] Existing test suite passes

---

## Phase 3: Buyer Experience

**Duration:** 4–5 days  
**Goal:** Enable buyers to discover and purchase products.

### Tasks

| # | Task | Description | Estimate |
|---|---|---|---|
| 3.1 | Build marketplace storefront UI | Product grid, categories, search | 8 hours |
| 3.2 | Build product detail page | Full product page with images, description, buy button | 6 hours |
| 3.3 | Add search and filtering | Search by name, filter by category, sort by price/rating | 6 hours |
| 3.4 | Add purchase flow | Create purchase record, redirect to Polar checkout | 6 hours |
| 3.5 | Build My Purchases page | List purchased products, install status | 4 hours |
| 3.6 | Add Sidebar marketplace button | Navigate to marketplace from sidebar | 2 hours |
| 3.7 | Write marketplace UI tests | Product listing, search, purchase flow | 4 hours |

### Exit Criteria

- [ ] Users can browse products with search and filters
- [ ] Product detail page shows all information
- [ ] Purchase flow initiates Polar checkout
- [ ] My Purchases shows purchased products
- [] All UI tests pass
- [ ] Existing test suite passes

---

## Phase 4: Package Import

**Duration:** 4–5 days  
**Goal:** Enable purchased products to be installed into the workspace.

### Tasks

| # | Task | Description | Estimate |
|---|---|---|---|
| 4.1 | Define package format spec | `MARKETPLACE_PACKAGE_SPECIFICATION.md` (already written) | 0 hours (done) |
| 4.2 | Add package validation | ZIP integrity, manifest validation, checksum verification | 6 hours |
| 4.3 | Add package signing verification | Ed25519 signature verification | 4 hours |
| 4.4 | Add import endpoint | `POST /api/marketplace/installed/:id/install` | 6 hours |
| 4.5 | Add uninstall endpoint | `DELETE /api/marketplace/installed/:id` | 4 hours |
| 4.6 | Add rollback logic | Revert failed installations | 4 hours |
| 4.7 | Build InstallModal | Installation confirmation and permission review | 6 hours |
| 2.8 | Write import tests | Package validation, installation, rollback | 4 hours |

### Exit Criteria

- [ ] Invalid packages are rejected (bad checksum, bad signature, executable files)
- [ ] Valid packages install correctly (tools appear in toolset, bots appear in sidebar)
- [ ] Uninstall removes installed components
- [ ] Rollback works on failed installation
- [ ] All import tests pass
- [ ] Existing test suite passes

---

## Phase 5: Payments & Commission

**Duration:** 4–5 days  
**Goal:** Enable real purchases through Polar checkout with commission calculation.

### Tasks

| # | Task | Description | Estimate |
|---|---|---|---|
| 5.1 | Add Polar webhook endpoint | `POST /api/marketplace/webhooks/polar` | 6 hours |
| 2.2 | Add commission calculation | 20% / 15% / 0% based on seller tier | 4 hours |
| 2.3 | Add commission recording | `marketplace_commissions` table | 4 hours |
| 2.4 | Add payout request API | `POST /api/marketplace/payouts/request` | 4 hours |
| 2.5 | Add payout approval API | Admin approve/reject payouts | 4 hours |
| 2.6 | Add payout history API | `GET /api/marketplace/payouts` | 2 hours |
| 2.7 | Write payment tests | Commission calculation, idempotency, webhook handling | 6 hours |

### Exit Criteria

- [ ] Polar checkout success page issues license key
- [ ] Commission calculated correctly (20% / 15%)
- [ ] Purchase recorded in database
- [ ] Seller can request payout
- [ ] Admin can approve/reject payouts
- [ ] All payment tests pass
- [ ] Existing test suite passes

---

## Phase 6: Reviews, Trust & Admin

**Duration:** 3–4 days  
**Goal:** Add trust features and admin moderation.

### Tasks

| # | Task | Description | Estimate |
|---|---|---|---|
| 6.1 | Add review system | `POST /api/marketplace/products/:id/reviews` | 4 hours |
| 6.2 | Add product reporting | Report abusive products | 2 hours |
| 6.3 | Add admin dashboard | Approve/reject products, manage sellers | 6 hours |
| 6.4 | Add seller verification | Admin verify/unverify sellers | 4 hours |
| 6.5 | Add compatibility labels | Verified/Community/Unverified labels | 2 hours |
| 2.6 | Write review/admin tests | Review creation, moderation, admin actions | 4 hours |

### Exit Criteria

- [ ] Verified buyers can leave reviews
- [ ] Admins can approve/reject products
- [ ] Admins can verify/suspend sellers
- [ ] Compatibility labels displayed correctly
- [ ] All review/admin tests pass
- [ ] Existing test suite passes

---

## Phase 7: Testing & Documentation

**Duration:** 3–4 days  
**Goal:** Final testing, documentation, and launch prep.

### Tasks

| # | Task | Description | Estimate |
|---|---|---|---|
| 7.1 | Run full test suite | All marketplace + existing tests | 4 hours |
| 7.2 | Fix any regressions | Address test failures | 4 hours |
| 7.3 | Write MARKETPLACE_ARCHITECTURE.md | Already written | 0 hours |
| 7.4 | Write MARKETPLACE_DATABASE_SCHEMA.md | Already written | 0 hours |
| 7.5 | Write MARKETPLACE_API_DOCUMENTATION.md | API reference for marketplace endpoints | 4 hours |
| 7.6 | Write MARKETPLACE_SECURITY.md | Already written | 0 hours |
| 7.7 | Write MARKETPLACE_PAYMENT_INTEGRATION.md | Already written | 0 hours |
| 7.8 | Write MARKETPLACE_SELLER_GUIDE.md | Seller onboarding guide | 4 hours |
| 7.9 | Write MARKETPLACE_BUYER_GUIDE.md | Buyer purchasing guide | 4 hours |
| 7.10 | Write MARKETPLACE_DEPLOYMENT.md | Already written | 0 hours |
| 7.11 | Write MARKETPLACE_TEST_REPORT.md | Test results and coverage | 2 hours |
| 7.12 | Update README.md | Add marketplace section | 2 hours |

### Exit Criteria

- [ ] Full test suite passes (100% of tests)
- [ ] Typecheck clean
- [ ] Lint clean
- [ ] Production build succeeds
- [ ] All 9 documentation documents complete
- [ ] README updated with marketplace section

---

## Timeline Summary

| Phase | Duration | Cumulative |
|---|---|---|
| Phase 1: Database & API | 3–4 days | 3–4 days |
| Phase 2: Seller Centre | 4–5 days | 7–9 days |
| Phase 3: Buyer Experience | 4–5 days | 11–14 days |
| Phase 4: Package Import | 4–5 days | 15–19 days |
| Phase 5: Payments & Commission | 4–5 days | 19–24 days |
| Phase 6: Reviews, Trust & Admin | 3–4 days | 22–28 days |
| Phase 7: Testing & Documentation | 3–4 days | 25–32 days |
| **Buffer** | 3–5 days | **28–36 days** |

**Total: 28–36 days (approximately 5.5–7 weeks)**

---

## Dependencies & Blockers

### External Dependencies

| Dependency | Status | Impact if Delayed |
|---|---|---|
| Polar.sh sandbox account | Available | Cannot test payment flow |
| Polar.sh production account | Not yet created | Cannot launch to production |
| Render PostgreSQL | Available | Cannot deploy cloud database |
| Render Web Service | Available | Cannot deploy API |
| SMTP provider | Not configured | Cannot send verification emails |

### Internal Dependencies

| Dependency | Status | Impact if Delayed |
|---|---|---|
| License key system | Complete | Cannot issue license keys |
| Checkout success page | Complete | Cannot complete purchase flow |
| API client (`src/lib/api.ts`) | Complete | Cannot call marketplace endpoints |
| Frontend types (`src/lib/types.ts`) | Complete | Cannot type marketplace data |

### Blockers (Must Resolve Before Phase 1)

1. **Polar.sh production account** — Required for production launch, sandbox sufficient for development
2. **SMTP provider** — Required for email verification and password reset
3. **Admin user account** — Required for product approval and payout management

---

## Exit Criteria Per Phase

### Global Exit Criteria (Every Phase)

- [ ] Typecheck passes (`npm run typecheck`)
- [ ] Lint passes (`npm run lint`)
- [ ] All tests pass (`npm test`)
- [ ] Production build succeeds (`npm run build`)
- [ ] No existing functionality broken
- [ ] Documentation updated for new features

### Phase-Specific Exit Criteria

| Phase | Critical Exit Criteria |
|---|---|
| **Phase 1** | Product CRUD works, category listing works, all new tests pass |
| **Phase 2** | Seller can register, create products, admin can approve |
| **Phase 3** | Buyer can browse, search, and initiate purchase |
| **Phase 4** | Valid packages install, invalid packages rejected, uninstall works |
| **Phase 5** | Polar checkout creates license key, commission calculated correctly |
| **Phase 6** | Reviews work, admin can moderate, sellers can be verified |
| **Phase 7** | All tests pass, documentation complete, README updated |

---

## Rollback Plan

### Per-Phase Rollback

If a phase introduces critical issues:

1. **Revert code** to previous commit (`git revert`)
2. **Rollback database** if schema changed (restore from backup)
3. **Redeploy** from previous commit
4. **Verify** critical endpoints
5. **Document** lessons learned

### Full Rollback (Last Resort)

1. **Disable marketplace** via feature flag (if implemented) or API middleware
2. **Restore database** from pre-marketplace backup
3. **Redeploy** pre-marketplace code
4. **Notify** users of temporary marketplace unavailability

---

## Success Metrics

| Metric | Target | Measurement |
|---|---|---|
| **Test coverage** | >80% for new code | `npm test --coverage` |
| **Typecheck errors** | 0 | `npm run typecheck` |
| **Lint errors** | 0 | `npm run lint` |
| **Build time** | <2 minutes | `npm run build` |
| **API response time** | <500ms p95 | Render metrics |
| **Purchase success rate** | >95% | Analytics |
| **Install success rate** | >90% | Analytics |

---

## Assumptions

1. **Polar.sh sandbox** is available for testing
2. **Render PostgreSQL** is available for cloud database
3. **Developer has admin access** to Render and Polar.sh accounts
4. **SMTP provider** is available for email notifications
5. **Single developer** is implementing the marketplace (no team coordination needed)

---

## Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Polar.sh API changes | Medium | High | Abstract payment provider behind interface |
| SQLite performance with marketplace data | Low | Medium | Monitor query performance, add indexes |
| Seller fraud | Medium | High | Admin approval, audit trail, dispute resolution |
| Low marketplace adoption | Medium | Medium | Start with curated sellers, expand gradually |
| Payment provider outage | Low | High | Stripe as fallback provider |

---

## Approval

This implementation plan is ready for review. Upon approval, development can begin with Phase 1 (Database & API Foundation).

---

**End of Phased Implementation Plan — Awaiting Review**