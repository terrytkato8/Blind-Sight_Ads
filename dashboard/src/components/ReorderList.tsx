import { useState, type ReactNode } from 'react';
import { move, type Slot } from '../prefs';

export interface ReorderItem extends Slot { label: string; sub?: ReactNode; locked?: boolean }

/**
 * A list people put in their own order and choose what shows: drag a row by its handle, or use the arrow buttons
 * (keyboard friendly), and tick Show. Locked rows cannot be hidden.
 */
export function ReorderList({ items, onChange, label }: { items: ReorderItem[]; onChange: (next: Slot[]) => void; label: string }) {
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const slots = items.map(({ id, visible }) => ({ id, visible }));
  const commit = (next: Slot[]) => onChange(next);
  return (
    <ol className="reorder" aria-label={label}>
      {items.map((it, i) => (
        <li key={it.id} className="reorder-row" data-hidden={!it.visible || undefined} data-over={over === i && drag !== i ? (drag! < i ? 'below' : 'above') : undefined}
          draggable onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.id); }}
          onDragOver={(e) => { if (drag != null) { e.preventDefault(); setOver(i); } }} onDragLeave={() => setOver((o) => (o === i ? null : o))}
          onDrop={(e) => { e.preventDefault(); if (drag != null) commit(move(slots, drag, i)); setDrag(null); setOver(null); }}
          onDragEnd={() => { setDrag(null); setOver(null); }}>
          <span className="drag-handle" aria-hidden title="Drag to move">⠿</span>
          <span className="reorder-label"><span>{it.label}</span>{it.sub && <span className="reorder-sub">{it.sub}</span>}</span>
          <span className="reorder-actions">
            <button className="icon-btn" aria-label={`Move ${it.label} up`} disabled={i === 0} onClick={() => commit(move(slots, i, i - 1))}>↑</button>
            <button className="icon-btn" aria-label={`Move ${it.label} down`} disabled={i === items.length - 1} onClick={() => commit(move(slots, i, i + 1))}>↓</button>
            <label className="show-toggle" title={it.locked ? 'Always shown' : undefined}>
              <input type="checkbox" checked={it.visible} disabled={it.locked}
                onChange={(e) => commit(slots.map((s) => (s.id === it.id ? { ...s, visible: e.target.checked } : s)))} />Show
            </label>
          </span>
        </li>
      ))}
    </ol>
  );
}
