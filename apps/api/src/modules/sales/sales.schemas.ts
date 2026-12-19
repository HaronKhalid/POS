import { z } from 'zod';
import { moneySchema, quantitySchema } from '../../common/decimal.js';

/** One completed sale as the device recorded it (offline-first, ADR-005). */
export const saleUploadSchema = z.strictObject({
  /** Generated on the device before the sale is saved locally; the idempotency key. */
  clientTransactionId: z.uuid(),
  /** B<branch code>-D<device code>-<sequence>, e.g. B01-D02-000123 (ADR-007). */
  receiptNumber: z
    .string()
    .regex(/^B\d{2}-D\d{2}-\d{6,9}$/, 'Expected e.g. B01-D02-000123'),
  cashierMembershipId: z.uuid(),
  soldAt: z.iso.datetime({ offset: true }),
  items: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        /** The barcode that was scanned, if any (kept on the receipt line). */
        barcode: z.string().trim().min(1).max(64).optional(),
        quantity: quantitySchema,
        unitPrice: moneySchema,
        amountEntered: moneySchema.optional(),
        discountAmount: moneySchema.default('0.00'),
      }),
    )
    .min(1)
    .max(200),
  payments: z
    .array(
      z.discriminatedUnion('method', [
        z.strictObject({
          method: z.literal('cash'),
          amount: moneySchema,
          tendered: moneySchema,
        }),
        /** Part or all of the bill on the customer's khata (M4 §3). `tendered` = `amount`. */
        z.strictObject({
          method: z.literal('udhaar'),
          amount: moneySchema,
          tendered: moneySchema.optional(),
          customerId: z.uuid(),
        }),
      ]),
    )
    .min(1)
    .max(5)
    .refine(
      (ps) => ps.filter((p) => p.method === 'udhaar').length <= 1,
      'At most one udhaar payment per sale',
    ),
  totals: z.strictObject({
    subtotal: moneySchema,
    discountTotal: moneySchema,
    taxTotal: moneySchema,
    grandTotal: moneySchema,
    paidTotal: moneySchema,
    changeDue: moneySchema,
  }),
});
export type SaleUpload = z.infer<typeof saleUploadSchema>;

/** Sales go up in batches; each one is accepted, recognised as a duplicate, or rejected on its own. */
export const saleBatchSchema = z.strictObject({
  sales: z.array(z.unknown()).min(1).max(50),
});

export const listSalesSchema = z.object({
  branchId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  flagged: z.stringbool().optional(),
  /** Receipt number (part), or the udhaar customer's name. */
  q: z.string().trim().min(1).max(60).optional(),
  cashierUserId: z.uuid().optional(),
  status: z
    .enum(['completed', 'partially_refunded', 'refunded', 'voided'])
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.uuid().optional(),
});
export type ListSalesQuery = z.infer<typeof listSalesSchema>;

export const summarySchema = z.object({
  branchId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
});

export const refundSchema = z.strictObject({
  clientOperationId: z.uuid(),
  reason: z.string().trim().min(3).max(300),
  kind: z.enum(['refund', 'void']),
  /** Partial refund: these quantities only. Omitted: everything not yet refunded. */
  items: z
    .array(z.strictObject({ lineNo: z.int().min(1), quantity: quantitySchema }))
    .min(1)
    .max(200)
    .optional(),
});
export type RefundInput = z.infer<typeof refundSchema>;
