import { useEffect, useRef, useState } from 'react';
import type { NotifKind } from '../data/types';
import { ago } from '../lib/format';
import { navigate } from '../lib/router';
import { useStore } from '../store';

export const KIND_LABEL: Record<NotifKind, string> = { mention: 'Mentions', approval: 'Approvals', signature: 'Signatures', billing: 'Billing and payouts', ticket: 'Support tickets', report: 'Scheduled reports', deal: 'Deals', system: 'System' };
const ICON: Record<NotifKind, string> = { mention: '@', approval: '✓', signature: '✎', billing: '$', ticket: '?', report: '▤', deal: '◆', system: '•' };

/** The bell in the top bar: unread count, the latest notifications, mark as read. */
export function Bell() {
  const { s, set, me } = useStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const mine = s.notifications.filter((n) => n.userId === me.id);
  const unread = mine.filter((n) => !n.read).length;
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', on); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', on); document.removeEventListener('keydown', key); };
  }, [open]);
  const markAll = () => set((x) => ({ ...x, notifications: x.notifications.map((n) => (n.userId === me.id ? { ...n, read: true } : n)) }));
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="btn icon" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)} style={{ position: 'relative' }}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M4 7a4 4 0 0 1 8 0v3l1.5 2h-11L4 10V7ZM6.5 13.5a1.5 1.5 0 0 0 3 0" stroke="#17121A" strokeWidth="1.5" fill="none" /></svg>
        {unread > 0 && <span className="num" style={{ position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, padding: '0 4px', borderRadius: 2, background: 'var(--pink)', color: 'var(--ink)', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{unread}</span>}
      </button>
      {open && (
        <div className="menu" role="dialog" aria-label="Notifications" style={{ top: 'calc(100% + 6px)', right: 0, width: 380, maxWidth: '92vw', maxHeight: 480, overflowY: 'auto' }}>
          <div className="row" style={{ padding: '6px 10px' }}><b className="grow">Notifications</b>{unread > 0 && <button className="btn sm ghost" onClick={markAll}>Mark all read</button>}</div>
          {mine.length === 0 && <p className="muted small" style={{ margin: 10 }}>Nothing yet.</p>}
          {mine.slice(0, 12).map((n) => (
            <button key={n.id} onClick={() => { set((x) => ({ ...x, notifications: x.notifications.map((y) => (y.id === n.id ? { ...y, read: true } : y)) })); setOpen(false); if (n.link) navigate(n.link); }}
              style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', background: n.read ? undefined : '#FDF6F8' }}>
              <span aria-hidden className="avatar sm" style={{ background: n.read ? 'var(--chip)' : 'var(--pink)' }}>{ICON[n.kind]}</span>
              <span className="grow" style={{ fontWeight: n.read ? 500 : 600 }}>{n.text}<span className="cell-sub" style={{ display: 'block' }}>{KIND_LABEL[n.kind]} · {ago(n.at)}</span></span>
            </button>
          ))}
          <div className="menu-sep" />
          <button onClick={() => { setOpen(false); navigate('/notifications'); }}>All notifications and email settings</button>
        </div>
      )}
    </div>
  );
}
