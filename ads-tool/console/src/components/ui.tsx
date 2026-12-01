import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { initials } from '../lib/format';
import type { Member } from '../data/types';

export const OCTO = './kato8-octopus.png';
export const Octo = ({ w = 24, h = 26, alt = '' }: { w?: number; h?: number; alt?: string }) =>
  <img className="px" src={OCTO} alt={alt} style={{ width: w, height: h, objectFit: 'contain', flex: 'none' }} />;

export function useIsMobile() {
  const q = '(max-width: 760px)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => { const mq = window.matchMedia(q); const on = () => setM(mq.matches); mq.addEventListener('change', on); return () => mq.removeEventListener('change', on); }, []);
  return m;
}

const STATUS: Record<string, [string, string, string]> = {
  'Active': ['#FCE8ED', '#17121A', '#E57890'],
  'Limited by budget': ['#FDF0E1', '#7A3405', '#B45309'],
  'Learning': ['#DDF1F2', '#0B5D64', '#0E7C86'],
  'Paused': ['#F1ECEE', '#5E5258', '#9C8F96'],
  'Scheduled': ['#DDF1F2', '#0B5D64', '#0E7C86'],
  'Draft': ['#F1ECEE', '#5E5258', '#9C8F96'],
  'In review': ['#FDF0E1', '#7A3405', '#B45309'],
  'Changes requested': ['#FDF0E1', '#7A3405', '#B45309'],
  'Approved': ['#E8F3EC', '#14532D', '#1A7F4B'],
  'Rejected': ['#FDEBE3', '#7C2D12', '#C2410C'],
};
export function Badge({ status, short }: { status: string; short?: boolean }) {
  const [bg, fg, dot] = STATUS[status] ?? STATUS.Paused;
  return <span className="badge" style={{ background: bg, color: fg }}><i style={{ background: dot }} />{short && status === 'Limited by budget' ? 'Limited' : status}</span>;
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={(e) => { e.stopPropagation(); onChange(!on); }}><span /></button>;
}

export function Squares({ value, n = 10, h = 12, w = 7 }: { value: number; n?: number; h?: number; w?: number }) {
  const filled = Math.round((Math.min(100, value) / 100) * n);
  return (
    <span className="squares" role="img" aria-label={value ? `Pacing ${value}% of daily budget` : 'Not delivering'}>
      {Array.from({ length: n }, (_, j) => <span key={j} style={{ width: w, height: h, background: j < filled ? (value >= 100 ? 'var(--amber)' : 'var(--teal)') : 'var(--line)' }} />)}
    </span>
  );
}

export function Delta({ v, goodWhenUp = true, suffix }: { v: number | null; goodWhenUp?: boolean | null; suffix?: string }) {
  if (v == null || !isFinite(v)) return <span className="flat num">—</span>;
  const up = v >= 0, cls = goodWhenUp == null ? 'flat' : (up === goodWhenUp ? 'good' : 'bad');
  return <span className={`num ${cls}`} style={{ fontWeight: 600 }}>{up ? '+' : '−'}{Math.abs(v * 100).toFixed(1)}%{suffix}</span>;
}

/** Stepped "pixel" line: horizontal then vertical steps, never smooth curves. */
export function stepPath(vals: number[], w: number, h: number, pad = 4, lo?: number, hi?: number) {
  if (!vals.length) return '';
  const min = lo ?? Math.min(...vals), max = hi ?? Math.max(...vals), span = (max - min) || 1, dx = w / vals.length;
  let d = '';
  vals.forEach((v, i) => { const y = (pad + (1 - (v - min) / span) * (h - pad * 2)).toFixed(1); d += (i === 0 ? `M0 ${y}` : `V${y}`) + `H${((i + 1) * dx).toFixed(1)}`; });
  return d;
}
export function Spark({ vals, color, h = 28 }: { vals: number[]; color: string; h?: number }) {
  return <svg viewBox={`0 0 120 ${h}`} preserveAspectRatio="none" style={{ width: '100%', height: h }} aria-hidden><path d={stepPath(vals, 120, h, 3)} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" /></svg>;
}

export interface ChartSeries { label: string; color: string; soft?: string; vals: number[]; fmt: (v: number) => string }
/** The hero stepped chart with a ghost comparison line and a hover readout per day. */
export function StepChart({ series, ghost, labels, height = 256, ariaLabel }: { series: ChartSeries[]; ghost?: number[]; labels: string[]; height?: number; ariaLabel: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = labels.length, W = 600, H = 240;
  const ticks = n > 1 ? [0, Math.round((n - 1) / 4), Math.round((n - 1) / 2), Math.round((3 * (n - 1)) / 4), n - 1] : [0];
  return (
    <div style={{ position: 'relative', height: height + 24 }} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: '0 0 24px 0', width: '100%', height }} role="img" aria-label={ariaLabel}>
        <path d="M0 60H600M0 120H600M0 180H600" stroke="#F1E8EB" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <path d="M0 239.5H600" stroke="#EADFE3" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {ghost && <path d={stepPath(ghost, W, H, 16)} fill="none" stroke="#B5A8AE" strokeWidth={1.5} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
        {series.map((s) => { const p = stepPath(s.vals, W, H, 16); return <g key={s.label}><path d={`${p}V240H0Z`} fill={s.soft ?? 'transparent'} /><path d={p} fill="none" stroke={s.color} strokeWidth={2.5} vectorEffect="non-scaling-stroke" /></g>; })}
        {hover != null && <rect x={(hover * W) / n} y={0} width={W / n} height={H} fill="rgba(23,18,26,0.05)" />}
        {labels.map((_, i) => <rect key={i} x={(i * W) / n} y={0} width={W / n} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />)}
      </svg>
      {hover != null && series.length > 0 && (
        <div style={{ position: 'absolute', top: 4, left: `min(calc(${((hover + 0.5) / n) * 100}% + 8px), calc(100% - 170px))`, background: 'var(--ink)', color: '#fff', borderRadius: 4, padding: '8px 10px', fontSize: 12, pointerEvents: 'none', minWidth: 150, zIndex: 2 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>{labels[hover]}</div>
          {series.map((s) => <div key={s.label} className="row" style={{ gap: 6 }}><span style={{ width: 8, height: 8, background: s.color, border: '1px solid #fff' }} />{s.label}<span className="num ml-auto">{s.fmt(s.vals[hover])}</span></div>)}
        </div>
      )}
      <div className="num" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--muted)' }}>
        {ticks.map((t, i) => <span key={i}>{labels[t]}</span>)}
      </div>
    </div>
  );
}

export function Avatar({ m, sm }: { m?: Member; sm?: boolean }) {
  return <span className={`avatar${sm ? ' sm' : ''}`} style={{ background: m?.color }} title={m?.name} aria-hidden>{m ? initials(m.name) : '?'}</span>;
}

export function Dialog({ title, onClose, children, wide, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEscape(onClose);
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`dialog${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="dialog-head"><h2 className="h2" style={{ fontSize: 20 }}>{title}</h2><CloseBtn onClick={onClose} /></div>
        {children}
        {footer && <div className="row wrap" style={{ justifyContent: 'flex-end', gap: 8 }}>{footer}</div>}
      </div>
    </div>
  );
}
export function SidePanel({ title, onClose, children, label }: { title: ReactNode; onClose: () => void; children: ReactNode; label: string }) {
  useEscape(onClose);
  return (
    <>
      <div className="scrim" style={{ background: 'rgba(23,18,26,0.35)' }} onMouseDown={onClose} />
      <aside className="panel-side" role="dialog" aria-modal="true" aria-label={label}>
        <div className="dialog-head"><h2 className="h2" style={{ fontSize: 20 }}>{title}</h2><CloseBtn onClick={onClose} /></div>
        {children}
      </aside>
    </>
  );
}
export const CloseBtn = ({ onClick }: { onClick: () => void }) => (
  <button className="btn icon" aria-label="Close" onClick={onClick}><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M2 2l10 10M12 2 2 12" stroke="#17121A" strokeWidth="1.75" /></svg></button>
);
function useEscape(fn: () => void) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => { const on = (e: KeyboardEvent) => { if (e.key === 'Escape') ref.current(); }; window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on); }, []);
}

/** A button that opens a small menu under it; closes on outside click or Escape. */
export function MenuButton({ label, children, className = 'btn', align = 'right', ariaLabel, wrapClass }: { label: ReactNode; children: (close: () => void) => ReactNode; className?: string; align?: 'left' | 'right'; ariaLabel?: string; wrapClass?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', on); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', on); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={ref} className={wrapClass} style={{ position: 'relative', display: 'inline-flex' }}>
      <button className={className} aria-haspopup="menu" aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen((o) => !o)}>{label}</button>
      {open && <div className="menu" role="menu" style={{ top: 'calc(100% + 6px)', [align]: 0 }}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** Click to edit text in place; Enter or blur saves, Escape cancels. */
export function EditableText({ value, onSave, className, style, label, multiline, disabled }: { value: string; onSave: (v: string) => void; className?: string; style?: React.CSSProperties; label: string; multiline?: boolean; disabled?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useLayoutEffect(() => { if (editing) { ref.current?.focus(); ref.current?.select(); } }, [editing]);
  if (disabled) return <span className={className} style={style}>{value}</span>;
  if (!editing) return (
    <span className={`${className ?? ''} editable`} style={style} role="button" tabIndex={0} title={`Click to edit ${label.toLowerCase()}`} aria-label={`${label}: ${value}. Click to edit`}
      onClick={(e) => { e.stopPropagation(); setDraft(value); setEditing(true); }} onKeyDown={(e) => { if (e.key === 'Enter') { setDraft(value); setEditing(true); } }}>
      {value || <span className="muted">Add {label.toLowerCase()}</span>}
    </span>
  );
  const done = (save: boolean) => { setEditing(false); if (save && draft.trim() !== value) onSave(draft.trim()); };
  const common = { ref, value: draft, 'aria-label': label, className: `edit-input ${className ?? ''}`, style, onChange: (e: any) => setDraft(e.target.value), onBlur: () => done(true),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Escape') done(false); if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) { e.preventDefault(); done(true); } }, onClick: (e: React.MouseEvent) => e.stopPropagation() };
  return multiline ? <textarea {...common} rows={4} style={{ ...style, resize: 'vertical', width: '100%' }} /> : <input {...common} />;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="card empty"><Octo w={96} h={108} /><h2>{title}</h2>{children && <p className="muted" style={{ margin: 0, maxWidth: 480 }}>{children}</p>}{action}</div>;
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="row wrap" style={{ gap: 14, fontSize: 12, color: 'var(--muted)' }}>
      {items.map((i) => <span key={i.label} className="row" style={{ gap: 6 }}>{i.dashed ? <span style={{ width: 12, borderTop: `2px dashed ${i.color}` }} /> : <span style={{ width: 12, height: 4, background: i.color }} />}{i.label}</span>)}
    </div>
  );
}
