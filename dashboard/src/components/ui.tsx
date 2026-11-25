import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { compact } from '../format';

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true }));
    fn().then((data) => live && set({ data, loading: false }), (e) => live && set({ error: String(e.message ?? e), loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return { ...state, reload: () => setNonce((n) => n + 1) };
}

export function Card({ title, sub, actions, children }: { title?: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && (
        <div className="card-head">
          <div>{title && <h2 className="card-title">{title}</h2>}{sub && <p className="card-sub">{sub}</p>}</div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpi({ label, value, help, delta }: { label: string; value: string; help?: string; delta?: { value: number | null; goodWhenUp?: boolean } }) {
  let d: ReactNode = <span>&nbsp;</span>;
  if (delta && delta.value != null && isFinite(delta.value)) {
    const up = delta.value >= 0;
    const good = (delta.goodWhenUp ?? true) ? up : !up;
    d = <span><span className={good ? 'up' : 'down'}>{up ? '▲' : '▼'} {Math.abs(delta.value * 100).toFixed(1)}%</span> vs previous period</span>;
  }
  return (
    <div className="card">
      <div className="kpi-label">{label}{help && <span className="info" title={help}>i</span>}</div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-delta">{d}</div>
    </div>
  );
}

const STATUS: Record<string, { color: string; icon: string; label: string }> = {
  on_track: { color: 'var(--good)', icon: '●', label: 'On track' },
  ahead: { color: 'var(--warning)', icon: '▲', label: 'Ahead' },
  behind: { color: 'var(--critical)', icon: '▼', label: 'Behind' },
  no_goal: { color: 'var(--series-muted)', icon: '○', label: 'Sponsorship' },
  active: { color: 'var(--good)', icon: '●', label: 'Active' },
  draft: { color: 'var(--warning)', icon: '◐', label: 'Draft' },
  paused: { color: 'var(--series-muted)', icon: '❚❚', label: 'Paused' },
  archived: { color: 'var(--series-muted)', icon: '○', label: 'Archived' },
  live: { color: 'var(--good)', icon: '●', label: 'Live' },
  scheduled: { color: 'var(--accent)', icon: '◷', label: 'Scheduled' },
  ended: { color: 'var(--series-muted)', icon: '✓', label: 'Ended' },
};
/** Status always carries an icon and a label, never color alone. */
export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { color: 'var(--series-muted)', icon: '•', label: status };
  return <span className="badge"><span style={{ color: s.color }} aria-hidden>{s.icon}</span>{s.label}</span>;
}

const FORMAT_LABEL: Record<string, string> = { tv: 'TV', radio: 'Radio', placement: 'Product placement' };
export const formatLabel = (f: string) => FORMAT_LABEL[f] ?? f;

export interface Column<T> { key: string; label: string; num?: boolean; render?: (r: T) => ReactNode; sortValue?: (r: T) => any; total?: ReactNode }

export function DataTable<T extends Record<string, any>>({ rows, columns, initialSort, footer, empty = 'No data for this range.', pageSize }:
  { rows: T[]; columns: Column<T>[]; initialSort?: { key: string; dir: 'asc' | 'desc' }; footer?: boolean; empty?: string; pageSize?: number }) {
  const [sort, setSort] = useState(initialSort);
  const [shown, setShown] = useState(pageSize ?? Infinity);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    const val = (r: T) => (col?.sortValue ? col.sortValue(r) : r[sort.key]);
    return [...rows].sort((a, b) => {
      const x = val(a), y = val(b);
      const c = x == null ? 1 : y == null ? -1 : typeof x === 'number' ? x - y : String(x).localeCompare(String(y));
      return sort.dir === 'asc' ? c : -c;
    });
  }, [rows, sort, columns]);
  if (!rows.length) return <div className="loading">{empty}</div>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.num ? 'num' : ''} onClick={() => setSort({ key: c.key, dir: sort?.key === c.key && sort.dir === 'desc' ? 'asc' : 'desc' })}
                aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                {c.label}{sort?.key === c.key ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.slice(0, shown).map((r, i) => (
            <tr key={i}>{columns.map((c) => <td key={c.key} className={c.num ? 'num' : ''}>{c.render ? c.render(r) : r[c.key]}</td>)}</tr>
          ))}
        </tbody>
        {footer && <tfoot><tr>{columns.map((c) => <td key={c.key} className={c.num ? 'num' : ''}>{c.total ?? ''}</td>)}</tr></tfoot>}
      </table>
      {sorted.length > shown && (
        <div className="table-more"><button className="btn btn-sm" onClick={() => setShown(shown + (pageSize ?? 25))}>Show {Math.min(pageSize ?? 25, sorted.length - shown)} more</button>
          <span className="cell-sub"> {shown} of {sorted.length}</span></div>
      )}
    </div>
  );
}

/** Horizontal bar list: one series, sorted, direct-labeled values; the row hover shows the exact value. */
export function BarList({ items, format = compact, max }: { items: { label: string; sub?: string; value: number | null }[]; format?: (v: number | null) => string; max?: number }) {
  const m = max ?? Math.max(1e-9, ...items.map((i) => i.value ?? 0));
  return (
    <div className="barlist" role="list">
      {items.map((i) => (
        <div className="barlist-row" key={i.label} role="listitem" title={`${i.label}: ${format(i.value)}`}>
          <div className="barlist-label">{i.label}{i.sub && <span className="cell-sub"> · {i.sub}</span>}</div>
          <div className="barlist-track"><div className="barlist-fill" style={{ width: `${Math.max(0, ((i.value ?? 0) / m) * 100)}%` }} /></div>
          <div className="barlist-value">{format(i.value)}</div>
        </div>
      ))}
    </div>
  );
}

export function Progress({ value, marker }: { value: number; marker?: number }) {
  return (
    <div className="progress" aria-label={`${Math.round(value * 100)}% delivered`}>
      <div className="bar" style={{ width: `${Math.min(100, value * 100)}%` }} />
      {marker != null && <div className="tick" style={{ left: `calc(${Math.min(100, marker * 100)}% - 1px)` }} title="Expected by today" />}
    </div>
  );
}

export function Loading({ error }: { error?: string }) {
  return error ? <div className="loading error">Could not load: {error}</div> : <div className="loading">Loading…</div>;
}
