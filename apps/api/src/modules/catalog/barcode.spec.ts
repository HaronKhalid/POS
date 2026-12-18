import { hasValidGtinCheckDigit, normalizeBarcode } from './barcode.js';

describe('barcode', () => {
  it('validates GS1 check digits', () => {
    expect(hasValidGtinCheckDigit('4006381333931')).toBe(true); // EAN-13
    expect(hasValidGtinCheckDigit('4006381333932')).toBe(false);
    expect(hasValidGtinCheckDigit('96385074')).toBe(true); // EAN-8
    expect(hasValidGtinCheckDigit('036000291452')).toBe(true); // UPC-A
  });

  it('keeps EAN-13 and EAN-8 as is, with leading zeros', () => {
    expect(normalizeBarcode('0012345678905')).toEqual({
      ok: true,
      value: '0012345678905',
    });
    expect(normalizeBarcode(' 96385074 ')).toEqual({
      ok: true,
      value: '96385074',
    });
  });

  it('stores UPC-A in its 13-digit form so both scans match', () => {
    expect(normalizeBarcode('036000291452')).toEqual({
      ok: true,
      value: '0036000291452',
    });
    expect(normalizeBarcode('0036000291452')).toEqual({
      ok: true,
      value: '0036000291452',
    });
  });

  it('rejects a GTIN with a wrong check digit', () => {
    expect(normalizeBarcode('4006381333932')).toMatchObject({ ok: false });
  });

  it('accepts internal / Code 128 labels without a check digit', () => {
    expect(normalizeBarcode('SHOP-0001')).toEqual({
      ok: true,
      value: 'SHOP-0001',
    });
    expect(normalizeBarcode('12345')).toEqual({ ok: true, value: '12345' });
  });

  it('rejects empty, spaced, non-ASCII and overlong values', () => {
    expect(normalizeBarcode('').ok).toBe(false);
    expect(normalizeBarcode('AB CD').ok).toBe(false);
    expect(normalizeBarcode('دودھ').ok).toBe(false);
    expect(normalizeBarcode('x'.repeat(65)).ok).toBe(false);
  });
});
