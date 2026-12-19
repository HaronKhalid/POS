import { z } from 'zod';

/**
 * Pakistani-first phone normalisation to E.164 (M4 contract §2):
 *   03001234567, 3001234567, 923001234567, 00923001234567, +92 300 1234567 → +923001234567
 * Landlines work the same way (042-35761234 → +924235761234). Numbers already in international
 * form (+…, 00…) keep their country code. Returns null when the input is not a plausible number.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^\+?[0-9 ()-]+$/.test(trimmed)) return null;
  const plus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (plus) {
    // already international
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0')) {
    digits = `92${digits.slice(1)}`;
  } else if (digits.length === 10 && digits.startsWith('3')) {
    digits = `92${digits}`;
  } else if (!(digits.startsWith('92') && digits.length >= 11)) {
    return null;
  }
  // E.164: at most 15 digits, no leading zero in the country code.
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  // Pakistani numbers: +92 then 9 or 10 digits (mobiles are +923XXXXXXXXX).
  if (digits.startsWith('92') && !/^92\d{9,10}$/.test(digits)) return null;
  if (digits.startsWith('923') && !/^923\d{9}$/.test(digits)) return null;
  return `+${digits}`;
}

/** Validates and canonicalises a phone number to E.164. */
export const e164PhoneSchema = z
  .string()
  .trim()
  .max(32)
  .transform((value, ctx) => {
    const phone = normalizePhone(value);
    if (!phone) {
      ctx.addIssue({
        code: 'custom',
        message: 'Invalid phone number, e.g. 03001234567',
      });
      return z.NEVER;
    }
    return phone;
  });
