# ADR-003: PostgreSQL with shared-database tenancy

**Date:** 2026-12-18 · **Status:** Accepted

## Context
Many small shops, low data volume each, strict isolation required.

## Decision
- One PostgreSQL database; every tenant-owned table has `organization_id` (and `branch_id` where branch-specific).
- Tenant scope is **always derived from the authenticated membership**, never from client-supplied IDs.
- All tenant data access goes through a repository/service layer that requires a tenant context; cross-tenant e2e tests exist for every resource.
- PostgreSQL Row-Level Security added as defence in depth before the pilot (Milestone 6).
- ORM/data-access library chosen and recorded in Milestone 1 after checking current NestJS first-party options.

## Alternatives
Database-per-tenant or schema-per-tenant (stronger isolation, much higher ops cost for one developer).

## Consequences
Cheap to run. A missing tenant filter is the main risk, mitigated by the tenant-context layer, tests, and RLS.
