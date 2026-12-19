import { z } from 'zod';
import { e164PhoneSchema } from '../../common/phone.js';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email())
  .pipe(z.string().max(254));
/** Rules apply at sign-up only, so passwords set under older rules still sign in. */
export const newPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128);
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 -]{6,19}$/, 'Invalid phone number');
/** A person's phone (owner, staff, customer): validated and stored as E.164. */
export const personPhoneSchema = e164PhoneSchema;
export const pinSchema = z
  .string()
  .regex(/^\d{4,6}$/, 'PIN must be 4 to 6 digits');
export const nameSchema = z.string().trim().min(1).max(100);

export const registerSchema = z.strictObject({
  fullName: nameSchema,
  email: emailSchema,
  password: newPasswordSchema,
  phone: personPhoneSchema.optional(),
  shopName: nameSchema,
  branchName: nameSchema.optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(4096),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.strictObject({
  refreshToken: z.string().min(1).max(512),
});

/** Tap a name (`membershipId`) or type a phone number (M4 contract §2). Both take the PIN. */
export const pinLoginSchema = z.union([
  z.strictObject({
    membershipId: z.uuid(),
    pin: z.string().min(1).max(12),
  }),
  z.strictObject({
    // Not normalised here: a malformed phone must get the same 401 as an unknown one.
    phone: z.string().min(1).max(32),
    pin: z.string().min(1).max(12),
  }),
]);
export type PinLoginInput = z.infer<typeof pinLoginSchema>;
