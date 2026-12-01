import { useMemo, useState, type ReactNode } from 'react';
import { CHANNELS } from '../data/seed';
import { cpa, ctr, roas } from '../data/metrics';
import type { ChannelId } from '../data/types';
import { compact, int, money, money2, pct, times } from '../lib/format';
import { rows as buildRows, rowsSheet, sumRows, workbook, type Level, type ReportRow } from '../lib/report';
import { setAdSetBudget, setCampaignBudget, useStore } from '../store';
import { ExportMenu } from './Share';
import { Badge, MenuButton, Squares, Switch, useIsMobile } from './ui';

const LEVELS: Level[] = ['Campaigns', 'Ad sets', 'Ads', 'Assets', 'Channels'];
type SortKey = 'name' | 'budget' | 'pace' | 'spend' | 'impr' | 'ctr' | 'conv' | 'cpa' | 'roas';
const val = (r: ReportRow, k: SortKey): number | string | null => k === 'name' ? r.name : k === 'budget' ? r.budget ?? null : k === 'pace' ? r.pace ?? null
  : k === 'ctr' ? ctr(r.t) : k === 'cpa' ? cpa(r.t) : k === 'roas' ? roas(r.t) : r.t[k];

export interface TableProps {
  level: Level; onLevel?: (l: Level) => void; assetId?: string; channel?: ChannelId; campaignId?: string;
  status?: string; onStatus?: (s: string) => void; onChannel?: (c?: ChannelId) => void; onAsset?: (a?: string) => void;
  group?: 'none' | 'asset' | 'channel'; onGroup?: (g: 'none' | 'asset' | 'channel') => void;
  search?: string; levels?: Level[]; title: string; actions?: ReactNode; bare?: boolean;
}

export function CampaignTable(p: TableProps) {
  const { s, set, ws, range, toast, log } = useStore();
  const mobile = useIsMobile();
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'spend', dir: -1 });
  const [editing, setEditing] = useState<string | null>(null);
  const filter = { workspaceId: ws.id, assetId: p.assetId, channel: p.channel, campaignId: p.campaignId, status: p.status, search: p.search };
  const data = useMemo(() => {
    const rs = buildRows(s, p.level, range.range, filter);
    return [...rs].sort((a, b) => { const x = val(a, sort.k), y = val(b, sort.k); if (x == null) return 1; if (y == null) return -1; return (typeof x === 'number' ? x - (y as number) : String(x).localeCompare(String(y))) * sort.dir; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, p.level, range, p.assetId, p.channel, p.campaignId, p.status, p.search, sort]);
  const tot = sumRows(data);
  const canGroup = p.level !== 'Assets' && p.level !== 'Channels';
  const group = canGroup ? p.group ?? 'none' : 'none';
  const groups: [string, ReportRow[]][] = group === 'none' ? [['', data]] : [...data.reduce((m, r) => {
    const k = group === 'asset' ? (s.assets.find((a) => a.id === r.assetId)?.name ?? 'No asset') : (CHANNELS.find((c) => c.id === r.channel)?.name ?? 'Other');
    m.set(k, [...(m.get(k) ?? []), r]); return m;
  }, new Map<string, ReportRow[]>())];

  const flip = (r: ReportRow, on: boolean) => {
    const apply = (v: boolean) => set((st) => r.level === 'Campaigns' ? { ...st, campaigns: st.campaigns.map((c) => (c.id === r.id ? { ...c, on: v } : c)) }
      : r.level === 'Ad sets' ? { ...st, adsets: st.adsets.map((a) => (a.id === r.id ? { ...a, on: v } : a)) }
        : { ...st, ads: st.ads.map((a) => (a.id === r.id ? { ...a, on: v } : a)) });
    apply(on);
    log(`${on ? 'turned on' : 'paused'} ${r.level === 'Campaigns' ? '' : r.level === 'Ad sets' ? 'ad set ' : 'ad '}“${r.name}”`, r.campaignId ? `/campaigns/${r.campaignId}` : undefined);
    toast(`${r.name} ${on ? 'is delivering again' : 'is paused'}.`, () => apply(!on));
  };
  const saveBudget = (r: ReportRow, v: number) => {
    if (!(v > 0)) return;
    set((st) => (r.level === 'Campaigns' ? setCampaignBudget(st, r.id, v) : setAdSetBudget(st, r.id, v)));
    log(`changed the daily budget of “${r.name}” to ${money(v)}`, r.campaignId ? `/campaigns/${r.campaignId}` : undefined);
    toast(`${r.name}: daily budget ${money(v)}.`);
  };

  const label = p.level === 'Ad sets' ? 'Ad set' : p.level === 'Ads' ? 'Ad' : p.level === 'Assets' ? 'Asset' : p.level === 'Channels' ? 'Channel' : 'Campaign';
  const switchable = p.level === 'Campaigns' || p.level === 'Ad sets' || p.level === 'Ads';
  const hasStatus = switchable;
  const hasBudget = p.level !== 'Ads';
  const link = (r: ReportRow) => r.level === 'Assets' ? `#/assets/${r.id}` : r.level === 'Channels' ? undefined : r.level === 'Ads' ? `#/creatives?c=${s.ads.find((a) => a.id === r.id)?.creativeId}` : `#/campaigns/${r.campaignId}`;
  const th = (k: SortKey, text: string, left = false) => (
    <th className={left ? 'l' : ''} aria-sort={sort.k === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => setSort({ k, dir: sort.k === k ? (sort.dir === 1 ? -1 : 1) : (k === 'name' ? 1 : -1) })}>{text}{sort.k === k ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</button>
    </th>
  );
  const sheets = () => {
    const wbk = workbook(s, range.range, filter, p.title);
    const main = rowsSheet(p.level, data);
    return [main, ...wbk.filter((x) => x.name !== p.level)];
  };

  const toolbar = (
    <div className="row wrap" style={{ gap: 8, padding: p.bare ? 0 : '8px 0' }}>
      {p.onStatus && <MenuButton className="btn sm" label={`Status: ${p.status || 'Any'}`}>{(close) => ['', 'Active', 'Needs attention', 'Learning', 'Paused', 'Scheduled', 'Draft'].map((st) => <button key={st} role="menuitemradio" aria-checked={p.status === st} onClick={() => { p.onStatus!(st); close(); }}>{st || 'Any'}</button>)}</MenuButton>}
      {p.onChannel && <MenuButton className="btn sm" label={`Channel: ${CHANNELS.find((c) => c.id === p.channel)?.name ?? 'All'}`}>{(close) => [undefined, ...CHANNELS.filter((c) => c.connected).map((c) => c.id)].map((id) => <button key={id ?? 'all'} role="menuitemradio" aria-checked={p.channel === id} onClick={() => { p.onChannel!(id); close(); }}>{CHANNELS.find((c) => c.id === id)?.name ?? 'All channels'}</button>)}</MenuButton>}
      {p.onAsset && <MenuButton className="btn sm" label={`Asset: ${s.assets.find((a) => a.id === p.assetId)?.name ?? 'All'}`}>{(close) => [undefined, ...s.assets.filter((a) => a.workspaceId === ws.id).map((a) => a.id)].map((id) => <button key={id ?? 'all'} role="menuitemradio" aria-checked={p.assetId === id} onClick={() => { p.onAsset!(id); close(); }}>{s.assets.find((a) => a.id === id)?.name ?? 'All assets'}</button>)}</MenuButton>}
      {p.onGroup && canGroup && <MenuButton className="btn sm" label={`Group: ${group === 'none' ? 'None' : group === 'asset' ? 'Asset' : 'Channel'}`}>{(close) => (['none', 'asset', 'channel'] as const).map((g) => <button key={g} role="menuitemradio" aria-checked={group === g} onClick={() => { p.onGroup!(g); close(); }}>{g === 'none' ? 'No grouping' : g === 'asset' ? 'By asset' : 'By channel'}</button>)}</MenuButton>}
      {p.actions}
      <ExportMenu title={p.title} sheets={sheets} link={`/campaigns?level=${encodeURIComponent(p.level)}`} />
    </div>
  );

  const tabs = (
    <div role="tablist" aria-label="Level" className="tabs" style={{ overflowX: 'auto' }}>
      {(p.levels ?? LEVELS).map((l) => <button key={l} className="tab" role="tab" aria-selected={p.level === l} onClick={() => p.onLevel?.(l)}>{l}</button>)}
    </div>
  );

  if (mobile) return (
    <div className="stack" style={{ gap: 8 }}>
      {p.onLevel && tabs}
      {toolbar}
      {data.length === 0 && <p className="muted">Nothing matches these filters.</p>}
      {data.map((r) => (
        <a key={r.key} href={link(r)} className="card" style={{ padding: 14, gap: 10, textDecoration: 'none', color: 'var(--ink)' }}>
          <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
            <div className="grow"><div style={{ fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.name}</div><div className="cell-sub">{r.sub}</div></div>
            {r.status && <Badge status={r.status} short />}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 8 }}>
            {([['Spend', money(r.t.spend)], ['Conv.', int(r.t.conv)], ['ROAS', times(roas(r.t))]] as const).map(([k, v]) => <span key={k} style={{ display: 'flex', flexDirection: 'column' }}><span style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)' }}>{k}</span><span className="num" style={{ fontSize: 14, fontWeight: 600 }}>{v}</span></span>)}
          </div>
          {r.pace != null && <span className="row" style={{ gap: 2 }}>{Array.from({ length: 20 }, (_, i) => <span key={i} style={{ flex: 1, height: 6, background: i < Math.round(r.pace! / 5) ? (r.pace! >= 100 ? 'var(--amber)' : 'var(--teal)') : 'var(--line)' }} />)}</span>}
        </a>
      ))}
    </div>
  );

  return (
    <div className="stack" style={{ gap: 0 }}>
      <div className="row wrap" style={{ gap: 24, padding: p.bare ? '0 0 8px' : '4px 20px 0', borderBottom: '1px solid var(--line)' }}>
        {p.onLevel ? tabs : <span />}
        <div className="ml-auto">{toolbar}</div>
      </div>
      <div className="table-wrap">
        <table className="data" style={{ minWidth: 1020 }}>
          <thead><tr>
            {switchable && <th className="l" style={{ width: 52 }}><span className="sr">Delivery</span></th>}
            {th('name', label, true)}
            {hasStatus && <th className="l">Status</th>}
            {hasBudget && th('budget', p.level === 'Assets' ? 'Active budget / day' : 'Budget / day')}
            {(p.level === 'Campaigns' || p.level === 'Ad sets') && th('pace', 'Pacing', true)}
            {th('spend', 'Spend')}{th('impr', 'Impr.')}{th('ctr', 'CTR')}{th('conv', 'Conv.')}{th('cpa', 'CPA')}{th('roas', 'ROAS')}
          </tr></thead>
          <tbody>
            {data.length === 0 && <tr><td colSpan={12} className="l muted" style={{ padding: 24 }}>Nothing matches these filters.</td></tr>}
            {groups.map(([g, rs]) => {
              const sub = sumRows(rs);
              return [
                g ? <tr key={`g-${g}`} className="group"><td colSpan={switchable ? 2 : 1}>{g}</td>{hasStatus && <td />}{hasBudget && <td />}{(p.level === 'Campaigns' || p.level === 'Ad sets') && <td />}
                  <td className="num" style={{ textAlign: 'right' }}>{money(sub.t.spend)}</td><td className="num" style={{ textAlign: 'right' }}>{compact(sub.t.impr)}</td><td className="num" style={{ textAlign: 'right' }}>{pct(ctr(sub.t))}</td>
                  <td className="num" style={{ textAlign: 'right' }}>{int(sub.t.conv)}</td><td className="num" style={{ textAlign: 'right' }}>{money2(cpa(sub.t))}</td><td className="num" style={{ textAlign: 'right' }}>{times(roas(sub.t))}</td></tr> : null,
                ...rs.map((r) => {
                  const href = link(r);
                  return (
                    <tr key={r.key}>
                      {switchable && <td className="l"><Switch on={!!r.on} label={`Delivery for ${r.name}`} onChange={(v) => flip(r, v)} /></td>}
                      <td className="l" style={{ maxWidth: 340, whiteSpace: 'normal' }}>
                        {href ? <a className="cell-main" href={href}>{r.name}</a> : <button className="cell-main" style={{ border: 0, background: 'none', padding: 0 }} onClick={() => p.onChannel?.(r.channel)}>{r.name}</button>}
                        <span className="cell-sub">{r.sub}{r.level === 'Campaigns' && <> · <span className="num">{r.id}</span></>}</span>
                      </td>
                      {hasStatus && <td className="l">{r.status && <Badge status={r.status} />}</td>}
                      {hasBudget && <td className="num">
                        {(r.level === 'Campaigns' || r.level === 'Ad sets') && editing === r.key ? (
                          <input className="input num" autoFocus defaultValue={r.budget} aria-label={`Daily budget for ${r.name}`} style={{ width: 96, height: 32, textAlign: 'right' }}
                            onBlur={(e) => { setEditing(null); const v = Number(e.target.value.replace(/[^0-9.]/g, '')); if (v !== r.budget) saveBudget(r, v); }}
                            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(null); }} />
                        ) : (r.level === 'Campaigns' || r.level === 'Ad sets') ? (
                          <button className="editable num" style={{ border: 0, background: 'none', padding: '2px 4px', font: 'inherit' }} title="Click to change the daily budget" onClick={() => setEditing(r.key)}>{money(r.budget)}</button>
                        ) : money(r.budget)}
                      </td>}
                      {(p.level === 'Campaigns' || p.level === 'Ad sets') && <td className="l"><Squares value={r.on ? r.pace ?? 0 : 0} /><span className="num" style={{ marginLeft: 8, fontSize: 12, color: 'var(--muted)' }}>{r.on && r.pace ? `${r.pace}%` : '—'}</span></td>}
                      <td className="num">{money(r.t.spend)}</td><td className="num">{compact(r.t.impr)}</td><td className="num">{pct(ctr(r.t))}</td>
                      <td className="num">{int(r.t.conv)}</td><td className="num">{money2(cpa(r.t))}</td><td className="num" style={{ fontWeight: 600 }}>{times(roas(r.t))}</td>
                    </tr>
                  );
                }),
              ];
            })}
            {data.length > 0 && (
              <tr className="total">
                {switchable && <td />}<td className="l">Total · {data.length} {label.toLowerCase()}{data.length === 1 ? '' : 's'}</td>{hasStatus && <td />}
                {hasBudget && <td className="num">{money(data.reduce((t, r) => t + (r.on === false ? 0 : r.budget ?? 0), 0))}</td>}
                {(p.level === 'Campaigns' || p.level === 'Ad sets') && <td />}
                <td className="num">{money(tot.t.spend)}</td><td className="num">{compact(tot.t.impr)}</td><td className="num">{pct(ctr(tot.t))}</td>
                <td className="num">{int(tot.t.conv)}</td><td className="num">{money2(cpa(tot.t))}</td><td className="num">{times(roas(tot.t))}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
