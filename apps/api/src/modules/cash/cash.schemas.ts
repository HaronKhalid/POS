import { z } from 'zod';
import { dateSchema, moneySchema } from '../../common/decimal.js';
import {
  CASH_ENTRY_TYPES,
  CASH_IN_TYPES,
  EXPENSE_CATEGORIES,
} from '../../db/schema.js';

const IN = new Set<string>(CASH_IN_TYPES);

const cashEntryFields = {
  id: z.uuid(),
  direction: z.enum(['in', 'out']),
  type: z.enum(CASH_ENTRY_TYPES),
  category: z.enum(EXPENSE_CATEGORIES).optional(),
  supplierName: z.string().trim().min(1).max(100).optional(),
  amount: moneySchema.refine((v) => v !== '0.00', 'Amount must be > 0'),
  source: z.enum(['drawer', 'bank']),
  note: z.string().trim().max(300).optional(),
  occurredAt: z.iso.datetime({ offset: true }),
};

function cashEntryRules(
  v: {
    direction: string;
    type: string;
    category?: string;
    supplierName?: string;
  },
  ctx: z.RefinementCtx,
) {
  if ((v.direction === 'in') !== IN.has(v.type))
    ctx.addIssue({
      code: 'custom',
      path: ['type'],
      message: `type ${v.type} does not match direction ${v.direction}`,
    });
  if (v.category && v.type !== 'expense')
    ctx.addIssue({
      code: 'custom',
      path: ['category'],
      message: 'Only expenses have a category',
    });
  if (v.supplierName && v.type !== 'supplier_payment')
    ctx.addIssue({
      code: 'custom',
      path: ['supplierName'],
      message: 'Only supplier payments have a supplier name',
    });
}

/** POST /cash-entries */
export const cashEntrySchema = z
  .strictObject({ ...cashEntryFields, branchId: z.uuid() })
  .superRefine(cashEntryRules);
export type CashEntryInput = z.infer<typeof cashEntrySchema>;

/** Push op `cash.entry` (branch = the device's branch). */
export const deviceCashEntrySchema = z
  .strictObject(cashEntryFields)
  .superRefine(cashEntryRules);
export type DeviceCashEntryInput = z.infer<typeof deviceCashEntrySchema>;

/** Pakistani notes counted at close; coins as one amount. */
export const NOTE_VALUES = [
  '5000',
  '1000',
  '500',
  '100',
  '75',
  '50',
  '20',
  '10',
] as const;

const noteCount = z.int().min(0).max(1_000_000).optional();
export const denominationsSchema = z
  .strictObject({
    '5000': noteCount,
    '1000': noteCount,
    '500': noteCount,
    '100': noteCount,
    '75': noteCount,
    '50': noteCount,
    '20': noteCount,
    '10': noteCount,
    coins: moneySchema.optional(),
  })
  .default({});

const dayCloseFields = {
  id: z.uuid(),
  businessDate: dateSchema,
  counted: moneySchema,
  denominations: denominationsSchema,
  leftInDrawer: moneySchema,
  reason: z.string().trim().min(3).max(300).optional(),
};

/** POST /day-closes */
export const dayCloseSchema = z.strictObject({
  ...dayCloseFields,
  branchId: z.uuid(),
});
export type DayCloseInput = z.infer<typeof dayCloseSchema>;

/** Push op `day.close` (branch = the device's branch). */
export const deviceDayCloseSchema = z.strictObject(dayCloseFields);
export type DeviceDayCloseInput = z.infer<typeof deviceDayCloseSchema>;

export const cashBookQuerySchema = z.object({
  branchId: z.uuid(),
  date: dateSchema,
});

export const listClosesSchema = z
  .object({
    branchId: z.uuid().optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, 'from must be ≤ to');
