# KRL BOTS Marketplace Deployment Plan

**Version:** 1.0  
**Status:** Phase 2 — Architecture Finalization  
**Date:** Sat Dec 26 2026

---

## Table of Contents

1. [Overview](#overview)
2. [Deployment Architecture](#deployment-architecture)
3. [Infrastructure Requirements](#infrastructure-requirements)
4. [Environment Strategy](#environment-strategy)
5. [Deployment Pipeline](#deployment-pipeline)
6. [Configuration Management](#configuration-management)
7. [Database Deployment](#database-deployment)
8. [Rollback Plan](#rollback-plan)
9. [Monitoring & Alerting](#monitoring--alerting)
10. [Backup & Disaster Recovery](#backup--disaster-recovery)
11. [Security Checklist](#security-checklist)
12. [Launch Checklist](#launch-checklist)

---

## Overview

KRL BOTS Marketplace is deployed as a **cloud-hosted API service** that complements the existing desktop application. The desktop application continues to run locally on user machines, while the marketplace API handles authentication, product catalog, purchases, and license issuance in the cloud.

**Deployment Target:** Render.com (existing deployment platform) or equivalent cloud platform.

---

## Deployment Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         CLOUD DEPLOYMENT                                    │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────────┐      HTTPS      ┌─────────────────────────────────┐  │
│  │   Clients       │◄────────────────►│   Render Web Service          │  │
│  │  (Desktop/PWA)  │                  │   (Node.js + Express)         │  │
│  └─────────────────┘                  │                               │  │
│                                       │  ┌─────────────────────────┐   │  │
│                                       │  │   Marketplace API         │   │  │
│                                       │  │   (Express routes)        │   │  │
│                                       │  └─────────────────────────┘   │  │
│                                       │                                │  │
│                                       │  ┌─────────────────────────┐   │  │
│                                       │  │   PostgreSQL (Managed)    │   │  │
│                                       │  │   • Users                 │   │  │
│                                       │  │   • Sellers               │   │  │
│                                       │  │   • Products              │   │  │
│                                       │  │   • Purchases             │   │  │
│                                       │  │   • Commissions           │   │  │
│                                       │  │   • Payouts               │   │  │
│                                       │  └─────────────────────────┘   │  │
│                                       │                                │  │
│                                       │  ┌─────────────────────────┐   │  │
│                                       │  │   Object Storage          │   │  │
│                                       │  │   (S3-compatible)         │   │  │
│                                       │  │   • Product packages      │   │  │
│                                       │  │   • Product images        │   │  │
│                                       │  └─────────────────────────┘   │  │
│                                       │                                │  │
│                                       │  ┌─────────────────────────┐   │  │
│                                       │  │   Email Service           │   │  │
│                                       │  │   (SMTP/Transactional)    │   │  │
│                                       │  └─────────────────────────┘   │  │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Infrastructure Requirements

### Cloud Infrastructure (Render/AWS Equivalent)

| Component | Specification | Purpose |
|---|---|---|
| **Web Service** | Render Web Service (Node.js) | Marketplace API |
| **Runtime** | Node.js 20+ | Application runtime |
| **Database** | Managed PostgreSQL 15+ | Users, products, purchases, commissions |
| **Object Storage** | S3-compatible bucket | Product packages, images |
| **Email Service** | SMTP/Transactional email | Verification, password reset, notifications |
| **DNS** | Custom domain DNS | `krl-bots.com` or subdomain |
| **SSL/TLS** | Let's Encrypt / Cloudflare | HTTPS termination |

### Resource Requirements (Initial)

| Resource | Minimum | Recommended |
|---|---|---|
| **Web Service RAM** | 512 MB | 1 GB |
| **Web Service CPU** | 0.25 vCPU | 0.5 vCPU |
| **Database Storage** | 5 GB | 20 GB |
| **Object Storage** | 10 GB | 100 GB |
| **Monthly Bandwidth** | 50 GB | 500 GB |

---

## Environment Strategy

| Environment | Purpose | URL | Database | Object Storage |
|---|---|---|---|---|
| **Development** | Local development | `localhost:3000` | Local SQLite | Local filesystem |
| **Staging** | Pre-production testing | `staging.krl-bots.com` | Render Postgres (staging) | S3-compatible (staging) |
| **Production** | Live production | `krl-bots.onrender.com` | Render Postgres (prod) | S3-compatible (prod) |

### Environment Variables

| Variable | Development | Staging | Production | Description |
|---|---|---|---|---|
| `NODE_ENV` | `development` | `staging` | `production` | Runtime environment |
| `PORT` | `3000` | `3000` | `3000` | Server port |
| `HOST` | `127.0.0.1` | `0.0.0.0` | `0.0.0.0` | Bind address |
| `KRL_BOTS_TOKEN` | `dev-token` | `staging-token` | `prod-token` | Desktop access token |
| `POLAR_ACCESS_TOKEN` | `polar_oat_sandbox` | `polar_oat_sandbox` | `polar_oat_prod` | Polar API token |
| `POLAR_API_BASE` | `https://sandbox-api.polar.sh` | `https://sandbox-api.polar.sh` | `https://api.polar.sh` | Polar API base |
| `POLAR_CHECKOUT_LINK` | `sandbox-link` | `sandbox-link` | `prod-link` | Checkout link URL |
| `KRL_LICENSE_PRIVATE_KEY` | `dev-private-key` | `staging-private-key` | `prod-private-key` | Ed25519 private key (PEM) |
| `STRIPE_SECRET_KEY` | `sk_test_...` | `sk_test_...` | `sk_live_...` | Stripe secret key (fallback) |
| `STRIPE_PAYMENT_LINK` | `test-link` | `test-link` | `prod-link` | Stripe checkout link |
| `SMTP_HOST` | `smtp.test` | `smtp.staging` | `smtp.prod` | SMTP host |
| `SMTP_PORT` | `587` | `587` | `587` | SMTP port |
| `SMTP_USER` | `dev@test` | `noreply@staging` | `noreply@prod` | SMTP user |
| `SMTP_PASS` | `dev-pass` | `staging-pass` | `prod-pass` | SMTP password |
| `JWT_SECRET` | `dev-secret` | `staging-secret` | `prod-secret` | JWT signing secret |
| `ADMIN_EMAIL` | `admin@dev` | `admin@staging` | `admin@prod` | Admin email |

---

## Deployment Pipeline

### CI/CD Pipeline (GitHub Actions)

```yaml
# .github/workflows/deploy.yml
name: Deploy Marketplace

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
        with:
          node-version: '20'
      - run: npm ci
      - run: npm run typecheck
      - run: npm run lint
      - run: npm test

  deploy:
    needs: test
    runs-on: ubuntu-latest
    if: github.ref == 'refs/heads/main'
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
        with:
          node-version: '20'
      - run: npm ci
      - run: npm run build
      - run: npm run build:server
      - uses: render/deploy@v1
        with:
          service: krl-bots
          api-key: ${{ secrets.RENDER_API_KEY }}
```

### Deployment Steps

1. **Code push** to `main` branch
2. **GitHub Actions** runs typecheck, lint, and tests
3. **Build** client (Vite) and server (esbuild)
4. **Render** automatically deploys from connected GitHub repo
5. **Health check** verifies `/api/health` endpoint
6. **Rollback** if health check fails

---

## Configuration Management

### Environment Variables

All configuration is via environment variables. No secrets in code.

| Variable | Required | Default | Description |
|---|---|---|---|
| `NODE_ENV` | Yes | `development` | Runtime environment |
| `PORT` | No | `3000` | Server port |
| `HOST` | No | `127.0.0.1` | Bind address |
| `KRL_BOTS_TOKEN` | Yes | - | Desktop access token |
| `POLAR_ACCESS_TOKEN` | Yes | - | Polar API token |
| `POLAR_API_BASE` | No | `https://api.polar.sh` | Polar API base URL |
| `POLAR_CHECKOUT_LINK` | Yes | - | Checkout link URL |
| `KRL_LICENSE_PRIVATE_KEY` | Yes | - | Ed25519 private key (PEM with `\n`) |
| `STRIPE_SECRET_KEY` | No | - | Stripe secret key (fallback) |
| `STRIPE_PAYMENT_LINK` | No | - | Stripe checkout link |
| `JWT_SECRET` | Yes | - | JWT signing secret |
| `SMTP_HOST` | No | - | SMTP host |
| `SMTP_PORT` | No | `587` | SMTP port |
| `SMTP_USER` | No | - | SMTP user |
| `SMTP_PASS` | No | - | SMTP password |
| `ADMIN_EMAIL` | No | - | Admin email address |

### Secret Management

- **Development**: `.env` file (git-ignored)
- **Staging/Production**: Render environment variables dashboard
- **Rotation**: Rotate `JWT_SECRET`, `POLAR_ACCESS_TOKEN`, `KRL_LICENSE_PRIVATE_KEY` annually

---

## Database Deployment

### Provisioning

1. Create Render PostgreSQL database
2. Run initial migration:
   ```sql
   CREATE TABLE users (...);
   CREATE TABLE seller_profiles (...);
   CREATE TABLE marketplace_products (...);
   CREATE TABLE marketplace_purchases (...);
   CREATE TABLE marketplace_commissions (...);
   CREATE TABLE marketplace_payouts (...);
   CREATE TABLE marketplace_product_reviews (...);
   CREATE TABLE marketplace_installed_products (...);
   ```

### Migration Strategy

- All migrations are additive (no breaking changes)
- Migration scripts stored in `server/migrations/`
- Migration runner executed on deploy
- Rollback scripts for each migration

### Backup Strategy

- **Automated daily backups** (Render managed Postgres)
- **Point-in-time recovery** (7-day retention)
- **Manual backup before major changes**
- **Backup verification** (monthly restore test)

---

## Rollback Plan

### Application Rollback

1. **Identify bad deploy** (health check failure, error rate spike)
2. **Rollback Render deployment** to previous commit
3. **Verify** `/api/health` returns 200
4. **Verify** critical endpoints respond correctly
5. **Communicate** to users if necessary

### Database Rollback

1. **Stop** write traffic (maintenance mode)
2. **Restore** from backup if data corruption
3. **Run rollback migration** if schema change caused issue
4. **Verify** data integrity
5. **Resume** write traffic

### Emergency Rollback Checklist

- [ ] Identify issue scope (all users or subset)
- [ ] Rollback Render deployment
- [ ] Verify health endpoint
- [ ] Verify critical API endpoints
- [ ] Check error logs for new errors
- [ ] Communicate status to users

---

## Monitoring & Alerting

### Health Checks

| Endpoint | Method | Expected Response | Frequency |
|---|---|---|---|
| `/api/health` | GET | `{"ok":true}` | Every 30 seconds |
| `GET /` | GET | `200 OK` (landing page) | Every 60 seconds |

### Key Metrics

| Metric | Threshold | Action |
|---|---|---|
| API error rate | >5% for 5 min | Alert |
| API latency (p95) | >2 seconds for 5 min | Alert |
| Database connections | >80% of max | Alert |
| Disk usage | >80% | Alert |
| Memory usage | >85% | Alert |
| CPU usage | >85% | Alert |

### Alert Channels

- **Critical**: Email + SMS to on-call engineer
- **High**: Email to dev team
- **Medium**: Slack channel
- **Low**: Log only

---

## Backup & Disaster Recovery

### Backup Strategy

| Component | Frequency | Retention | Method |
|---|---|---|---|
| **PostgreSQL** | Daily | 30 days | Render managed backup |
| **Object Storage** | Daily | 30 days | S3 versioning |
| **Configuration** | On change | 90 days | Git (environment variables in Render) |

### Disaster Recovery Scenarios

| Scenario | RTO | RPO | Procedure |
|---|---|---|---|
| **Database corruption** | 4 hours | 24 hours | Restore from backup |
| **Service outage** | 1 hour | 0 seconds | Redeploy from last good commit |
| **Region failure** | 24 hours | 24 hours | Deploy to alternate region |
| **Data corruption** | 4 hours | 24 hours | Restore from backup |

### Disaster Recovery Steps

1. **Assess** impact and scope
2. **Declare** incident if >1 hour downtime
3. **Restore** database from backup
4. **Redeploy** application from last good commit
5. **Verify** health and critical endpoints
6. **Communicate** to users
7. **Document** incident and lessons learned

---

## Security Checklist

- [ ] Environment variables set (not in code)
- **JWT_SECRET** is strong and unique
- **POLAR_ACCESS_TOKEN** is restricted (checkout:read scope)
- **KRL_LICENSE_PRIVATE_KEY** is stored securely
- **HTTPS** enforced (Render automatic)
- **CSP headers** configured
- **Rate limiting** enabled
- **Database** not publicly accessible
- **Object storage** buckets private (signed URLs only)
- **Backup** tested and verified
- **Admin accounts** have MFA enabled

---

## Launch Checklist

### Pre-Launch

- [ ] Polar.sh production account configured
- **Polar Checkout Link** created and tested
- **POLAR_ACCESS_TOKEN** configured in Render
- **KRL_LICENSE_PRIVATE_KEY** configured in Render
- **SMTP** configured for email notifications
- **Custom domain** configured (if applicable)
- **SSL certificate** installed (Render automatic)
- **Database** migrated and tested
- **Backup** tested and verified
- **Rate limiting** configured
- **Admin account** created
- **Test purchase** completed in sandbox
- **License key activation** tested end-to-end

### Launch Day

- [ ] Deploy to production
- [ ] Verify `/api/health` returns 200
- [ ] Verify `/api/license` endpoint works
- [ ] Verify `/checkout/success` endpoint works
- [ ] Test end-to-end purchase flow in sandbox
- [ ] Monitor error rate for 1 hour
- [ ] Announce launch to users

### Post-Launch (First Week)

- [ ] Daily error rate review
- [ ] Monitor purchase conversion
- [ ] Monitor support tickets
- [ ] Review audit logs
- **Plan** first commission payout

---

## Next Steps

Upon approval of this deployment plan:

1. Set up Render PostgreSQL database
2. Configure environment variables in Render dashboard
3. Configure Polar.sh production account
4. Deploy marketplace API to Render
5. Test end-to-end purchase flow in sandbox
6. Launch to production

---

**End of Deployment Plan Document — Awaiting Review**