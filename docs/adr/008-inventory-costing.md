# ADR-008: Inventory costing — weighted average

**Date:** 2026-12-18 · **Status:** Accepted

## Decision
- Cost of goods sold uses **weighted-average cost** per shop product per branch.
- On stock-in with a cost: `new_avg = (old_qty × old_avg + in_qty × in_cost) ÷ (old_qty + in_qty)` (if old_qty ≤ 0, `new_avg = in_cost`).
- Each sale item stores `unit_cost_snapshot` = current average at time of sale.
- Reports label `sales − COGS` as **gross profit**, never net profit.
- Stock is changed only by appending `stock_movements`; `inventory_balances` is derived and reconcilable.

## Alternatives
FIFO (more accurate with price swings, much more complex, rarely needed by kiryana shops).

## Consequences
Simple and explainable. Gross profit is approximate when costs swing sharply.
