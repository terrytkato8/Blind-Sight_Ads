import { useState } from 'react';
import { CHANNELS, newId } from '../data/seed';
import type { ChannelId, CheckTone, Creative, ReviewState } from '../data/types';
import { ago } from '../lib/format';
import { navigate, useRoute } from '../lib/router';
import { decide, memberName, useStore } from '../store';
import { ShareButton } from '../components/Share';
import { Badge, Dialog, Octo, stepPath, useIsMobile } from '../components/ui';
import { InGamePreview, UploadPortal } from '../components/creative';
import { sendToClient } from '../ops';

const TONE: Record<CheckTone, { bg: string; dot: string; glyph: string; state: string }> = {
  pass: { bg: '#F2F8F4', dot: '#1A7F4B', glyph: '✓', state: 'Pass' },
  warn: { bg: '#FDF0E1', dot: '#B45309', glyph: '!', state: 'Check' },
  fail: { bg: '#FDEBE3', dot: '#C2410C', glyph: '×', state: 'Fails' },
};
export function checkSummary(c: Creative) {
  const f = c.checks.filter((x) => x[0] === 'fail').length, w = c.checks.filter((x) => x[0] === 'warn').length;
  if (f) return { text: `${f} failing · ${w} to check`, color: '#C2410C' };
  if (w) return { text: `${c.checks.length - w} passed · ${w} to check`, color: '#8A4A06' };
  return { text: `All ${c.checks.length} checks passed`, color: '#1A7F4B' };
}
const TABS: { id: string; label: string; states: ReviewState[] }[] = [
  { id: 'review', label: 'In review', states: ['In review'] },
  { id: 'client', label: 'With advertiser', states: ['Advertiser review'] },
  { id: 'changes', label: 'Changes requested', states: ['Changes requested', 'Rejected', 'Draft'] },
  { id: 'approved', label: 'Approved', states: ['Approved'] },
  { id: 'live', label: 'Live performance', states: [] },
];
const trendOf = (c: Creative) => c.ctrTrend ?? Array.from({ length: 14 }, (_, i) => 1.2 + 0.15 * Math.sin(i * 0.8 + c.id.length) + 0.05 * Math.sin(i * 2.1));
function verdict(c: Creative) {
  const t = trendOf(c), last = t[t.length - 1], wk = t[t.length - 8] ?? t[0], ch = (last - wk) / wk;
  if (ch < -0.15) return { color: '#C2410C', text: `Fatiguing · CTR −${Math.round(-ch * 100)}% in 7 days` };
  if (t.slice(0, 4).some((v, i, a) => i && Math.abs(v - a[i - 1]) > 0.25)) return { color: '#6E6168', text: 'Learning · still settling' };
  return { color: '#1A7F4B', text: 'Healthy · steady CTR' };
}

export function Creatives() {
  const { s, set, ws, me, toast, log, act } = useStore();
  const { query } = useRoute();
  const mobile = useIsMobile();
  const mine = s.creatives.filter((c) => c.workspaceId === ws.id);
  const requested = query.get('c');
  const reqC = mine.find((c) => c.id === requested);
  const tabId = query.get('tab') ?? (reqC ? TABS.find((t) => t.states.includes(reqC.review))?.id ?? 'review' : 'review');
  const tab = TABS.find((t) => t.id === tabId) ?? TABS[0];
  const queue = mine.filter((c) => tab.states.includes(c.review));
  const [pickId, setPickId] = useState<string | null>(reqC?.id ?? null);
  const cur = queue.find((c) => c.id === pickId) ?? queue[0];
  const [fmt, setFmt] = useState<Creative['placement'] | 'In game' | null>(null);
  const placement = fmt ?? cur?.placement ?? 'Feed';
  const [comment, setComment] = useState('');
  const [upload, setUpload] = useState(false);
  const [decided, setDecided] = useState<Record<string, ReviewState>>({});
  const inReview = mine.filter((c) => c.review === 'In review');
  const setTab = (id: string) => { setPickId(null); setFmt(null); navigate(`/creatives${id === 'review' ? '' : `?tab=${id}`}`); };

  const doDecide = (c: Creative, r: ReviewState) => {
    const before = c.review;
    const toClient = r === 'Approved' && !!c.accountId && !!s.accounts.find((a) => a.id === c.accountId)?.brandSafety.requireApproval;
    if (toClient) r = 'Advertiser review';
    act('reviewCreative', { creativeId: c.id, review: toClient ? 'Approved' : r });
    setDecided((d) => ({ ...d, [c.id]: r }));
    log(`${r === 'Approved' ? 'approved' : r === 'Rejected' ? 'rejected' : 'requested changes to'} “${c.name}”`, `/creatives?c=${c.id}`);
    toast(toClient ? `${c.name}: approved by Kato.8, sent to ${s.accounts.find((a) => a.id === c.accountId)?.name} for their approval.` : `${c.name}: ${r.toLowerCase()}.`, () => set((x) => decide(x, c.id, before)));
    const next = queue.filter((q) => q.id !== c.id)[0];
    setPickId(next?.id ?? null); setFmt(null);
  };
  const comments = cur ? s.comments.filter((x) => x.key === `creative:${cur.id}`) : [];
  const addComment = () => {
    const t = comment.trim(); if (!t || !cur) return;
    set((x) => ({ ...x, comments: [...x.comments, { id: newId('cm'), key: `creative:${cur.id}`, byId: me.id, text: t, at: Date.now() }] }));
    log(`commented on “${cur.name}”`, `/creatives?c=${cur.id}`); setComment('');
  };

  if (mobile && tab.id === 'review') return <MobileReview items={inReview} onDecide={doDecide} />;

  const live = cur ? mine.filter((c) => c.review === 'Approved' && c.assetId === cur.assetId && c.id !== cur.id).slice(0, 3) : [];
  const allLive = mine.filter((c) => c.review === 'Approved');

  return (
    <div className="page" style={{ maxWidth: 1600 }}>
      <div className="page-head">
        <div>
          <p className="eyebrow">{inReview.length} waiting{inReview.length ? ` · oldest ${inReview[inReview.length - 1].submitted}` : ''}</p>
          <h1 className="h1">Creative review</h1>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <a className="btn" href="#/assets">By asset</a>
          <button className="btn primary" onClick={() => setUpload(true)}>Upload creatives</button>
        </div>
      </div>
      <div role="tablist" aria-label="Review state" className="tabs" style={{ borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
        {TABS.map((t) => <button key={t.id} className="tab" role="tab" aria-selected={t.id === tab.id} onClick={() => setTab(t.id)}>{t.label}{t.states.length ? ` · ${mine.filter((c) => t.states.includes(c.review)).length}` : ''}</button>)}
      </div>

      {tab.id === 'live' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
          {allLive.map((c) => { const v = verdict(c), t = trendOf(c); return (
            <div key={c.id} className="card" style={{ gap: 10 }}>
              <div className="row" style={{ gap: 10 }}><Thumb c={c} size={40} /><span className="grow"><span style={{ fontWeight: 600, display: 'block' }}>{c.name}</span><span className="cell-sub">{s.assets.find((a) => a.id === c.assetId)?.name} · {c.format}</span></span><span className="num" style={{ fontWeight: 600 }}>{t[t.length - 1].toFixed(2)}%</span></div>
              <svg viewBox="0 0 240 40" preserveAspectRatio="none" style={{ width: '100%', height: 40 }} role="img" aria-label={v.text}><path d={stepPath(t, 240, 40)} fill="none" stroke={v.color} strokeWidth={2} vectorEffect="non-scaling-stroke" /></svg>
              <span className="small" style={{ fontWeight: 600, color: v.color }}>{v.text}</span>
              <div className="row"><a className="btn sm" href={`#/create?asset=${c.assetId}&creative=${c.id}`}>New campaign with this</a></div>
            </div>
          ); })}
        </div>
      ) : (
        <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
          <section aria-label="Queue" className="card" style={{ flex: '1 1 260px', maxWidth: 340, padding: 8, gap: 4 }}>
            {queue.length === 0 && <p className="muted" style={{ margin: 12 }}>Nothing here.</p>}
            {queue.map((q) => { const sm = checkSummary(q), on = q.id === cur?.id, d = decided[q.id]; return (
              <button key={q.id} aria-current={on} onClick={() => { setPickId(q.id); setFmt(null); }} style={{ display: 'flex', gap: 12, alignItems: 'center', textAlign: 'left', padding: 10, borderRadius: 4, border: `2px solid ${on ? 'var(--pink)' : 'transparent'}`, background: on ? 'var(--blush)' : '#fff' }}>
                <Thumb c={q} size={52} />
                <span className="grow"><span style={{ fontSize: 14, fontWeight: 600, display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{q.name}</span>
                  <span className="cell-sub" style={{ display: 'block' }}>{q.format} · {q.channels.map((ch) => CHANNELS.find((x) => x.id === ch)?.name).join(' · ')}</span>
                  <span className="small" style={{ fontWeight: 600, color: d ? 'var(--ink)' : sm.color }}>{d ?? (tab.id === 'review' ? sm.text : q.review)}</span></span>
                <span className="num small muted">{q.submitted}</span>
              </button>
            ); })}
          </section>

          {cur && (
            <section className="card" style={{ flex: '3 1 520px', minWidth: 0, gap: 18 }}>
              <div className="row wrap" style={{ gap: 12 }}>
                <div className="grow"><h2 className="h2" style={{ fontSize: 20 }}>{cur.name}</h2><span className="small muted">Submitted by {memberName(s, cur.byId)} · <a href={`#/assets/${cur.assetId}`}>{s.assets.find((a) => a.id === cur.assetId)?.name}</a> · <Badge status={cur.review} /></span></div>
                <ShareButton className="btn sm" spec={{ kind: 'creative', itemId: cur.id, title: cur.name, link: `/creatives?c=${cur.id}` }} />
                <div className="seg" role="group" aria-label="Placement">{(['Feed', 'Story', 'Search', 'In game'] as const).map((f) => <button key={f} aria-pressed={placement === f} onClick={() => setFmt(f)}>{f}</button>)}</div>
              </div>
              <div className="row" style={{ alignItems: 'flex-start', gap: 20, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 360px', minHeight: 500, borderRadius: 6, background: '#F1ECEE', backgroundImage: 'radial-gradient(#DCCFD4 1px, transparent 1px)', backgroundSize: '16px 16px', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                  {placement === 'In game' ? <div style={{ width: '100%' }}><InGamePreview c={cur} /></div> : <Preview c={cur} placement={placement} />}
                </div>
                <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="row"><Octo w={18} h={20} /><h3 className="pixel" style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Kato checks</h3><span className="ml-auto small" style={{ fontWeight: 600, color: checkSummary(cur).color }}>{checkSummary(cur).text}</span></div>
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {cur.checks.map(([t, title, detail], i) => (
                      <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: 10, borderRadius: 4, background: TONE[t].bg }}>
                        <span aria-hidden style={{ flex: 'none', width: 18, height: 18, borderRadius: 2, background: TONE[t].dot, color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{TONE[t].glyph}</span>
                        <span><span style={{ fontSize: 13, fontWeight: 600 }}>{title} <span style={{ fontWeight: 500, color: 'var(--muted)' }}>· {TONE[t].state}</span></span><br /><span className="small" style={{ color: 'var(--muted-dark)', lineHeight: '17px' }}>{detail}</span></span>
                      </li>
                    ))}
                  </ul>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 4 }}>
                    <h3 style={{ margin: '8px 0 0', fontSize: 13, fontWeight: 700 }}>Comments</h3>
                    {comments.map((x) => <p key={x.id} style={{ margin: 0, fontSize: 13, lineHeight: '18px' }}><b>{memberName(s, x.byId)}</b> <span className="muted">· {ago(x.at)}</span><br />{x.text}</p>)}
                    <input className="input" style={{ height: 36, fontSize: 13 }} placeholder="Add a comment" aria-label="Add a comment" value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addComment(); }} />
                  </div>
                </div>
              </div>
              <div className="row wrap" style={{ gap: 8, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
                {decided[cur.id] && <span role="status" className="row" style={{ fontWeight: 600 }}>{decided[cur.id]}</span>}
                {cur.review === 'Advertiser review' ? <a className="btn ml-auto" href={`#/approvals?c=${cur.id}`}>Waiting on the advertiser · open approval</a> : cur.review === 'Approved' ? <a className="btn primary ml-auto" href={`#/create?asset=${cur.assetId}&creative=${cur.id}`}>New campaign with this creative</a> : (
                  <div className="row ml-auto" style={{ gap: 8 }}>
                    <button className="btn danger" onClick={() => doDecide(cur, 'Rejected')}>Reject</button>
                    <button className="btn" onClick={() => doDecide(cur, 'Changes requested')}>Request changes</button>
                    <button className="btn primary" onClick={() => doDecide(cur, 'Approved')}>Approve for {cur.channels.length} channel{cur.channels.length === 1 ? '' : 's'}</button>
                  </div>
                )}
              </div>
            </section>
          )}

          {cur && (
            <aside aria-label="Live creatives for this asset" className="card" style={{ flex: '1 1 260px', maxWidth: 340, gap: 14 }}>
              <h2 className="h2" style={{ fontSize: 16 }}>Live for {s.assets.find((a) => a.id === cur.assetId)?.name}</h2>
              <p className="small muted" style={{ margin: 0, lineHeight: '17px' }}>CTR over the last 14 days. A falling step line means the audience is tiring of the creative.</p>
              {live.length === 0 && <p className="small muted" style={{ margin: 0 }}>No live creatives for this asset yet.</p>}
              {live.map((l) => { const v = verdict(l), t = trendOf(l); return (
                <div key={l.id} style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 12, borderBottom: '1px solid var(--line-soft)' }}>
                  <div className="row" style={{ gap: 10 }}><Thumb c={l} size={36} /><span className="grow" style={{ fontSize: 13, fontWeight: 600 }}>{l.name}</span><span className="num" style={{ fontSize: 13, fontWeight: 600 }}>{t[t.length - 1].toFixed(2)}%</span></div>
                  <svg viewBox="0 0 240 40" preserveAspectRatio="none" style={{ width: '100%', height: 40 }} role="img" aria-label={v.text}><path d={stepPath(t, 240, 40)} fill="none" stroke={v.color} strokeWidth={2} vectorEffect="non-scaling-stroke" /></svg>
                  <span className="small" style={{ fontWeight: 600, color: v.color }}>{v.text}</span>
                </div>
              ); })}
              {live.some((l) => verdict(l).text.startsWith('Fatiguing')) && cur.review !== 'Approved' && <p className="small" style={{ margin: 0, color: 'var(--muted-dark)', lineHeight: '17px' }}>Approving this creative lets Kato rotate out <b>{live.find((l) => verdict(l).text.startsWith('Fatiguing'))!.name}</b> automatically.</p>}
            </aside>
          )}
        </div>
      )}
      {upload && <UploadPortal onClose={() => setUpload(false)} />}
    </div>
  );
}

export function Thumb({ c, size }: { c: Creative; size: number }) {
  return <span style={{ flex: 'none', width: size, height: size, borderRadius: 2, background: c.art, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Octo w={size * 0.55} h={size * 0.62} /></span>;
}

function Preview({ c, placement }: { c: Creative; placement: Creative['placement'] }) {
  if (placement === 'Search') return (
    <div style={{ width: 380, maxWidth: '100%', background: '#fff', borderRadius: 6, border: '1px solid var(--line)', padding: 16, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span className="small"><b>Sponsored</b> · kato8studios.com</span>
      <span style={{ fontSize: 18, lineHeight: '24px', color: 'var(--rose)', fontWeight: 500 }}>{c.headline} | Kato.8 Studios</span>
      <span style={{ fontSize: 13, lineHeight: '19px', color: 'var(--muted-dark)' }}>{c.body}</span>
    </div>
  );
  if (placement === 'Story') return (
    <div style={{ position: 'relative', width: 270, height: 480, borderRadius: 12, overflow: 'hidden', background: c.art, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
      <span style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 56, background: 'repeating-linear-gradient(45deg, rgba(23,18,26,0.12) 0 6px, transparent 6px 12px)' }} />
      <span style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 96, background: 'repeating-linear-gradient(45deg, rgba(23,18,26,0.12) 0 6px, transparent 6px 12px)' }} />
      <Octo w={140} h={158} alt="Creative preview" />
      <span className="pixel" style={{ fontSize: 28, lineHeight: '30px', fontWeight: 700, color: c.artInk, textAlign: 'center', padding: '0 20px' }}>{c.headline}</span>
      <span style={{ position: 'absolute', bottom: 28, height: 40, padding: '0 18px', display: 'flex', alignItems: 'center', borderRadius: 4, background: 'var(--ink)', color: '#fff', fontSize: 14, fontWeight: 700 }}>{c.cta}</span>
      <span style={{ position: 'absolute', top: 64, right: 8, fontSize: 11, fontWeight: 600, padding: '2px 6px', borderRadius: 2, background: '#fff', color: 'var(--amber-ink)' }}>Safe zone shown</span>
    </div>
  );
  return (
    <div style={{ width: 340, maxWidth: '100%', background: '#fff', borderRadius: 6, border: '1px solid var(--line)', overflow: 'hidden' }}>
      <div className="row" style={{ padding: '10px 12px' }}><span style={{ width: 28, height: 28, borderRadius: 2, background: 'var(--ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Octo w={18} h={20} /></span><span style={{ fontSize: 13, fontWeight: 600 }}>Kato.8 Studios</span><span className="small muted">· Sponsored</span></div>
      <div style={{ height: 340, background: c.art, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
        <Octo w={150} h={168} alt="Creative preview" />
        <span className="pixel" style={{ fontSize: 30, lineHeight: '32px', fontWeight: 700, color: c.artInk, textAlign: 'center', padding: '0 20px' }}>{c.headline}</span>
      </div>
      <div className="row" style={{ padding: 12, gap: 12 }}><span className="grow" style={{ fontSize: 13, lineHeight: '18px' }}>{c.body}</span><span style={{ flex: 'none', height: 32, padding: '0 12px', display: 'flex', alignItems: 'center', borderRadius: 4, background: 'var(--ink)', color: '#fff', fontSize: 13, fontWeight: 600 }}>{c.cta}</span></div>
    </div>
  );
}

/** Mobile: one card at a time, big Approve / Changes / Reject buttons. */
function MobileReview({ items, onDecide }: { items: Creative[]; onDecide: (c: Creative, r: ReviewState) => void }) {
  const [done, setDone] = useState<ReviewState[]>([]);
  const total = items.length + done.length, c = items[0];
  const color: Record<string, string> = { Approved: '#1A7F4B', 'Changes requested': '#B45309', Rejected: '#C2410C' };
  const go = (r: ReviewState) => { setDone((d) => [...d, r]); onDecide(c, r); };
  return (
    <div className="page" style={{ gap: 12 }}>
      <div className="row" style={{ alignItems: 'baseline', justifyContent: 'space-between' }}><h1 className="h1">Review</h1><span className="num small muted">{c ? `${done.length + 1} of ${total}` : `${total} of ${total}`}</span></div>
      <div className="row" style={{ gap: 4 }} role="img" aria-label={`${done.length} of ${total} reviewed`}>{Array.from({ length: total }, (_, k) => <span key={k} style={{ flex: 1, height: 8, background: k < done.length ? color[done[k]] : k === done.length ? 'var(--ink)' : 'var(--line)' }} />)}</div>
      {c ? <>
        <article className="card" style={{ padding: 0, gap: 0, overflow: 'hidden', borderRadius: 8 }}>
          <div style={{ height: 300, background: c.art, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <Octo w={120} h={136} alt="Creative preview" /><span className="pixel" style={{ fontSize: 26, lineHeight: '28px', fontWeight: 700, color: c.artInk, textAlign: 'center', padding: '0 20px' }}>{c.headline}</span>
          </div>
          <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div><h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{c.name}</h2><span className="small muted">{c.format} · {c.channels.map((ch) => CHANNELS.find((x) => x.id === ch)?.name).join(' · ')}</span></div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {c.checks.map(([t, title, detail], i) => <li key={i} className="row" style={{ alignItems: 'flex-start', fontSize: 13, lineHeight: '18px' }}><span aria-hidden style={{ flex: 'none', width: 16, height: 16, marginTop: 1, borderRadius: 2, background: TONE[t].dot, color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{TONE[t].glyph}</span><span><b>{title}:</b> {detail}</span></li>)}
            </ul>
          </div>
        </article>
        <div className="row" style={{ gap: 8 }}>
          <button onClick={() => go('Rejected')} aria-label="Reject" className="btn danger" style={{ width: 56, height: 56, border: '2px solid var(--negative)' }}>✕</button>
          <button onClick={() => go('Changes requested')} className="btn" style={{ flex: 1, height: 56, fontSize: 15 }}>Changes</button>
          <button onClick={() => go('Approved')} className="btn primary" style={{ flex: 1.4, height: 56, fontSize: 15 }}>Approve</button>
        </div>
      </> : (
        <div className="empty"><Octo w={120} h={136} /><h2>All caught up</h2>
          <p className="muted" style={{ margin: 0 }}>{done.filter((d) => d === 'Approved').length} approved, {done.filter((d) => d === 'Changes requested').length} sent back for changes, {done.filter((d) => d === 'Rejected').length} rejected.</p>
          <a className="btn" href="#/creatives?tab=approved">See approved</a></div>
      )}
    </div>
  );
}

/** Upload a creative for an asset. Kato's checks run on what can be checked from the text and format. */
function UploadDialog({ onClose }: { onClose: () => void }) {
  const { s, set, ws, me, toast, log, act } = useStore();
  const assets = s.assets.filter((a) => a.workspaceId === ws.id);
  const [f, setF] = useState({ name: '', assetId: assets[0]?.id ?? '', format: 'Image 1:1', headline: '', body: '', cta: 'Shop now', channels: ['meta'] as ChannelId[], file: '' });
  const up = (k: keyof typeof f, v: any) => setF((x) => ({ ...x, [k]: v }));
  const valid = f.name.trim() && f.headline.trim() && f.assetId && f.channels.length;
  const submit = () => {
    const checks: Creative['checks'] = [];
    checks.push(f.file ? ['pass', 'Specs', `${f.file} attached.`] : ['warn', 'Specs', 'No file attached yet; add the final file before launch.']);
    checks.push(f.headline.length > 30 ? ['warn', 'Headline length', `${f.headline.length}/30 characters; Google Ads cuts it off.`] : ['pass', 'Headline length', `${f.headline.length}/30 characters.`]);
    checks.push(/\d+%|free|off\b/i.test(`${f.headline} ${f.body}`) && !/until|ends|through|by\s/i.test(`${f.headline} ${f.body}`) ? ['fail', 'Offer terms', 'Mentions an offer without an end date.'] : ['pass', 'Offer terms', 'No offer without terms.']);
    if (f.channels.includes('tiktok') && f.format.includes('9:16')) checks.push(['warn', 'TikTok safe zone', 'Keep the CTA out of the bottom 96 px.']);
    checks.push(['pass', 'Brand', 'Brand rules are checked again by a reviewer.']);
    const a = assets.find((x) => x.id === f.assetId)!;
    const c: Creative = { id: newId('cr'), workspaceId: ws.id, assetId: f.assetId, name: f.name.trim(), format: f.format, placement: f.format.startsWith('Search') ? 'Search' : f.format.includes('9:16') ? 'Story' : 'Feed',
      art: a.color, artInk: ['#17121A', '#A83A52', '#0E7C86'].includes(a.color) ? '#FFFFFF' : '#17121A', headline: f.headline.trim(), body: f.body.trim(), cta: f.cta, channels: f.channels, byId: me.id, submitted: 'now', review: 'In review', checks };
    set((x) => ({ ...x, creatives: [c, ...x.creatives] }));
    log(`submitted “${c.name}” for review`, `/creatives?c=${c.id}`);
    toast('Submitted for review. Kato’s checks are on the card.');
    onClose(); navigate(`/creatives?c=${c.id}`);
  };
  return (
    <Dialog wide title="Upload a creative" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!valid} onClick={submit}>Submit for review</button></>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <label className="field"><span className="lbl">Name</span><input className="input" value={f.name} onChange={(e) => up('name', e.target.value)} placeholder="Octo Plush — gift wrap" /></label>
        <label className="field"><span className="lbl">Asset (what it promotes)</span><select className="input" value={f.assetId} onChange={(e) => up('assetId', e.target.value)}>{assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="field"><span className="lbl">Format</span><select className="input" value={f.format} onChange={(e) => up('format', e.target.value)}>{['Image 1:1', 'Image 4:5', 'Image 1.91:1', 'Story 9:16', 'Video 9:16', 'Video 16:9', 'Video 1:1', 'Carousel', 'Search text'].map((o) => <option key={o}>{o}</option>)}</select></label>
        <label className="field"><span className="lbl">File</span><input className="input" type="file" style={{ paddingTop: 8 }} onChange={(e) => up('file', e.target.files?.[0]?.name ?? '')} /></label>
        <label className="field"><span className="lbl">Headline</span><input className="input" value={f.headline} onChange={(e) => up('headline', e.target.value)} placeholder="Hug season is here" /></label>
        <label className="field"><span className="lbl">Call to action</span><select className="input" value={f.cta} onChange={(e) => up('cta', e.target.value)}>{['Shop now', 'Learn more', 'Install', 'Watch', 'Sign up', 'Get the pack'].map((o) => <option key={o}>{o}</option>)}</select></label>
      </div>
      <label className="field"><span className="lbl">Body text</span><textarea className="input" rows={2} value={f.body} onChange={(e) => up('body', e.target.value)} /></label>
      <div className="field"><span className="lbl">Channels</span><div className="row wrap" style={{ gap: 6 }}>
        {CHANNELS.filter((c) => c.connected).map((c) => <button key={c.id} className="btn sm" aria-pressed={f.channels.includes(c.id)} onClick={() => up('channels', f.channels.includes(c.id) ? f.channels.filter((x) => x !== c.id) : [...f.channels, c.id])}>{c.name}</button>)}
      </div></div>
      <p className="small muted" style={{ margin: 0 }}>Demo: the file name is kept, the file itself is not uploaded anywhere.</p>
    </Dialog>
  );
}
