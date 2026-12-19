/**
 * Dates in the shop's timezone (organizations.timezone, e.g. Asia/Karachi). The server buckets
 * reports by the shop timezone; the client only needs day boundaries for `from`/`to` and labels.
 */

export const DEFAULT_TZ = 'Asia/Karachi';

const isoDayFmt = new Map<string, Intl.DateTimeFormat>();

/** YYYY-MM-DD of an instant in a timezone. */
export function dayIn(tz: string, at: Date = new Date()): string {
  let f = isoDayFmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    isoDayFmt.set(tz, f);
  }
  return f.format(at);
}

/** Adds whole days to a YYYY-MM-DD string. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** "+05:00" for a timezone at a given day (noon, to stay clear of DST switches). */
export function offsetOf(tz: string, day: string): string {
  const probe = new Date(`${day}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(probe);
  const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-]\d{2}):?(\d{2})?/.exec(name);
  if (!m) return '+00:00';
  return `${m[1]}:${m[2] ?? '00'}`;
}

/** The instant a shop day starts, as an ISO string with offset: "2026-12-15T00:00:00+05:00". */
export function startOfDay(tz: string, day: string): string {
  return `${day}T00:00:00${offsetOf(tz, day)}`;
}

export interface DayRange {
  /** First day, inclusive. */
  fromDay: string;
  /** Last day, inclusive. */
  toDay: string;
}

/** API `from`/`to` (to is exclusive: the start of the day after the last day). */
export function rangeToQuery(tz: string, r: DayRange): { from: string; to: string } {
  return { from: startOfDay(tz, r.fromDay), to: startOfDay(tz, addDays(r.toDay, 1)) };
}

export type RangePreset = 'today' | 'yesterday' | '7d' | '30d' | '90d';

export function presetRange(tz: string, preset: RangePreset, now: Date = new Date()): DayRange {
  const today = dayIn(tz, now);
  switch (preset) {
    case 'today':
      return { fromDay: today, toDay: today };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { fromDay: y, toDay: y };
    }
    case '7d':
      return { fromDay: addDays(today, -6), toDay: today };
    case '30d':
      return { fromDay: addDays(today, -29), toDay: today };
    case '90d':
      return { fromDay: addDays(today, -89), toDay: today };
  }
}

export const PRESET_LABEL: Record<RangePreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
};

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Wed" for a YYYY-MM-DD day. */
export function weekdayShort(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? '';
}

/** "16 Nov" */
export function dayMonth(day: string): string {
  const [, m, d] = day.split('-').map(Number) as [number, number, number];
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1] ?? ''}`;
}

/** "16 Nov 2026" */
export function longDay(day: string): string {
  const [y] = day.split('-');
  return `${dayMonth(day)} ${y}`;
}

/** "Tuesday, 15 December 2026" */
export function fullDate(tz: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(at);
}

/** "8:30 PM" in the shop timezone. */
export function timeOf(tz: string, iso: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

/** "15 Dec 2026, 8:30 PM" in the shop timezone. */
export function dateTimeOf(tz: string, iso: string): string {
  const d = new Date(iso);
  return `${longDay(dayIn(tz, d))}, ${timeOf(tz, iso)}`;
}

/** "5 min ago", "2 h ago", "3 days ago". */
export function ago(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** "8am" / "11pm" for an hour 0–23. */
export function hourLabel(h: number): string {
  const suffix = h < 12 ? 'am' : 'pm';
  const n = h % 12 === 0 ? 12 : h % 12;
  return `${n}${suffix}`;
}
