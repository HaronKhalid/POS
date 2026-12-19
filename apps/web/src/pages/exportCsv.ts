import { useState } from 'react';
import type { SalesReportQuery } from '../api/types';
import { useShop } from '../auth/session';
import { rangeToQuery, type DayRange } from '../lib/dates';
import { useTz } from '../lib/hooks';

/** Saves a Blob as a file through a temporary object URL (no data: URLs, no third-party code). */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * GET /reports/sales.csv with the bearer token (never a token in the URL), saved as a file.
 * The server builds the CSV (RFC 4180, formula-injection safe); the client never parses it.
 */
export function useCsvExport() {
  const { shop } = useShop();
  const tz = useTz();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return {
    busy,
    error,
    async run(range: DayRange, branchId?: string, extra: Partial<SalesReportQuery> = {}) {
      setBusy(true);
      setError(null);
      try {
        const q: SalesReportQuery = { ...rangeToQuery(tz, range), ...extra };
        if (branchId) q.branchId = branchId;
        const blob = await shop.salesCsv(q);
        saveBlob(blob, `sales_${range.fromDay}_to_${range.toDay}.csv`);
      } catch (e) {
        setError(e);
      } finally {
        setBusy(false);
      }
    },
  };
}
