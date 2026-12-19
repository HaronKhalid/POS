import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { formatMoney, toChartNumber } from '../../lib/money';

/**
 * Hand-rolled, accessible SVG charts (dataviz skill): single-series green, thin marks with 4px
 * rounded data ends square at the baseline, hairline solid gridlines, selective direct labels,
 * hover + keyboard tooltips, and a table view so no value is gated behind hover.
 * Values are money decimal strings; they become numbers only for pixel geometry (toChartNumber).
 */

export interface Datum {
  key: string;
  /** Axis label. */
  label: string;
  /** Long label for tooltip and table. */
  fullLabel?: string;
  value: string;
  /** Darker accent fill (e.g. today, busiest hours). */
  accent?: boolean;
}

/** Tracks the rendered width of an element (falls back when ResizeObserver is missing, e.g. tests). */
function useWidth<T extends HTMLElement>(fallback: number): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const cw = entries[0]?.contentRect.width;
      if (cw && cw > 0) setW(Math.round(cw));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** A "nice" axis maximum and tick step for a data maximum. */
export function niceScale(max: number, ticks = 3): { max: number; step: number } {
  if (!(max > 0)) return { max: 1, step: 1 };
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = nice * mag;
  return { max: step * Math.ceil(max / step), step };
}

/** Axis tick text: 0 / 950 / 20k / 1.5M. */
export function tickLabel(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

function roundedTopBar(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

function TableView({ caption, rows, valueHeader }: { caption: string; rows: Datum[]; valueHeader: string }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col" className="num">
              {valueHeader}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.fullLabel ?? r.label}</td>
              <td className="num">{formatMoney(r.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChartFrame({
  title,
  data,
  valueHeader,
  children,
}: {
  title: string;
  data: Datum[];
  valueHeader: string;
  children: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <div>
      {showTable ? <TableView caption={title} rows={data} valueHeader={valueHeader} /> : children}
      <div className="table-toggle">
        <button type="button" className="linkbtn small" onClick={() => setShowTable((s) => !s)}>
          {showTable ? 'Show chart' : 'Show as table'}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- column chart

export function ColumnChart({
  title,
  data,
  height = 200,
  labelKeys,
  valueHeader = 'Net sales',
  tickLabelEvery = 1,
}: {
  title: string;
  data: Datum[];
  height?: number;
  /** Keys whose value is printed on the cap (selective direct labels). */
  labelKeys?: string[];
  valueHeader?: string;
  /** Show every n-th x label (dense charts like busy hours). */
  tickLabelEvery?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(560);
  const [hover, setHover] = useState<number | null>(null);
  const padL = 36;
  const padR = 8;
  const padT = 18;
  const padB = 24;
  const plotW = Math.max(10, width - padL - padR);
  const plotH = height - padT - padB;
  const values = data.map((d) => toChartNumber(d.value));
  const { max, step } = niceScale(Math.max(0, ...values));
  const band = data.length ? plotW / data.length : plotW;
  const barW = Math.max(4, Math.min(48, band * 0.62));
  const y = (v: number) => padT + plotH - (Math.max(0, v) / max) * plotH;
  const ticks: number[] = [];
  for (let t = 0; t <= max + step / 2; t += step) ticks.push(t);
  const labels = new Set(labelKeys ?? []);
  const hovered = hover !== null ? data[hover] : undefined;

  return (
    <ChartFrame title={title} data={data} valueHeader={valueHeader}>
      <div className="chart" ref={ref}>
        <svg width={width} height={height} role="img" aria-label={title}>
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid-line" x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} />
              <text className="axis-label" x={padL - 6} y={y(t) + 4} textAnchor="end">
                {tickLabel(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const v = values[i] ?? 0;
            const cx = padL + band * i + band / 2;
            const top = y(v);
            const showLabel = i % tickLabelEvery === 0;
            return (
              <g
                key={d.key}
                className="mark"
                tabIndex={0}
                role="img"
                aria-label={`${d.fullLabel ?? d.label}: ${formatMoney(d.value)}`}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              >
                <rect className="hit" x={cx - band / 2} y={padT} width={band} height={plotH} />
                <path className={`bar ${d.accent ? 'accent' : ''}`} d={roundedTopBar(cx - barW / 2, top, barW, padT + plotH - top)} />
                {labels.has(d.key) ? (
                  <text className="value-label" x={cx} y={top - 5} textAnchor="middle">
                    {tickLabel(v)}
                  </text>
                ) : null}
                {showLabel ? (
                  <text className={`axis-label ${d.accent ? 'strong' : ''}`} x={cx} y={height - 6} textAnchor="middle">
                    {d.label}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        {hovered && hover !== null ? (
          <div
            className="chart-tooltip"
            ref={(el) => {
              if (el) {
                el.style.left = `${padL + band * hover + band / 2}px`;
                el.style.top = `${y(values[hover] ?? 0)}px`;
              }
            }}
          >
            <strong>{formatMoney(hovered.value)}</strong>
            <span>{hovered.fullLabel ?? hovered.label}</span>
          </div>
        ) : null}
      </div>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- area chart

export function AreaChart({
  title,
  data,
  height = 260,
  xTicks = 5,
  valueHeader = 'Net sales',
}: {
  title: string;
  data: Datum[];
  height?: number;
  xTicks?: number;
  valueHeader?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(720);
  const [hover, setHover] = useState<number | null>(null);
  const descId = useId();
  const padL = 40;
  const padR = 12;
  const padT = 12;
  const padB = 26;
  const plotW = Math.max(10, width - padL - padR);
  const plotH = height - padT - padB;
  const values = data.map((d) => toChartNumber(d.value));
  const { max, step } = niceScale(Math.max(0, ...values), 4);
  const n = data.length;
  const x = (i: number) => padL + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const y = (v: number) => padT + plotH - (Math.max(0, v) / max) * plotH;
  const ticks: number[] = [];
  for (let t = 0; t <= max + step / 2; t += step) ticks.push(t);
  const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = n ? `${line}L${x(n - 1).toFixed(1)},${padT + plotH}L${x(0).toFixed(1)},${padT + plotH}Z` : '';
  const tickIdx = new Set<number>();
  if (n > 0) {
    const every = Math.max(1, Math.round((n - 1) / Math.max(1, xTicks - 1)));
    for (let i = 0; i < n; i += every) tickIdx.add(i);
    // Always label the last point, dropping a regular tick that would collide with it.
    for (const i of tickIdx) if (i !== n - 1 && n - 1 - i < every * 0.6) tickIdx.delete(i);
    tickIdx.add(n - 1);
  }

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = n <= 1 ? 0 : Math.round((px / rect.width) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!n) return;
    if (e.key === 'ArrowRight') setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? n) - 1));
    else return;
    e.preventDefault();
  };
  const hovered = hover !== null ? data[hover] : undefined;
  const last = n - 1;
  const focused = data[hover ?? last];
  const focusText = focused ? `${focused.fullLabel ?? focused.label}: ${formatMoney(focused.value)}` : 'No data';

  return (
    <ChartFrame title={title} data={data} valueHeader={valueHeader}>
      <div
        className="chart"
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={title}
        aria-describedby={descId}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, n - 1)}
        aria-valuenow={hover ?? Math.max(0, n - 1)}
        aria-valuetext={focusText}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        <span id={descId} className="sr-only">
          Use the left and right arrow keys to read each point.
        </span>
        <svg width={width} height={height} aria-hidden="true">
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid-line" x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} />
              <text className="axis-label" x={padL - 8} y={y(t) + 4} textAnchor="end">
                {tickLabel(t)}
              </text>
            </g>
          ))}
          {[...tickIdx].map((i) => (
            <text key={i} className="axis-label" x={x(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'}>
              {data[i]?.label}
            </text>
          ))}
          <path className="area" d={area} />
          <path className="line" d={line} />
          {hover !== null ? <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + plotH} /> : null}
          {hover !== null ? <circle className="dot" cx={x(hover)} cy={y(values[hover] ?? 0)} r={5} /> : null}
          {n > 0 && hover === null ? <circle className="dot" cx={x(last)} cy={y(values[last] ?? 0)} r={5} /> : null}
          <rect
            className="hit"
            x={padL}
            y={padT}
            width={plotW}
            height={plotH}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {hovered && hover !== null ? (
          <div
            className="chart-tooltip"
            ref={(el) => {
              if (el) {
                el.style.left = `${x(hover)}px`;
                el.style.top = `${y(values[hover] ?? 0)}px`;
              }
            }}
          >
            <strong>{formatMoney(hovered.value)}</strong>
            <span>{hovered.fullLabel ?? hovered.label}</span>
          </div>
        ) : null}
      </div>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------- horizontal bar list

export function BarList({
  title,
  rows,
}: {
  title: string;
  rows: { key: string; label: string; value: string }[];
}) {
  const values = rows.map((r) => toChartNumber(r.value));
  const max = Math.max(0, ...values) || 1;
  return (
    <div className="hbars" role="list" aria-label={title}>
      {rows.map((r, i) => (
        <div className="hbar" role="listitem" key={r.key} aria-label={`${r.label}: ${formatMoney(r.value)}`}>
          <span>{r.label}</span>
          <div className="hbar-track" aria-hidden="true">
            <div
              className="hbar-fill"
              ref={(el) => {
                if (el) el.style.width = `${Math.max(0, ((values[i] ?? 0) / max) * 100).toFixed(1)}%`;
              }}
            />
          </div>
          <span className="num" title={formatMoney(r.value)}>
            {tickLabel(values[i] ?? 0)}
          </span>
        </div>
      ))}
    </div>
  );
}
