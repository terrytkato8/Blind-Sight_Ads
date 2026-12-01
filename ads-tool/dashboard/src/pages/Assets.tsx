import { useMemo, useRef, useState } from 'react';
import { useApp } from '../App';
import { api, uploadFile, type Row } from '../api';
import { Card, DataTable, Loading, StatusBadge, formatLabel, useAsync } from '../components/ui';

const KIND_LABEL: Record<string, string> = { video: 'Video', image: 'Image', audio: 'Audio', '3d': '3D model', youtube: 'YouTube playlist', other: 'Other' };
const KIND_ICON: Record<string, string> = { video: '▶', image: '▣', audio: '♪', '3d': '◆', youtube: '▶', other: '•' };
/** Which placement formats a file kind can run on (the ad server's creative type check). */
const FORMATS_FOR: Record<string, string[]> = { video: ['tv'], youtube: ['tv'], audio: ['radio'], image: ['placement'], '3d': ['placement'] };
const MIME_BY_EXT: Record<string, string> = { glb: 'model/gltf-binary', mov: 'video/quicktime', mp4: 'video/mp4', webm: 'video/webm', ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

const bytes = (n?: number | null) => (n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const duration = (ms?: number | null) => (ms == null ? '' : `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}`);
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');

/** Reads width, height and duration in the browser before upload, so the library can show them without a transcoder. */
function probe(file: File, mime: string): Promise<{ width?: number; height?: number; duration_ms?: number }> {
  const url = URL.createObjectURL(file);
  const done = <T,>(v: T) => { URL.revokeObjectURL(url); return v; };
  return new Promise((resolve) => {
    if (mime.startsWith('image/')) {
      const img = new Image();
      img.onload = () => resolve(done({ width: img.naturalWidth, height: img.naturalHeight }));
      img.onerror = () => resolve(done({}));
      img.src = url;
    } else if (mime.startsWith('video/') || mime.startsWith('audio/')) {
      const el = document.createElement(mime.startsWith('video/') ? 'video' : 'audio') as HTMLVideoElement;
      el.preload = 'metadata';
      el.onloadedmetadata = () => resolve(done({ width: el.videoWidth || undefined, height: el.videoHeight || undefined, duration_ms: isFinite(el.duration) ? Math.round(el.duration * 1000) : undefined }));
      el.onerror = () => resolve(done({}));
      el.src = url;
    } else resolve(done({}));
  });
}

/** A label: colored dot + name. The name always carries the meaning; color only helps scanning. */
export function LabelChip({ name, color, count, active, onClick }: { name: string; color?: string; count?: number; active?: boolean; onClick?: () => void }) {
  const inner = <><span className="label-dot" aria-hidden />{name}{count != null && <span className="label-count">{count}</span>}</>;
  return onClick
    ? <button type="button" className="label-chip" data-color={color ?? 'gray'} aria-pressed={!!active} onClick={onClick}>{inner}</button>
    : <span className="label-chip" data-color={color ?? 'gray'}>{inner}</span>;
}

const groupLabels = (labels: Row[]) => {
  const g = new Map<string, Row[]>();
  for (const l of labels) g.set(l.group_name, [...(g.get(l.group_name) ?? []), l]);
  return [...g.entries()];
};

function RunState({ a }: { a: Row }) {
  if (a.run_state === 'live') return <span className="badge"><span style={{ color: 'var(--good)' }} aria-hidden>●</span>Live{a.live_until ? ` until ${day(a.live_until)}` : ''}</span>;
  if (a.run_state === 'scheduled') return <StatusBadge status="scheduled" />;
  if (a.run_state === 'ended') return <StatusBadge status="ended" />;
  if (a.run_state === 'paused') return <StatusBadge status="paused" />;
  if (a.run_state === 'unscheduled') return <span className="badge"><span aria-hidden>◌</span>In rotation, no schedule</span>;
  return <span className="badge"><span aria-hidden>○</span>Not used yet</span>;
}

function Preview({ a, large = false }: { a: Row; large?: boolean }) {
  const h = large ? 300 : 120;
  if (a.kind === 'image') return <img className="asset-media" src={a.url} alt="" style={{ height: h }} loading="lazy" />;
  if (a.kind === 'video') return <video className="asset-media" src={a.url} style={{ height: h }} controls={large} muted preload="metadata" playsInline />;
  if (a.kind === 'audio') return large ? <audio src={a.url} controls style={{ width: '100%' }} /> : <div className="asset-media asset-icon" style={{ height: h }}>♪</div>;
  if (a.kind === 'youtube' && large) return <iframe title={a.name} className="asset-media" style={{ height: h, border: 0 }} src={`https://www.youtube-nocookie.com/embed/videoseries?list=${a.youtube_playlist_id}`} allow="encrypted-media" />;
  return <div className="asset-media asset-icon" style={{ height: h }}>{KIND_ICON[a.kind]}<span>{KIND_LABEL[a.kind]}</span></div>;
}

export function Assets() {
  const { catalog, viewer } = useApp();
  const staff = viewer.role !== 'advertiser_viewer';
  const [folder, setFolder] = useState<string>('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  const [managing, setManaging] = useState(false);
  const folders = useAsync(() => api<{ items: Row[] }>('/v1/asset-folders'), []);
  const labels = useAsync(() => api<{ items: Row[]; colors: string[] }>('/v1/labels'), []);
  const labelColor = useMemo(() => new Map((labels.data?.items ?? []).map((l) => [String(l.name).toLowerCase(), l.color])), [labels.data]);
  const assets = useAsync(() => {
    const qs = new URLSearchParams({ ...(folder ? { folder_id: folder } : {}), ...(q ? { q } : {}), ...(kind ? { kind } : {}), status: showArchived ? 'archived' : 'active' });
    return api<{ items: Row[] }>(`/v1/assets?${qs}`);
  }, [folder, q, kind, showArchived]);
  const sel = assets.data?.items.find((a) => a.asset_id === selected);
  const has = (a: Row, n: string) => (a.tags ?? []).some((t: string) => t.toLowerCase() === n.toLowerCase());
  const shown = (assets.data?.items ?? []).filter((a) => labelFilter.every((n) => has(a, n)));

  const tree = useMemo(() => {
    const rows = folders.data?.items ?? [];
    const out: { f: Row; depth: number }[] = [];
    const walk = (parent: string | null, depth: number) => rows.filter((f) => (f.parent_id ?? null) === parent).forEach((f) => { out.push({ f, depth }); walk(f.folder_id, depth + 1); });
    walk(null, 0);
    return out;
  }, [folders.data]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label); setError(null);
    try { await fn(); assets.reload(); folders.reload(); labels.reload(); } catch (e: any) { setError(e.message); } finally { setBusy(null); }
  };

  const upload = (files: FileList | null) => files && run(`Uploading ${files.length} file${files.length > 1 ? 's' : ''}…`, async () => {
    const f = tree.find((t) => t.f.folder_id === folder)?.f;
    for (const file of Array.from(files)) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      const mime = file.type || MIME_BY_EXT[ext] || 'application/octet-stream';
      const meta = await probe(file, mime);
      const typed = file.type ? file : new File([file], file.name, { type: mime });
      await uploadFile('/v1/assets', typed, { name: file.name.replace(/\.[^.]+$/, ''), folder_id: f?.folder_id, ...meta });
    }
  });

  const newFolder = () => {
    const name = prompt(folder ? 'New subfolder name' : 'New folder name (an advertiser, a campaign, a season…)');
    if (name?.trim()) run('Creating folder…', () => api('/v1/asset-folders', { body: { name: name.trim(), parent_id: folder || null } }));
  };

  return (
    <div className="assets-layout">
      <Card title="Folders">
        <div className="folder-list" role="list">
          <button role="listitem" aria-current={folder === '' ? 'true' : undefined} onClick={() => setFolder('')}><span aria-hidden>▤</span>All files</button>
          {tree.map(({ f, depth }) => (
            <button role="listitem" key={f.folder_id} aria-current={folder === f.folder_id ? 'true' : undefined} onClick={() => setFolder(f.folder_id)} style={{ paddingLeft: 10 + depth * 16 }}>
              <span aria-hidden>{depth ? '└' : '▸'}</span>{f.name}<span className="muted folder-count">{f.asset_count || ''}</span>
            </button>
          ))}
        </div>
        {staff && <button className="btn btn-sm" style={{ marginTop: 10, width: '100%' }} onClick={newFolder}>+ New {folder ? 'subfolder' : 'folder'}</button>}
        <label className="toggle" style={{ marginTop: 12, fontSize: 12 }}><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>

        <div className="label-side">
          <div className="label-side-head"><h3 className="detail-h" style={{ margin: 0 }}>Labels</h3>
            {labelFilter.length > 0 && <button className="btn btn-sm" onClick={() => setLabelFilter([])}>Clear</button>}
          </div>
          {groupLabels(labels.data?.items ?? []).map(([group, ls]) => (
            <div key={group} className="label-group">
              <div className="label-group-name">{group}</div>
              <div className="label-wrap">
                {ls.map((l) => <LabelChip key={l.label_id} name={l.name} color={l.color} count={l.asset_count} active={labelFilter.includes(l.name)}
                  onClick={() => setLabelFilter((f) => (f.includes(l.name) ? f.filter((x) => x !== l.name) : [...f, l.name]))} />)}
              </div>
            </div>
          ))}
          {staff && <button className="btn btn-sm" style={{ marginTop: 10, width: '100%' }} onClick={() => setManaging((v) => !v)}>{managing ? 'Done managing labels' : 'Manage labels'}</button>}
        </div>
      </Card>

      <div style={{ minWidth: 0 }}>
        <div className="asset-toolbar">
          <div className="control" style={{ flex: 1, minWidth: 180 }}><label htmlFor="aq">Search</label><input id="aq" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, tag or note" style={{ width: '100%' }} /></div>
          <div className="control"><label htmlFor="ak">Type</label>
            <select id="ak" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All</option>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </div>
          {staff && <>
            <input ref={fileInput} type="file" multiple hidden accept="video/*,image/*,audio/*,.glb" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
            <button className="btn btn-primary" onClick={() => fileInput.current?.click()} disabled={!!busy}>Upload files</button>
            <button className="btn" onClick={() => setLinking((v) => !v)}>Add YouTube playlist</button>
          </>}
        </div>
        {managing && labels.data && <LabelManager labels={labels.data.items} colors={labels.data.colors} onChange={() => { labels.reload(); assets.reload(); }} />}
        {labelFilter.length > 0 && <div className="notice">Showing files labelled {labelFilter.map((n, i) => <span key={n}>{i ? ' and ' : ''}<b>{n}</b></span>)}.</div>}
        {linking && <LinkYouTube folder={folder} onDone={() => { setLinking(false); assets.reload(); folders.reload(); }} />}
        {busy && <div className="notice">{busy}</div>}
        {error && <div className="notice error">{error}</div>}

        {staff && <div className="dropzone" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}>
          Drop videos, images, audio or .glb models here to file them in <b>{tree.find((t) => t.f.folder_id === folder)?.f.name ?? 'All files'}</b>. Files are stored once by content hash; a duplicate is recognised and not stored twice.
        </div>}

        {assets.data ? (shown.length ? (
          <div className="asset-grid">
            {shown.map((a) => (
              <button key={a.asset_id} className="asset-card" aria-pressed={selected === a.asset_id} onClick={() => setSelected(a.asset_id === selected ? null : a.asset_id)}>
                <Preview a={a} />
                <div className="asset-name" title={a.name}>{a.name}</div>
                <div className="cell-sub">{KIND_LABEL[a.kind]}{a.width ? ` · ${a.width}×${a.height}` : ''}{a.duration_ms ? ` · ${duration(a.duration_ms)}` : ''}{a.bytes ? ` · ${bytes(a.bytes)}` : ''}</div>
                <div style={{ marginTop: 6 }}><RunState a={a} /></div>
                {(a.tags ?? []).length > 0 && <div className="label-wrap" style={{ marginTop: 8 }}>
                  {(a.tags as string[]).slice(0, 3).map((t) => <LabelChip key={t} name={t} color={labelColor.get(t.toLowerCase())} />)}
                  {a.tags.length > 3 && <span className="cell-sub">+{a.tags.length - 3}</span>}
                </div>}
              </button>
            ))}
          </div>
        ) : <div className="loading">No files here yet.</div>) : <Loading error={assets.error} />}
      </div>

      {sel && <AssetDetail key={sel.asset_id} a={sel} folders={tree.map((t) => t.f)} staff={staff} onChange={() => { assets.reload(); folders.reload(); labels.reload(); }} onClose={() => setSelected(null)} lineItems={catalog.line_items} labels={labels.data?.items ?? []} />}
    </div>
  );
}

function LinkYouTube({ folder, onDone }: { folder: string; onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card title="Add a YouTube playlist or channel" sub="Paste a playlist link (…?list=…), a playlist id, or a channel id (UC…). The TV streams it from YouTube; nothing is downloaded.">
      <form className="form-row" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { await api('/v1/assets:link', { body: { url, name: name || 'YouTube playlist', folder_id: folder || null } }); onDone(); } catch (x: any) { setErr(x.message); } }}>
        <div className="control" style={{ flex: 2 }}><label htmlFor="yu">Link</label><input id="yu" value={url} onChange={(e) => setUrl(e.target.value)} required style={{ width: '100%' }} /></div>
        <div className="control" style={{ flex: 1 }}><label htmlFor="yn">Name</label><input id="yn" value={name} onChange={(e) => setName(e.target.value)} style={{ width: '100%' }} /></div>
        <button className="btn btn-primary" type="submit">Add</button>
      </form>
      {err && <p className="error">{err}</p>}
    </Card>
  );
}

function AssetDetail({ a, folders, staff, lineItems, labels, onChange, onClose }: { a: Row; folders: Row[]; staff: boolean; lineItems: Row[]; labels: Row[]; onChange: () => void; onClose: () => void }) {
  const [form, setForm] = useState({ name: a.name, folder_id: a.folder_id ?? '', tags: [...(a.tags ?? [])] as string[], notes: a.notes ?? '' });
  const [newLabel, setNewLabel] = useState('');
  const toggleTag = (n: string) => setForm((f) => ({ ...f, tags: f.tags.some((t) => t.toLowerCase() === n.toLowerCase()) ? f.tags.filter((t) => t.toLowerCase() !== n.toLowerCase()) : [...f.tags, n] }));
  const colorOf = (n: string) => labels.find((l) => String(l.name).toLowerCase() === n.toLowerCase())?.color;
  const [li, setLi] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const schedules = useAsync(() => (a.creatives.length ? Promise.all(a.creatives.map((c: Row) => api<{ items: Row[] }>(`/v1/schedules?creative_id=${c.creative_id}`))).then((r) => r.flatMap((x) => x.items)) : Promise.resolve([])), [a.asset_id, a.schedule_count]);
  const formats = FORMATS_FOR[a.kind] ?? [];
  const eligibleLis = lineItems.filter((l) => formats.includes(l.ad_format));
  const save = async (body: Row, note: string) => { setMsg(null); try { await api(`/v1/assets/${a.asset_id}`, { method: 'PATCH', body }); setMsg(note); onChange(); } catch (e: any) { setMsg(e.message); } };

  return (
    <aside className="card asset-detail" aria-label="File details">
      <div className="card-head"><h2 className="card-title">{a.name}</h2><button className="btn btn-sm" onClick={onClose} aria-label="Close details">✕</button></div>
      <Preview a={a} large />
      <dl className="facts">
        <dt>Type</dt><dd>{KIND_LABEL[a.kind]} · {a.mime}</dd>
        {a.width && <><dt>Size</dt><dd>{a.width}×{a.height}{a.duration_ms ? ` · ${duration(a.duration_ms)}` : ''}</dd></>}
        {a.bytes && <><dt>File</dt><dd>{bytes(a.bytes)} · <a href={a.url} target="_blank" rel="noreferrer">open</a></dd></>}
        {a.sha256 && <><dt>SHA-256</dt><dd><code title={a.sha256}>{a.sha256.slice(0, 16)}…</code></dd></>}
        {a.source_url && <><dt>Source</dt><dd><a href={a.source_url} target="_blank" rel="noreferrer">YouTube playlist</a></dd></>}
        <dt>Filed</dt><dd>{day(a.uploaded_at)} by {a.uploaded_by ?? 'unknown'}</dd>
        <dt>Runs</dt><dd><RunState a={a} /></dd>
        {!staff && (a.tags ?? []).length > 0 && <><dt>Labels</dt><dd><div className="label-wrap">{(a.tags as string[]).map((t) => <LabelChip key={t} name={t} color={colorOf(t)} />)}</div></dd></>}
      </dl>
      {schedules.data && schedules.data.length > 0 && <RunTrack schedules={schedules.data} />}

      {staff && <form className="detail-form" onSubmit={(e) => { e.preventDefault(); save({ name: form.name, folder_id: form.folder_id || null, notes: form.notes, tags: form.tags }, 'Saved.'); }}>
        <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label>Folder<select value={form.folder_id} onChange={(e) => setForm({ ...form, folder_id: e.target.value })}><option value="">No folder</option>{folders.map((f) => <option key={f.folder_id} value={f.folder_id}>{f.name}</option>)}</select></label>
        <div className="label-picker">
          <span className="label-picker-title">Labels</span>
          {groupLabels(labels).map(([group, ls]) => (
            <div key={group} className="label-group">
              <div className="label-group-name">{group}</div>
              <div className="label-wrap">{ls.map((l) => <LabelChip key={l.label_id} name={l.name} color={l.color} active={form.tags.some((t) => t.toLowerCase() === String(l.name).toLowerCase())} onClick={() => toggleTag(l.name)} />)}</div>
            </div>
          ))}
          {form.tags.filter((t) => !colorOf(t)).length > 0 && <div className="label-wrap">{form.tags.filter((t) => !colorOf(t)).map((t) => <LabelChip key={t} name={t} active onClick={() => toggleTag(t)} />)}</div>}
          <div className="form-row" style={{ marginTop: 6 }}>
            <input aria-label="New label" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="New label" style={{ flex: 1, minWidth: 0 }}
              onKeyDown={(e) => { if (e.key === 'Enter' && newLabel.trim()) { e.preventDefault(); toggleTag(newLabel.trim()); setNewLabel(''); } }} />
            <button type="button" className="btn btn-sm" disabled={!newLabel.trim()} onClick={() => { toggleTag(newLabel.trim()); setNewLabel(''); }}>Add</button>
          </div>
        </div>
        <label>Notes<textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-sm btn-primary" type="submit">Save</button>
          <button className="btn btn-sm" type="button" onClick={() => save({ status: a.status === 'archived' ? 'active' : 'archived' }, a.status === 'archived' ? 'Restored.' : 'Archived. It stays on file, and running schedules are not stopped.')}>{a.status === 'archived' ? 'Restore' : 'Archive'}</button>
        </div>
      </form>}
      {msg && <p className="muted">{msg}</p>}

      <h3 className="detail-h">In the ad server</h3>
      {a.creatives.length ? a.creatives.map((c: Row) => <div key={c.creative_id} className="cell-sub">Creative: <b>{c.name}</b> · {c.review_status}</div>) : <p className="muted">Not a creative yet.</p>}
      {staff && formats.length > 0 && (
        <div className="form-row" style={{ marginTop: 8 }}>
          <div className="control" style={{ flex: 1, minWidth: 0 }}><label htmlFor="li">Line item</label>
            <select id="li" value={li} onChange={(e) => setLi(e.target.value)} style={{ maxWidth: 220 }}><option value="">Choose…</option>{eligibleLis.map((l) => <option key={l.line_item_id} value={l.line_item_id}>{l.name} ({formatLabel(l.ad_format)})</option>)}</select>
          </div>
          <button className="btn btn-sm" disabled={!li} onClick={async () => { try { await api(`/v1/assets/${a.asset_id}/creative`, { body: { line_item_id: li } }); setMsg('Added to the rotation. Give it a run schedule on the Schedule page.'); onChange(); } catch (e: any) { setMsg(e.message); } }}>Add to rotation</button>
        </div>
      )}

      <h3 className="detail-h">Run schedule</h3>
      {schedules.data ? (schedules.data.length ? schedules.data.map((s) => (
        <div key={s.schedule_id} className="sched-line">
          <StatusBadge status={s.state} /> <span>{day(s.start_at)} to {day(s.end_at)} · {s.days} days · weight {s.weight}</span>
          {s.placement_ids.length > 0 && <div className="cell-sub">On {s.placement_ids.join(', ')}</div>}
          {s.note && <div className="cell-sub">{s.note}</div>}
        </div>
      )) : <p className="muted">No schedule. {a.creatives.length ? 'It runs whenever its line item is in flight.' : ''}</p>) : <Loading error={schedules.error} />}
    </aside>
  );
}

const DAYMS = 86_400_000;
/** How long this file is booked to be in the game: first start to last end over its active schedules, with a progress bar. */
function RunTrack({ schedules }: { schedules: Row[] }) {
  const active = schedules.filter((s) => s.status !== 'paused');
  if (!active.length) return null;
  const start = Math.min(...active.map((s) => Date.parse(s.start_at))), end = Math.max(...active.map((s) => Date.parse(s.end_at)));
  const now = Date.now();
  const total = Math.max(1, Math.round((end - start) / DAYMS));
  const done = Math.min(1, Math.max(0, (now - start) / (end - start)));
  const text = now < start ? `Goes into the game in ${Math.ceil((start - now) / DAYMS)} days` : now >= end ? 'Run finished: removed from the game' : `${Math.ceil((end - now) / DAYMS)} of ${total} days left`;
  return (
    <div className="run-track">
      <div className="run-track-head"><b>In the game {day(new Date(start).toISOString())} to {day(new Date(end).toISOString())}</b><span>{total} days</span></div>
      <div className="progress" role="progressbar" aria-valuenow={Math.round(done * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Run progress"><div className="bar" style={{ width: `${done * 100}%` }} /></div>
      <div className="cell-sub">{text}. Starts and stops automatically on these dates.</div>
    </div>
  );
}

function LabelManager({ labels, colors, onChange }: { labels: Row[]; colors: string[]; onChange: () => void }) {
  const [draft, setDraft] = useState({ name: '', group_name: '', color: 'blue' });
  const [err, setErr] = useState<string | null>(null);
  const groups = [...new Set(labels.map((l) => l.group_name))];
  const call = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); onChange(); } catch (e: any) { setErr(e.message); } };
  return (
    <Card title="Manage labels" sub="Labels sort the library by campaign, content, format and review state. Renaming a label renames it on every file; deleting removes it from every file.">
      <form className="form-row" onSubmit={(e) => { e.preventDefault(); call(() => api('/v1/labels', { body: draft })).then(() => setDraft({ ...draft, name: '' })); }}>
        <div className="control" style={{ flex: 2 }}><label htmlFor="ln">New label</label><input id="ln" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required maxLength={40} style={{ width: '100%' }} /></div>
        <div className="control" style={{ flex: 1 }}><label htmlFor="lg">Group</label><input id="lg" list="label-groups" value={draft.group_name} onChange={(e) => setDraft({ ...draft, group_name: e.target.value })} placeholder="Campaign" style={{ width: '100%' }} /></div>
        <datalist id="label-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
        <div className="control"><label htmlFor="lc">Color</label><select id="lc" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value })}>{colors.map((c) => <option key={c}>{c}</option>)}</select></div>
        <button className="btn btn-primary" type="submit">Add label</button>
      </form>
      {err && <p className="error">{err}</p>}
      <DataTable rows={labels} initialSort={{ key: 'group_name', dir: 'asc' }} columns={[
        { key: 'name', label: 'Label', render: (l) => <LabelChip name={l.name} color={l.color} /> },
        { key: 'group_name', label: 'Group', render: (l) => <input aria-label={`Group of ${l.name}`} defaultValue={l.group_name} list="label-groups" onBlur={(e) => e.target.value !== l.group_name && call(() => api(`/v1/labels/${l.label_id}`, { method: 'PATCH', body: { group_name: e.target.value } }))} /> },
        { key: 'color', label: 'Color', render: (l) => <select aria-label={`Color of ${l.name}`} value={l.color} onChange={(e) => call(() => api(`/v1/labels/${l.label_id}`, { method: 'PATCH', body: { color: e.target.value } }))}>{colors.map((c) => <option key={c}>{c}</option>)}</select> },
        { key: 'asset_count', label: 'Files', num: true },
        { key: 'actions', label: '', render: (l) => <span style={{ display: 'inline-flex', gap: 6 }}>
          <button className="btn btn-sm" onClick={() => { const n = prompt('Rename label', l.name); if (n && n.trim() && n !== l.name) call(() => api(`/v1/labels/${l.label_id}`, { method: 'PATCH', body: { name: n.trim() } })); }}>Rename</button>
          <button className="btn btn-sm" onClick={() => { if (confirm(`Delete "${l.name}"? It is removed from ${l.asset_count} file(s).`)) call(() => api(`/v1/labels/${l.label_id}`, { method: 'DELETE' })); }}>Delete</button>
        </span> },
      ]} />
    </Card>
  );
}
