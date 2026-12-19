import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '../api/client';
import type { SaleStatus } from '../api/types';
import { Icon } from './Icon';

export function PageHead({
  eyebrow,
  title,
  actions,
}: {
  eyebrow?: ReactNode;
  title: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
        <h1>{title}</h1>
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function Card({
  title,
  sub,
  action,
  children,
  className,
  bodyless,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  bodyless?: boolean;
}) {
  return (
    <section className={`card ${className ?? ''}`}>
      {title || action ? (
        <div className="card-head">
          <div>
            {title ? <h2>{title}</h2> : null}
            {sub ? <div className="card-sub">{sub}</div> : null}
          </div>
          {action}
        </div>
      ) : null}
      {bodyless ? children : <div className="card-body">{children}</div>}
    </section>
  );
}

export function Kpi({
  label,
  value,
  sub,
  badge,
  tone,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  badge?: string;
  tone?: 'warn';
}) {
  return (
    <div className={`card kpi ${tone ?? ''}`}>
      <div className="kpi-label">
        {label}
        {badge ? <span className="badge neutral">{badge}</span> : null}
      </div>
      <div className="kpi-value">{value}</div>
      {sub ? <div className="kpi-sub">{sub}</div> : null}
    </div>
  );
}

const STATUS: Record<string, { label: string; tone: string }> = {
  completed: { label: 'Completed', tone: 'ok' },
  refunded: { label: 'Refunded', tone: 'bad' },
  partially_refunded: { label: 'Part refunded', tone: 'warn' },
  voided: { label: 'Void', tone: 'neutral' },
};

export function SaleStatusBadge({ status }: { status: SaleStatus | string }) {
  const s = STATUS[status] ?? { label: status, tone: 'neutral' };
  return <span className={`badge ${s.tone}`}>{s.label}</span>;
}

export function Badge({ tone, children }: { tone: 'ok' | 'bad' | 'warn' | 'info' | 'neutral'; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function ErrorBanner({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="banner error" role="alert">
      <span className="grow">{errorMessage(error)}</span>
      {onRetry ? (
        <button type="button" className="linkbtn" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="empty" role="status" aria-live="polite">
      {label}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Modal dialog on the native <dialog> element (focus trap and Escape for free). */
export function Dialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    } else if (!open && d.open) {
      if (typeof d.close === 'function') d.close();
      else d.removeAttribute('open');
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {open ? (
        <div className="dialog-body">
          <h2 id="dialog-title">{title}</h2>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}

/** A transient message; announce politely to screen readers. */
export function useToast(): [ReactNode, (msg: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3000);
    return () => clearTimeout(t);
  }, [msg]);
  const node = msg ? (
    <div className="toast" role="status" aria-live="polite">
      {msg}
    </div>
  ) : null;
  return [node, setMsg];
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <div className="search">
      <Icon name="search" />
      <input
        className="input"
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        maxLength={100}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Initials for an avatar: "Ali Raza" → "AR". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase() || '?';
}

/** "+923001234567" or "03001234567" → "0300 •••• 567". */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '—';
  const digits = phone.replace(/\D/g, '');
  const local = digits.startsWith('92') && digits.length === 12 ? `0${digits.slice(2)}` : digits;
  if (local.length < 7) return '•••';
  return `${local.slice(0, 4)} •••• ${local.slice(-3)}`;
}
