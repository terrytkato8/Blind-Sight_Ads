import { useState } from 'react';
import { METRICS, dayIso, newId } from '../data/seed';
import { FULL, daily, ctr } from '../data/metrics';
import type { ProofItem, ReportSchedule, SheetData } from '../data/types';
import { ago, compact } from '../lib/format';
import { downloadXlsx } from '../lib/export';
import { useRoute, navigate } from '../lib/router';
import { rows as buildRows, rowsSheet } from '../lib/report';
import { accountOf, audit, notify, sendEmail, visibleAccounts } from '../ops';
import { useStore, type State } from '../store';
import { CreativeArt } from '../components/creative';
import { Dialog, Empty, Switch } from '../components/ui';

const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export function proofSheet(s: State, items: ProofItem[]): SheetData {
  return { name: 'Proof of play', formats: ['text', 'text', 'text', 'text', 'text', 'text', 'text', 'pct', 'int'], rows: [
    ['Captured (UTC)', 'Campaign', 'Creative', 'Type', 'Level', 'Placement', 'Session · build', 'Viewable share', 'Seconds in view'],
    ...items.map((p) => [new Date(p.at).toISOString().replace('T', ' ').slice(0, 16), s.campaigns.find((c) => c.id === p.campaignId)?.name ?? '', s.creatives.find((c) => c.id === p.creativeId)?.name ?? '', p.kind, p.level, p.placement, `${p.session} · ${p.build}`, p.viewable, p.seconds]),
  ] };
}
/** The report a schedule sends: campaigns, ad sets, ads, daily delivery, and proof of play when asked for. */
export function reportSheets(s: State, r: ReportSchedule): SheetData[] {
  const f = { workspaceId: s.workspaceId };
  const pick = <T extends { campaignId?: string }>(rs: T[]) => rs.filter((x) => r.campaignIds.includes(x.campaignId ?? ''));
  const ids = s.adsets.filter((a) => r.campaignIds.includes(a.campaignId)).map((a) => a.id);
  const days = daily(METRICS, ids, FULL);
  const sheets: SheetData[] = [
    { name: 'Daily', formats: ['text', 'int', 'int', 'pct', 'money'], rows: [['Date', 'Impressions', 'Interactions', 'Interaction rate', 'Spend'], ...days.map((t, i) => [dayIso(i), Math.round(t.impr), Math.round(t.clicks), ctr(t), Math.round(t.spend * 100) / 100])] },
    rowsSheet('Campaigns', pick(buildRows(s, 'Campaigns', FULL, f))), rowsSheet('Ad sets', pick(buildRows(s, 'Ad sets', FULL, f))), rowsSheet('Ads', pick(buildRows(s, 'Ads', FULL, f))),
  ];
  if (r.includeProof) sheets.push(proofSheet(s, s.proof.filter((p) => r.campaignIds.includes(p.campaignId))));
  return sheets;
}
export function sendReport(s: State, id: string): State {
  const r = s.schedules.find((x) => x.id === id)!;
  const acc = accountOf(s, r.accountId)!;
  const sheets = reportSheets(s, r);
  let st = sendEmail(s, r.recipients, `${r.name} — ${acc.name}`, `Your ${r.frequency.toLowerCase()} report from Kato.8 Ads is attached (${sheets.map((x) => x.name).join(', ')}).${r.includeProof ? ' Proof-of-play screenshots and clips are in the client portal under Reports.' : ''}`, 'report', { name: `${r.name}.${r.format}`, sheets });
  st = { ...st, schedules: st.schedules.map((x) => (x.id === id ? { ...x, lastSent: Date.now(), nextSend: addDays(x.nextSend, x.frequency === 'Weekly' ? 7 : 30) } : x)) };
  st = notify(st, s.members.filter((m) => m.accountId === acc.id).map((m) => m.id), 'report', `New report: ${r.name}`, '/insights?tab=sent');
  return audit(st, 'Sent scheduled report', `${r.name} to ${r.recipients.join(', ')}`, acc.id);
}

export function ReportsPage() {
  const { s, set, me, toast } = useStore();
  const { query } = useRoute();
  const tab = query.get('tab') ?? 'schedules';
  const accs = visibleAccounts(s, me);
  const ids = accs.map((a) => a.id);
  const schedules = s.schedules.filter((r) => ids.includes(r.accountId));
  const [editing, setEditing] = useState<ReportSchedule | 'new' | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const sent = s.emails.filter((e) => e.kind === 'report' && (!me.accountId || e.to.some((t) => s.members.find((m) => m.email === t)?.accountId === me.accountId || accountOf(s, me.accountId)?.billingEmail === t)));
  return (
    <div className="page" style={{ maxWidth: 1600 }}>
      <div className="page-head"><div><p className="eyebrow">Emailed to advertisers on a schedule, with proof of play</p><h1 className="h1">Insights & reports</h1></div>
        {!me.accountId && tab === 'schedules' && <button className="btn primary" onClick={() => setEditing('new')}>+ Schedule a report</button>}</div>
      <div role="tablist" className="tabs" style={{ borderBottom: '1px solid var(--line)' }}>
        {([['schedules', 'Scheduled reports'], ['proof', 'Proof of play'], ['sent', 'Sent']] as const).map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => navigate(`/insights${k === 'schedules' ? '' : `?tab=${k}`}`)}>{l}</button>)}
      </div>
      {tab === 'schedules' && (schedules.length === 0 ? <Empty title="No scheduled reports" /> : (
        <section className="card flush"><div className="table-wrap"><table className="data" style={{ minWidth: 860 }}>
          <thead><tr><th className="l">Active</th><th className="l">Report</th><th className="l">Recipients</th><th className="l">Schedule</th><th className="l">Next send</th><th className="l">Last sent</th><th /></tr></thead>
          <tbody>{schedules.map((r) => (
            <tr key={r.id}>
              <td className="l">{!me.accountId && <Switch on={r.active} label={`${r.name} active`} onChange={(v) => set((x) => audit({ ...x, schedules: x.schedules.map((y) => (y.id === r.id ? { ...y, active: v } : y)) }, v ? 'Resumed report' : 'Paused report', r.name, r.accountId))} />}</td>
              <td className="l" style={{ whiteSpace: 'normal' }}><span className="cell-main">{r.name}</span><span className="cell-sub">{accountOf(s, r.accountId)?.name} · {r.campaignIds.map((id) => s.campaigns.find((c) => c.id === id)?.name).join(', ')} · .{r.format}{r.includeProof ? ' · with proof of play' : ''}</span></td>
              <td className="l small" style={{ whiteSpace: 'normal' }}>{r.recipients.join(', ')}</td>
              <td className="l">{r.frequency} · {r.day}</td><td className="l num">{r.active ? r.nextSend : 'Paused'}</td><td className="l">{r.lastSent ? ago(r.lastSent) : '—'}</td>
              <td><button className="btn sm" onClick={() => setPreview(r.id)}>Preview</button>{!me.accountId && <><button className="btn sm" onClick={() => setEditing(r)}>Edit</button><button className="btn sm primary" onClick={() => { set((x) => sendReport(x, r.id)); toast(`Emailed to ${r.recipients.length} recipient(s). See Admin → Email outbox.`); }}>Send now</button></>}</td>
            </tr>
          ))}</tbody></table></div></section>
      ))}
      {tab === 'proof' && <ProofOfPlay accountIds={ids} />}
      {tab === 'sent' && (
        <section className="card">
          {sent.length === 0 && <p className="muted" style={{ margin: 0 }}>No reports sent yet.</p>}
          <ul className="feed">{sent.map((e) => <li key={e.id}><span className="tag">Email</span><span className="grow"><b>{e.subject}</b><br /><span className="cell-sub">To {e.to.join(', ')} · {ago(e.at)}</span></span>{e.attachment && <button className="btn sm" onClick={() => downloadXlsx(e.attachment!.sheets, e.attachment!.name.replace(/\.\w+$/, ''))}>{e.attachment.name}</button>}</li>)}</ul>
        </section>
      )}
      {editing && <ScheduleDialog r={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {preview && (() => { const r = s.schedules.find((x) => x.id === preview)!; const sh = reportSheets(s, r); return (
        <Dialog wide title={`Preview · ${r.name}`} onClose={() => setPreview(null)} footer={<button className="btn primary" onClick={() => downloadXlsx(sh, r.name)}>Download .xlsx</button>}>
          <p className="small muted" style={{ margin: 0 }}>To {r.recipients.join(', ')} · sheets: {sh.map((x) => `${x.name} (${x.rows.length - 1} rows)`).join(', ')}</p>
          <div className="table-wrap"><table className="data"><tbody>{sh[1].rows.slice(0, 8).map((row, i) => <tr key={i}>{row.slice(0, 8).map((v, j) => <td key={j} className={j < 3 ? 'l' : ''} style={{ fontWeight: i === 0 ? 700 : 400 }}>{typeof v === 'number' ? (Math.abs(v) < 1 && v !== 0 ? `${(v * 100).toFixed(2)}%` : compact(v)) : v}</td>)}</tr>)}</tbody></table></div>
        </Dialog>
      ); })()}
    </div>
  );
}

function ScheduleDialog({ r, onClose }: { r?: ReportSchedule; onClose: () => void }) {
  const { s, set, toast } = useStore();
  const advs = s.accounts.filter((a) => a.kind === 'advertiser');
  const [f, setF] = useState<ReportSchedule>(r ?? { id: newId('rs'), accountId: advs[0].id, name: '', recipients: [], frequency: 'Weekly', day: 'Monday', nextSend: '2026-12-07', format: 'xlsx', includeProof: true, campaignIds: [], active: true });
  const camps = s.campaigns.filter((c) => c.accountId === f.accountId);
  const contacts = [...s.members.filter((m) => m.accountId === f.accountId).map((m) => m.email), accountOf(s, f.accountId)?.billingEmail ?? ''];
  const [rcp, setRcp] = useState(f.recipients.join(', ') || contacts[0] || '');
  const up = (p: Partial<ReportSchedule>) => setF((x) => ({ ...x, ...p }));
  const emails = rcp.split(/[,\s]+/).filter((e) => /.+@.+\..+/.test(e));
  return (
    <Dialog title={r ? 'Edit scheduled report' : 'Schedule a report'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.name.trim() || !emails.length || !f.campaignIds.length} onClick={() => {
      const next = { ...f, recipients: emails, name: f.name.trim() };
      set((x) => audit({ ...x, schedules: r ? x.schedules.map((y) => (y.id === r.id ? next : y)) : [...x.schedules, next] }, r ? 'Edited report schedule' : 'Scheduled report', `${next.name} → ${emails.join(', ')}`, f.accountId));
      toast(r ? 'Saved.' : `Scheduled. First send ${f.nextSend}.`); onClose(); }}>Save</button></>}>
      <div className="row wrap" style={{ gap: 12 }}>
        <label className="field grow"><span className="lbl">Advertiser</span><select className="input" value={f.accountId} onChange={(e) => { up({ accountId: e.target.value, campaignIds: [] }); setRcp(s.members.find((m) => m.accountId === e.target.value)?.email ?? ''); }} disabled={!!r}>{advs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="field grow"><span className="lbl">Report name</span><input className="input" value={f.name} onChange={(e) => up({ name: e.target.value })} placeholder="Weekly delivery" /></label>
      </div>
      <div className="field"><span className="lbl">Campaigns</span><div className="row wrap" style={{ gap: 6 }}>{camps.length === 0 ? <span className="small muted">This account has no campaigns yet.</span> : camps.map((c) => <button key={c.id} className="btn sm" aria-pressed={f.campaignIds.includes(c.id)} onClick={() => up({ campaignIds: f.campaignIds.includes(c.id) ? f.campaignIds.filter((x) => x !== c.id) : [...f.campaignIds, c.id] })}>{c.name}</button>)}</div></div>
      <label className="field"><span className="lbl">Recipients (comma separated)</span><input className="input" value={rcp} onChange={(e) => setRcp(e.target.value)} /><span className="cell-sub">Contacts: {contacts.filter(Boolean).join(', ')}</span></label>
      <div className="row wrap" style={{ gap: 12 }}>
        <label className="field"><span className="lbl">Every</span><select className="input" value={f.frequency} onChange={(e) => up({ frequency: e.target.value as any, day: e.target.value === 'Weekly' ? 'Monday' : '1st' })}><option>Weekly</option><option>Monthly</option></select></label>
        <label className="field"><span className="lbl">On</span><select className="input" value={f.day} onChange={(e) => up({ day: e.target.value })}>{(f.frequency === 'Weekly' ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'] : ['1st', '15th', 'Last day']).map((d) => <option key={d}>{d}</option>)}</select></label>
        <label className="field"><span className="lbl">First send</span><input className="input" type="date" value={f.nextSend} onChange={(e) => up({ nextSend: e.target.value })} /></label>
        <label className="field"><span className="lbl">Format</span><select className="input" value={f.format} onChange={(e) => up({ format: e.target.value as any })}><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV</option></select></label>
      </div>
      <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.includeProof} onChange={(e) => up({ includeProof: e.target.checked })} style={{ width: 18, height: 18, accentColor: '#E57890' }} />Include proof of play (screenshots and clips log)</label>
    </Dialog>
  );
}

// ── proof of play ──
function ProofOfPlay({ accountIds }: { accountIds: string[] }) {
  const { s, me } = useStore();
  const [camp, setCamp] = useState('');
  const [open, setOpen] = useState<ProofItem | null>(null);
  const items = s.proof.filter((p) => (!me.accountId || accountIds.includes(p.accountId)) && (!camp || p.campaignId === camp)).sort((a, b) => b.at - a.at);
  const camps = [...new Set(s.proof.filter((p) => !me.accountId || accountIds.includes(p.accountId)).map((p) => p.campaignId))];
  return (
    <div className="stack">
      <div className="row wrap" style={{ gap: 8 }}>
        <select className="input" style={{ height: 36 }} value={camp} onChange={(e) => setCamp(e.target.value)} aria-label="Campaign"><option value="">All campaigns</option>{camps.map((id) => <option key={id} value={id}>{s.campaigns.find((c) => c.id === id)?.name}</option>)}</select>
        <span className="small muted" style={{ flex: '1 1 280px' }}>Captured by the game client from real sessions: screenshots when an impression qualifies as viewable, and short clips for TV spots.</span>
        <button className="btn" onClick={() => downloadXlsx([proofSheet(s, items)], 'proof-of-play')}>Download log (.xlsx)</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(280px, 100%), 1fr))', gap: 14 }}>
        {items.map((p) => <button key={p.id} className="card" style={{ padding: 0, gap: 0, overflow: 'hidden', textAlign: 'left' }} onClick={() => setOpen(p)}><ProofShot p={p} /><ProofMeta p={p} /></button>)}
      </div>
      {items.length === 0 && <Empty title="No proof yet">Captures appear once a campaign starts delivering.</Empty>}
      {open && <Dialog wide title={`${open.kind === 'clip' ? 'Clip' : 'Screenshot'} · ${s.campaigns.find((c) => c.id === open.campaignId)?.name}`} onClose={() => setOpen(null)}><ProofShot p={open} big /><ProofMeta p={open} /></Dialog>}
    </div>
  );
}
function ProofMeta({ p }: { p: ProofItem }) {
  const { s } = useStore();
  return <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
    <b style={{ fontSize: 13 }}>{s.creatives.find((c) => c.id === p.creativeId)?.name}</b>
    <span className="cell-sub">{p.level} · {p.placement} · {Math.round(p.viewable * 100)}% {p.placement === 'Radio' ? 'audible' : 'viewable'} · {p.seconds}s</span>
    <span className="cell-sub num">{new Date(p.at).toISOString().replace('T', ' ').slice(0, 16)} UTC · {p.session} · {p.build}</span>
  </div>;
}
/** A capture: the clip itself, or the placement as the player saw it with the capture stamp. */
function ProofShot({ p, big }: { p: ProofItem; big?: boolean }) {
  const { s } = useStore();
  const c = s.creatives.find((x) => x.id === p.creativeId);
  if (!c) return null;
  const stamp = <div className="game-hud num" style={{ color: 'rgba(255,255,255,.8)' }}>● REC · {new Date(p.at).toISOString().slice(0, 16).replace('T', ' ')} · {p.level.toUpperCase()} · {p.session}</div>;
  if (p.kind === 'clip' && p.media) return <div className="game" style={{ aspectRatio: '16 / 9' }}><video src={p.media} poster={c.thumb} controls={big} autoPlay={big} muted loop playsInline style={{ position: 'absolute', left: '50%', top: '50%', height: '86%', transform: 'translate(-50%, -50%)', borderRadius: 4 }} />{stamp}</div>;
  return (
    <div className="game" style={{ filter: 'saturate(.9)' }}>
      <div className="game-floor" />
      {p.placement === 'Lobby TV' && <div className="game-tv" style={{ transform: 'translate(-50%, -50%) perspective(900px) rotateY(-16deg)' }}><div className="game-screen"><CreativeArt c={c} play={false} /></div></div>}
      {p.placement === 'Bar shelf' && <><div className="game-shelf" style={{ top: '38%' }} /><div className="game-shelf" style={{ top: '70%' }} />{[20, 72].map((l) => <div key={l} className="game-bottle plain" style={{ left: `${l}%` }} />)}<div className="game-bottle" style={{ left: '46%' }}><div className="game-label"><CreativeArt c={c} /></div></div></>}
      {p.placement === 'Radio' && <div className="game-radio" style={{ transform: 'translate(-50%, -50%)' }}><div className="game-radio-dial"><span className="num">Now playing · {c.name}</span></div><div className="row" style={{ gap: 3, height: 30, alignItems: 'flex-end' }}>{Array.from({ length: 24 }, (_, i) => <span key={i} style={{ flex: 1, height: `${20 + 70 * Math.abs(Math.sin(i * 1.7 + p.seconds))}%`, background: 'var(--pink)' }} />)}</div></div>}
      {stamp}
      <div className="game-gate" style={{ background: 'rgba(23,18,26,.75)', color: '#fff' }}>{Math.round(p.viewable * 100)}% {p.placement === 'Radio' ? 'audible' : 'in view'} · {p.seconds}s</div>
    </div>
  );
}
