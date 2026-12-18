# ADR-006: Money and quantity precision

**Date:** 2026-12-18 · **Status:** Accepted

## Decision
- **Server (PostgreSQL):** money `NUMERIC(14,2)`, quantity `NUMERIC(12,3)`, currency code stored (`PKR`).
- **API JSON:** money and quantity sent as **strings** (`"250.00"`, `"1.250"`), never JSON numbers.
- **Android:** money as `Long` paisa (1 PKR = 100 paisa); quantity as `Long` thousandths (1.250 kg = 1250); calculations with integer maths or `BigDecimal` — never `Double`/`Float`.
- **Server maths:** decimal library, never JS `number`, for money.
- **Rounding:** line totals rounded half-up to 2 decimals (paisa) after `quantity × unit_price`; sale total = sum of rounded line totals. Cash change shown to the paisa; cash rounding to whole rupees is a branch setting added later.
- **Sell-by-amount** (e.g. "Rs 200 of sugar"): quantity = amount ÷ unit price, rounded to 3 decimals; the line total is fixed to the entered amount.

## Consequences
No floating-point drift. Every rule above needs unit tests (Milestone 3).
