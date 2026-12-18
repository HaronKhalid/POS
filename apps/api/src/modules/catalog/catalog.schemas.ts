import { z } from 'zod';
import { moneySchema, quantitySchema } from '../../common/decimal.js';
import { UNITS } from '../../db/schema.js';

const productName = z.string().trim().min(1).max(120);
const sku = z.string().trim().min(1).max(40);
const barcodes = z.array(z.string().max(64)).max(10);

export const createProductSchema = z.strictObject({
  name: productName,
  sku: sku.optional(),
  categoryId: z.uuid().optional(),
  unit: z.enum(UNITS),
  sellingPrice: moneySchema,
  purchaseCost: moneySchema.optional(),
  wholesalePrice: moneySchema.optional(),
  minStock: quantitySchema.optional(),
  barcodes: barcodes.optional(),
});
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z
  .strictObject({
    /** The version the client edited. When sent and stale, the update is refused with 409. */
    version: z.number().int().positive(),
    name: productName,
    sku: sku.nullable(),
    categoryId: z.uuid().nullable(),
    unit: z.enum(UNITS),
    sellingPrice: moneySchema,
    purchaseCost: moneySchema.nullable(),
    wholesalePrice: moneySchema.nullable(),
    minStock: quantitySchema.nullable(),
    status: z.enum(['active', 'archived']),
    /** Replaces the product's barcodes. */
    barcodes,
  })
  .partial()
  .refine(
    (v) => Object.keys(v).some((k) => k !== 'version'),
    'Nothing to update',
  );
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const listProductsSchema = z.object({
  q: z.string().trim().max(100).optional(),
  categoryId: z.uuid().optional(),
  status: z.enum(['active', 'archived', 'all']).default('active'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(400).optional(),
});
export type ListProductsQuery = z.infer<typeof listProductsSchema>;

export const lookupSchema = z.object({ barcode: z.string().min(1).max(64) });

export const categorySchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
});
export const updateCategorySchema = z
  .strictObject({
    name: z.string().trim().min(1).max(60),
    status: z.enum(['active', 'archived']),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const syncSchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});
