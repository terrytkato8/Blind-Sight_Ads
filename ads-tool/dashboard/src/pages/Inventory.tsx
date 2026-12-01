import { useApp } from '../App';
import { api, type Row } from '../api';
import { Card, DataTable, Loading, StatusBadge, formatLabel, useAsync } from '../components/ui';

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button className="toggle btn btn-sm" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} style={{ border: 0, background: 'transparent' }}>
      <span className="switch" data-on={on} /> {on ? 'On' : 'Off'}
    </button>
  );
}

export function Inventory() {
  const { catalog } = useApp();
  const placements = useAsync(() => api<{ items: Row[] }>('/v1/placements?game_id=blind_sight'), []);
  const builds = useAsync(() => api<{ items: Row[] }>('/v1/games/blind_sight/builds'), []);
  const campaigns = useAsync(() => api<{ items: Row[] }>('/v1/campaigns'), []);
  const audit = useAsync(() => api<{ items: Row[] }>('/v1/audit-log'), []);
  const act = async (fn: () => Promise<unknown>, ...reloads: { reload: () => void }[]) => { await fn(); [...reloads, audit].forEach((r) => r.reload()); };

  return (
    <>
      <Card title="Builds" sub="Allowlist controls which builds may send events. The ads switch is the kill switch: off means no ad requests and house content only, within one config refresh (5 min).">
        {builds.data ? <DataTable rows={builds.data.items} columns={[
          { key: 'build_id', label: 'Build', render: (b) => <div><div className="cell-main">{b.build_id}</div><div className="cell-sub">v{b.version} · {b.platform} · {b.environment}</div></div> },
          { key: 'allowlisted', label: 'Allowlisted', render: (b) => <Switch label={`Allowlist ${b.build_id}`} on={b.allowlisted} onChange={(v) => act(() => api(`/v1/builds/${b.build_id}`, { method: 'PATCH', body: { allowlisted: v } }), builds)} /> },
          { key: 'ads_enabled', label: 'Ads enabled', render: (b) => <Switch label={`Ads on ${b.build_id}`} on={b.ads_enabled} onChange={(v) => act(() => api(`/v1/builds/${b.build_id}`, { method: 'PATCH', body: { ads_enabled: v } }), builds)} /> },
        ]} /> : <Loading error={builds.error} />}
      </Card>
      <Card title="Placements" sub="Created as drafts by the Unreal export commandlet on each build. Approve a draft to make it sellable.">
        {placements.data ? <DataTable rows={placements.data.items} initialSort={{ key: 'status', dir: 'asc' }} columns={[
          { key: 'placement_id', label: 'Placement', render: (p) => <div><div className="cell-main">{p.name}</div><div className="cell-sub">{p.placement_id}</div></div> },
          { key: 'level_id', label: 'Level', render: (p) => catalog.level(p.level_id)?.name ?? p.level_id },
          { key: 'ad_format', label: 'Format', render: (p) => formatLabel(p.ad_format) },
          { key: 'swappable', label: 'Creative', render: (p) => (p.swappable ? 'Served at runtime' : 'Baked into build') },
          { key: 'status', label: 'Status', render: (p) => <StatusBadge status={p.status} /> },
          { key: 'actions', label: '', render: (p) => p.status === 'draft'
              ? <button className="btn btn-sm btn-primary" onClick={() => act(() => api(`/v1/placements/${p.placement_id}`, { method: 'PATCH', body: { status: 'active' } }), placements)}>Approve</button>
              : p.status === 'active'
                ? <button className="btn btn-sm" onClick={() => act(() => api(`/v1/placements/${p.placement_id}`, { method: 'PATCH', body: { status: 'paused' } }), placements)}>Pause</button>
                : <button className="btn btn-sm" onClick={() => act(() => api(`/v1/placements/${p.placement_id}`, { method: 'PATCH', body: { status: 'active' } }), placements)}>Activate</button> },
        ]} /> : <Loading error={placements.error} />}
      </Card>
      <Card title="Campaigns">
        {campaigns.data ? <DataTable rows={campaigns.data.items} columns={[
          { key: 'name', label: 'Campaign', render: (c) => <div><div className="cell-main">{c.name}</div><div className="cell-sub">{catalog.advertiser(c.advertiser_id)?.name}</div></div> },
          { key: 'flight', label: 'Flight', render: (c) => `${c.start_at.slice(0, 10)} to ${c.end_at.slice(0, 10)}` },
          { key: 'status', label: 'Status', render: (c) => <StatusBadge status={c.status} /> },
          { key: 'actions', label: '', render: (c) => c.status === 'active'
              ? <button className="btn btn-sm" onClick={() => act(() => api(`/v1/campaigns/${c.campaign_id}/pause`, { method: 'POST', body: {} }), campaigns)}>Pause</button>
              : <button className="btn btn-sm" onClick={() => act(() => api(`/v1/campaigns/${c.campaign_id}/resume`, { method: 'POST', body: {} }), campaigns)}>Resume</button> },
        ]} /> : <Loading error={campaigns.error} />}
      </Card>
      <Card title="Audit log" sub="Every change to sold inventory, with who made it">
        {audit.data ? <DataTable rows={audit.data.items.slice(0, 15)} empty="No changes yet." columns={[
          { key: 'ts', label: 'When (UTC)', render: (a) => a.ts.replace('T', ' ').slice(0, 19) },
          { key: 'entity', label: 'What', render: (a) => `${a.entity} · ${a.entity_id}` },
          { key: 'action', label: 'Action' },
          { key: 'diff', label: 'Change', render: (a) => <code style={{ fontSize: 12 }}>{JSON.stringify(a.diff.after ?? a.diff).slice(0, 80)}</code> },
        ]} /> : <Loading error={audit.error} />}
      </Card>
    </>
  );
}
