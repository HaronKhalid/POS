# ADR-004: Authentication — email + password, cashier PIN switching

**Date:** 2026-12-18 · **Status:** Accepted

## Context
SMS OTP costs money per message in Pakistan. Most counters share one phone among 2–3 people, and full logins are too slow at the counter.

## Decision
- **Owner/manager accounts:** email + password (Argon2id hash). Phone number stored as an optional profile field. Email verification and password reset by email. SMS/WhatsApp OTP may be added later.
- **Sessions:** short-lived access token + rotating refresh token, stored server-side so it can be revoked; device registration.
- **Cashiers:** created/invited by the owner; each has an individual identity and a 4–6 digit PIN. On a registered device, cashiers switch user by PIN. The PIN hash is cached on the device so switching works offline; PIN attempts are rate-limited locally and the device can be revoked server-side.
- Every sale records the acting cashier.

## Alternatives
Phone + OTP (costs per SMS); a shared owner login (no accountability, forbidden by the scratchpad).

## Consequences
Free to operate. Cashiers without email are supported. Offline PIN means revocation only takes effect when the device next syncs (documented limitation).
