# ADR-001: MVP scope and modular monolith

**Date:** 2026-12-18 · **Status:** Accepted

## Context
Solo developer, needs a sellable pilot quickly. The scratchpad lists four client apps.

## Decision
- MVP ships **two deployables only**: the Android POS app (`apps/android-pos`) and one NestJS API (`apps/api`).
- Owner reports live inside the Android app. Super-admin starts as protected API endpoints + DB tooling.
- `owner-web` and `super-admin-web` are deferred until there are paying shops.
- Backend is a modular monolith: one process, modules per domain under `src/modules/`, no microservices, no Redis/queues until measured need.
- Udhaar (customer credit ledger) is deferred pending shopkeeper interviews.

## Alternatives
Full four-app build (too slow for one person); Firebase-only backend (weak for relational financial data and tenant RBAC).

## Consequences
Faster pilot. Owners must use the phone for reports initially. Web dashboard can reuse the same API later.
