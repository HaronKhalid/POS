import { addDays, datesBetween, localDate, weekdayOf } from './business-day.js';

describe('business day', () => {
  it('buckets 23:30 Asia/Karachi on the local date, not the UTC date', () => {
    // 2026-12-19 23:30 PKT = 2026-12-19 18:30 UTC
    expect(localDate(new Date('2026-12-19T18:30:00Z'), 'Asia/Karachi')).toBe(
      '2026-12-19',
    );
    // 2026-12-20 00:30 PKT = 2026-12-19 19:30 UTC: already the 20th in the shop
    expect(localDate(new Date('2026-12-19T19:30:00Z'), 'Asia/Karachi')).toBe(
      '2026-12-20',
    );
  });

  it('calendar helpers', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(datesBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(weekdayOf('2026-12-19')).toBe('Saturday');
  });
});
