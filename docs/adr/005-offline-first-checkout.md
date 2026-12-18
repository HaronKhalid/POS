# ADR-005: Offline-first checkout

**Date:** 2026-12-18 · **Status:** Accepted

## Context
Internet is unreliable. Building online checkout first and retrofitting offline later causes a rewrite.

## Decision
- Checkout is **built offline-first from Milestone 3**: the sale is written to Room in one local transaction (sale + items + payments + outbox row) before the UI shows success.
- WorkManager pushes the outbox to `POST /api/v1/sync/push` with exponential backoff and jitter.
- Each sale carries a client-generated UUID (`client_transaction_id`); the server enforces `UNIQUE(organization_id, client_transaction_id)` and returns the existing sale on retry.
- **Completed offline sales are accepted, not rejected**, when price or stock differs from the server: the server records the device snapshot and raises a flagged discrepancy for the owner. Only structurally invalid data, wrong tenant, or a revoked device is rejected (status `NEEDS_REVIEW` on the device).
- Pilot policy: one primary checkout device per branch. Offline refunds/voids and price overrides are disabled in MVP.

## Consequences
Checkout never blocks on the network. Stock across several offline devices can drift; discrepancy reports make it visible.
