import { z } from 'zod';
import {
  dateSchema,
  moneySchema,
  signedMoneySchema,
} from '../../common/decimal.js';
import { e164PhoneSchema } from '../../common/phone.js';
import { PAYMENT_METHODS } from '../../db/schema.js';

const name = z.string().trim().min(1).max(100);
const address = z.string().trim().max(200);
const note = z.string().trim().max(300);

/** Offline-created customer, as the phone sends it (push op `customer.upsert`). */
export const deviceCustomerSchema = z.strictObject({
  id: z.uuid(),
  name,
  phone: e164PhoneSchema.nullable().optional(),
  address: address.nullable().optional(),
});
export type DeviceCustomerInput = z.infer<typeof deviceCustomerSchema>;

/** PUT /customers/:id (the id is in the path). Omitted fields stay as they are; null clears. */
export const putCustomerSchema = z.strictObject({
  name,
  phone: e164PhoneSchema.nullable().optional(),
  address: address.nullable().optional(),
  creditLimit: moneySchema.nullable().optional(),
  status: z.enum(['active', 'archived']).optional(),
});
export type PutCustomerInput = z.infer<typeof putCustomerSchema>;

export interface CustomerUpsert {
  id: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  creditLimit?: string | null;
  status?: 'active' | 'archived';
}

export const listCustomersSchema = z.object({
  q: z.string().trim().max(100).optional(),
  sort: z.enum(['balance_desc', 'recent', 'name']).default('balance_desc'),
  owing: z.stringbool().optional(),
  status: z.enum(['active', 'archived', 'all']).default('active'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(300).optional(),
});
export type ListCustomersQuery = z.infer<typeof listCustomersSchema>;

export const customerDetailSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(100),
  before: z.string().max(300).optional(),
});

export const statementSchema = z
  .object({ from: dateSchema.optional(), to: dateSchema.optional() })
  .refine((v) => !v.from || !v.to || v.from <= v.to, 'from must be ≤ to');

/** POST /customers/:id/ledger (web or phone, online). */
export const ledgerEntrySchema = z
  .strictObject({
    id: z.uuid(),
    type: z.enum(['manual_credit', 'payment', 'adjustment']),
    /** Positive; for an adjustment, signed and non-zero ("-500" lowers the balance). */
    amount: signedMoneySchema,
    method: z.enum(PAYMENT_METHODS).optional(),
    note: note.optional(),
    occurredAt: z.iso.datetime({ offset: true }),
    /** Which drawer/branch. Optional when the caller can access exactly one branch. */
    branchId: z.uuid().optional(),
  })
  .superRefine(ledgerRules);
export type LedgerEntryInput = z.infer<typeof ledgerEntrySchema>;

/** Push op `ledger.entry` (branch = the device's branch). */
export const deviceLedgerEntrySchema = z
  .strictObject({
    id: z.uuid(),
    customerId: z.uuid(),
    type: z.enum(['manual_credit', 'payment']),
    amount: signedMoneySchema,
    method: z.enum(PAYMENT_METHODS).optional(),
    note: note.optional(),
    occurredAt: z.iso.datetime({ offset: true }),
  })
  .superRefine(ledgerRules);
export type DeviceLedgerEntryInput = z.infer<typeof deviceLedgerEntrySchema>;

function ledgerRules(
  v: { type: string; amount: string; method?: string },
  ctx: z.RefinementCtx,
) {
  if (v.type === 'adjustment') {
    if (v.amount === '0.00')
      ctx.addIssue({
        code: 'custom',
        path: ['amount'],
        message: 'An adjustment cannot be zero',
      });
  } else if (v.amount.startsWith('-') || v.amount === '0.00') {
    ctx.addIssue({
      code: 'custom',
      path: ['amount'],
      message: 'Amount must be greater than zero',
    });
  }
  if (v.type === 'payment' && !v.method)
    ctx.addIssue({
      code: 'custom',
      path: ['method'],
      message: 'A payment needs a method: cash, bank or wallet',
    });
}
