import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Thread } from '../data/types';
import { ago } from '../lib/format';
import { ensureThread, postMessage } from '../ops';
import { memberName, useStore } from '../store';
import { Avatar } from './ui';

/** Render a message with @mentions highlighted. */
export function MessageText({ text }: { text: string }) {
  const { s } = useStore();
  const names = s.members.map((m) => m.name).sort((a, b) => b.length - a.length);
  const parts: ReactNode[] = [];
  let rest = text, k = 0;
  while (rest) {
    const i = rest.indexOf('@');
    if (i < 0) { parts.push(rest); break; }
    const hit = names.find((n) => rest.startsWith(`@${n}`, i));
    if (!hit) { parts.push(rest.slice(0, i + 1)); rest = rest.slice(i + 1); continue; }
    parts.push(rest.slice(0, i), <span key={k++} className="mention">@{hit}</span>);
    rest = rest.slice(i + 1 + hit.length);
  }
  return <>{parts}</>;
}

/**
 * A conversation tied to a campaign, account, deal, ticket or creative. Type @ to mention someone: they get a
 * notification and, if they have email on for mentions, an email.
 */
export function ThreadView({ kind, refId, title, accountId, height = 360, compact }: { kind: Thread['kind']; refId: string; title: string; accountId?: string; height?: number; compact?: boolean }) {
  const { s, set, me } = useStore();
  const thread = s.threads.find((t) => t.kind === kind && t.refId === refId);
  const msgs = useMemo(() => (thread ? s.messages.filter((m) => m.threadId === thread.id) : []), [s.messages, thread]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.scrollTo(0, 1e9); }, [msgs.length]);
  useEffect(() => { if (thread) set((x) => ({ ...x, readThreads: { ...x.readThreads, [`${x.userId}:${thread.id}`]: Date.now() } })); }, [thread?.id, msgs.length, me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // People who can be mentioned: Kato.8 staff, plus contacts of this account.
  const people = s.members.filter((m) => m.id !== me.id && (!m.accountId || m.accountId === accountId));
  const send = (text: string) => set((x) => { const [y, id] = ensureThread(x, kind, refId, title, accountId); return postMessage(y, id, text); });
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div ref={listRef} className="msgs" style={{ maxHeight: height }}>
        {msgs.length === 0 && <p className="muted small" style={{ margin: 0 }}>No messages yet. Start the conversation; type @ to bring someone in.</p>}
        {msgs.map((m) => {
          const who = s.members.find((x) => x.id === m.byId);
          return (
            <div key={m.id} className={`msg${m.byId === me.id ? ' mine' : ''}`}>
              <Avatar sm m={who} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="small"><b>{who?.name ?? 'Someone'}</b>{who?.accountId && <span className="tag" style={{ marginLeft: 6 }}>{s.accounts.find((a) => a.id === who.accountId)?.name}</span>} <span className="muted">· {ago(m.at)}</span></div>
                <div style={{ fontSize: 14, lineHeight: '20px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><MessageText text={m.text} /></div>
              </div>
            </div>
          );
        })}
      </div>
      <Composer people={people.map((p) => ({ id: p.id, name: p.name, sub: p.accountId ? s.accounts.find((a) => a.id === p.accountId)?.name ?? '' : p.role }))} onSend={send} compact={compact} />
    </div>
  );
}

export function Composer({ people, onSend, placeholder = 'Message · type @ to mention', compact }: { people: { id: string; name: string; sub: string }[]; onSend: (t: string) => void; placeholder?: string; compact?: boolean }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState<string | null>(null);
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const hits = q == null ? [] : people.filter((p) => p.name.toLowerCase().startsWith(q.toLowerCase()) || p.name.toLowerCase().includes(` ${q.toLowerCase()}`)).slice(0, 6);
  const onChange = (v: string) => {
    setText(v);
    const caret = ref.current?.selectionStart ?? v.length;
    const m = /(^|\s)@([\w.]*)$/.exec(v.slice(0, caret));
    setQ(m ? m[2] : null); setSel(0);
  };
  const pick = (name: string) => {
    const caret = ref.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@[\w.]*$/, `@${name} `);
    const v = before + text.slice(caret);
    setText(v); setQ(null);
    requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(before.length, before.length); });
  };
  const send = () => { const t = text.trim(); if (!t) return; onSend(t); setText(''); setQ(null); };
  return (
    <div style={{ position: 'relative' }}>
      {hits.length > 0 && (
        <div className="menu" role="listbox" aria-label="Mention someone" style={{ bottom: 'calc(100% + 6px)', left: 0 }}>
          {hits.map((p, i) => <button key={p.id} role="option" aria-selected={i === sel} style={{ background: i === sel ? 'var(--blush)' : undefined }} onMouseDown={(e) => { e.preventDefault(); pick(p.name); }}>{p.name}<span className="cell-sub">{p.sub}</span></button>)}
        </div>
      )}
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <textarea ref={ref} className="input grow" rows={compact ? 1 : 2} value={text} placeholder={placeholder} aria-label="Message"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (hits.length) {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((x) => Math.min(hits.length - 1, x + 1)); return; }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); return; }
              if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(hits[sel].name); return; }
              if (e.key === 'Escape') { setQ(null); return; }
            }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
          }} style={{ resize: 'none', minHeight: 40 }} />
        <button className="btn primary" style={{ height: 40 }} onClick={send} disabled={!text.trim()}>Send</button>
      </div>
      <span className="cell-sub">Enter to send, Shift+Enter for a new line. People you @mention are notified by email.</span>
    </div>
  );
}

export function unreadThreads(s: ReturnType<typeof useStore>['s'], userId: string) {
  return s.threads.filter((t) => {
    const last = s.messages.filter((m) => m.threadId === t.id && m.byId !== userId).reduce((x, m) => Math.max(x, m.at), 0);
    return last > (s.readThreads[`${userId}:${t.id}`] ?? 0) && s.messages.some((m) => m.threadId === t.id && m.mentions.includes(userId) && m.at > (s.readThreads[`${userId}:${t.id}`] ?? 0));
  }).length;
}
export const lastBy = (s: ReturnType<typeof useStore>['s'], threadId: string) => { const ms = s.messages.filter((m) => m.threadId === threadId); const l = ms[ms.length - 1]; return l ? `${memberName(s, l.byId)}: ${l.text}` : 'No messages yet'; };
