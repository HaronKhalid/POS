# ADR-007: Receipt numbering

**Date:** 2026-12-18 · **Status:** Accepted

## Context
Receipts are printed offline, so a central sequence cannot be used.

## Decision
Format `B{branchCode}-D{deviceCode}-{sequence}`, e.g. `B01-D02-000123`.
- `branchCode` assigned by the server per organization; `deviceCode` assigned at device registration per branch.
- `sequence` is a per-device counter in Room, incremented in the same local transaction as the sale.
- Server enforces `UNIQUE(organization_id, receipt_number)`. The device never reuses a code after reinstall: registration issues a new `deviceCode`.

## Consequences
No collisions offline. Numbers are not globally sequential per branch (acceptable; noted for future tax-invoice review).
