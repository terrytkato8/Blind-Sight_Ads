import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CHANNELS, DAYS, MONTH_DAYS, METRICS, dayLabel, defaultWidgets, newId } from '../data/seed';
import { METRIC_DEFS, cpa, ctr, daily, delta, metricDef, roas, totals, type MetricId, type Totals } from '../data/metrics';
import type { View, Widget, WidgetType } from '../data/types';
import { ago, compact, int, money, money2, moneyK, pct, times } from '../lib/format';
import { navigate, useRoute } from '../lib/router';
import { rows as buildRows, workbook } from '../lib/report';
import {
  canEditView, currentView, displayStatus, homeViewId, inWs, memberName, reaches, saveView, setAdSetBudget, updateWidgets, useStore, viewKey, viewsFor,
} from '../store';
import { CampaignTable } from '../components/CampaignTable';
import { ExportMenu, ShareButton, ShareDialog } from '../components/Share';
import { Avatar, Delta, Dialog, EditableText, Empty, Legend, MenuButton, Octo, Spark, StepChart, useIsMobile } from '../components/ui';
import type { Level } from '../lib/report';

const fmtMetric = (id: MetricId, v: number | null) =>
  id === 'spend' || id === 'rev' ? money(v) : id === 'cpa' ? money2(v) : id === 'ctr' ? pct(v) : id === 'roas' ? times(v) : compact(v);
const dayVal = (id: MetricId, t: Totals) => metricDef(id).value(t) ?? 0;

const GALLERY: { type: WidgetType; title: string; desc: string; span: number; config?: Record<string, any> }[] = [
  { type: 'kpis', title: 'Key metrics', desc: 'Scorecards with sparklines. Click one to plot it on the chart.', span: 12, config: { metrics: ['spend', 'conv', 'cpa', 'roas'] } },
  { type: 'chart', title: 'Daily performance', desc: 'The stepped daily chart of the plotted metrics against October.', span: 8, config: { metrics: ['spend', 'conv'] } },
  { type: 'notes', title: 'Ink notes', desc: 'Kato’s recommendations, each with one action.', span: 4 },
  { type: 'channels', title: 'Channel mix', desc: 'Share of spend and ROAS per connected arm.', span: 6 },
  { type: 'budget', title: 'Monthly budget', desc: 'Pacing squares for the month, with the projection.', span: 6 },
  { type: 'assets', title: 'By asset', desc: 'Spend, conversions and ROAS for each thing you promote.', span: 6 },
  { type: 'table', title: 'Campaigns', desc: 'The campaign table with Campaigns / Ad sets / Ads tabs and delivery switches.', span: 12, config: { level: 'Campaigns' } },
  { type: 'note', title: 'Note', desc: 'Free text for the team: priorities, dates, reminders.', span: 4, config: { text: '' } },
  { type: 'activity', title: 'Team activity', desc: 'What teammates changed and shared lately.', span: 4 },
];

export function Overview() {
  const st = useStore();
  const { s, set, me, ws, range, toast } = st;
  const mobile = useIsMobile();
  const view = currentView(s);
  const views = viewsFor(s, me);
  const homeId = homeViewId(s);
  const allViews = views.some((v) => v.id === homeId) ? views : [view.id === homeId ? view : { ...view, id: homeId, name: 'My overview', ownerId: me.id, widgets: defaultWidgets() }, ...views];
  const editable = canEditView(s, view, me);
  const owner = view.ownerId !== me.id ? s.members.find((m) => m.id === view.ownerId) : undefined;
  const shareRole = owner ? s.shares.find((x) => x.kind === 'view' && x.itemId === view.id && reaches(x, me))?.role : undefined;
  const [customize, setCustomize] = useState(false);
  const [gallery, setGallery] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [resizing, setResizing] = useState<{ id: string; span: number } | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  // A shared link (#/overview?view=…) opens that view when this person can see it.
  const { query } = useRoute();
  const linked = query.get('view');
  useEffect(() => {
    if (linked && linked !== view.id && views.some((v) => v.id === linked)) set((x) => ({ ...x, currentView: { ...x.currentView, [viewKey(x)]: linked } }));
    if (linked) navigate('/overview');
  }, [linked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Totals for this workspace and range, shared by every widget.
  const adsetIds = s.adsets.filter((a) => s.campaigns.some((c) => c.id === a.campaignId && c.workspaceId === ws.id)).map((a) => a.id);
  const cur = totals(METRICS, adsetIds, range.range), prev = totals(METRICS, adsetIds, range.range, 'prev');
  const days = daily(METRICS, adsetIds, range.range), prevDays = daily(METRICS, adsetIds, range.range, 'prev');
  const labels = days.map((_, i) => dayLabel(range.range.from + i));
  const chartW = view.widgets.find((w) => w.type === 'chart');
  const plotted: MetricId[] = chartW?.config?.metrics ?? ['spend', 'conv'];
  const activeCamps = inWs(s.campaigns, ws.id).filter((c) => displayStatus(c) !== 'Paused' && c.status !== 'Draft').length;

  const ensureHome = (fn: (v: View) => View) => set((x) => saveView(x, fn(currentView(x))));
  const setWidgets = (fn: (w: Widget[]) => Widget[]) => { if (editable) set((x) => updateWidgets(x, fn)); };
  const patch = (id: string, p: Partial<Widget> | ((w: Widget) => Partial<Widget>)) => setWidgets((ws_) => ws_.map((w) => (w.id === id ? { ...w, ...(typeof p === 'function' ? p(w) : p) } : w)));
  const remove = (w: Widget) => {
    const before = view.widgets;
    setWidgets((l) => l.filter((x) => x.id !== w.id));
    toast(`Removed “${w.title}”.`, () => set((x) => updateWidgets(x, () => before)));
  };
  const move = (from: string, to: string) => setWidgets((l) => { const a = [...l]; const i = a.findIndex((w) => w.id === from), j = a.findIndex((w) => w.id === to); if (i < 0 || j < 0) return l; const [it] = a.splice(i, 1); a.splice(j, 0, it); return a; });
  const shift = (id: string, d: -1 | 1) => setWidgets((l) => { const i = l.findIndex((w) => w.id === id), j = i + d; if (j < 0 || j >= l.length) return l; const a = [...l]; [a[i], a[j]] = [a[j], a[i]]; return a; });
  const togglePlot = (m: MetricId) => {
    if (!editable) return;
    setWidgets((l) => {
      const has = l.some((w) => w.type === 'chart');
      const base = has ? l : [...l, { id: newId('w'), type: 'chart' as const, title: 'Daily performance', span: 8, config: { metrics: [] } }];
      return base.map((w) => w.type !== 'chart' ? w : { ...w, config: { ...w.config, metrics: (w.config?.metrics ?? ['spend', 'conv']).includes(m) ? (w.config?.metrics ?? []).filter((x: string) => x !== m) : [...(w.config?.metrics ?? ['spend', 'conv']), m] } });
    });
  };
  const switchView = (id: string) => set((x) => ({ ...x, currentView: { ...x.currentView, [viewKey(x)]: id } }));
  const newView = (from?: View) => {
    const v: View = { id: newId('v'), name: from ? `${from.name} (copy)` : 'New view', ownerId: me.id, workspaceId: ws.id, widgets: from ? from.widgets.map((w) => ({ ...w, id: newId('w') })) : defaultWidgets(), updatedAt: Date.now() };
    set((x) => ({ ...saveView(x, v), currentView: { ...x.currentView, [viewKey(x)]: v.id } }));
    toast(from ? `Copied “${from.name}”. This copy is yours to change.` : 'New view added. Rename it by clicking its title.');
  };
  const deleteView = () => {
    if (view.id === homeId || view.ownerId !== me.id) return;
    set((x) => ({ ...x, views: x.views.filter((v) => v.id !== view.id), shares: x.shares.filter((sh) => !(sh.kind === 'view' && sh.itemId === view.id)), currentView: { ...x.currentView, [viewKey(x)]: homeId } }));
    toast(`Deleted “${view.name}”.`);
  };

  // ── pointer resize: drag the right edge; snaps to the 12-column grid ──
  const startResize = (e: React.PointerEvent, w: Widget) => {
    e.preventDefault();
    const board = boardRef.current!; const colW = (board.clientWidth + 16) / 12; const x0 = e.clientX; const s0 = w.span;
    let cur_ = s0;
    const onMove = (ev: PointerEvent) => { cur_ = Math.max(3, Math.min(12, Math.round(s0 + (ev.clientX - x0) / colW))); setResizing({ id: w.id, span: cur_ }); };
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); setResizing(null); if (cur_ !== s0) patch(w.id, { span: cur_ }); };
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
  };

  const title = (w: Widget, cls = 'h2', style?: React.CSSProperties) =>
    <EditableText value={w.title} label="Widget title" className={cls} style={style} disabled={!editable} onSave={(t) => patch(w.id, { title: t || w.title })} />;

  const body = (w: Widget): ReactNode => {
    switch (w.type) {
      case 'kpis': return <KpisWidget w={w} title={title(w)} editable={editable} cur={cur} prev={prev} days={days} plotted={plotted} onPlot={togglePlot} setMetrics={(m) => patch(w.id, (x) => ({ config: { ...x.config, metrics: m } }))} />;
      case 'chart': return (
        <section className="card">
          <div className="card-head">{title(w)}
            <Legend items={[...(w.config?.metrics ?? plotted).map((m: MetricId) => ({ label: metricDef(m).label, color: metricDef(m).color })), { label: 'October', color: '#B5A8AE', dashed: true }]} /></div>
          {(w.config?.metrics ?? plotted).length ? (
            <StepChart labels={labels} ariaLabel={`Stepped daily chart of ${(w.config?.metrics ?? plotted).join(', ')}, ${range.short}`}
              ghost={prevDays.map((t) => dayVal((w.config?.metrics ?? plotted)[0], t))}
              series={(w.config?.metrics ?? plotted).map((m: MetricId) => ({ label: metricDef(m).label, color: metricDef(m).color, soft: metricDef(m).soft, vals: days.map((t) => dayVal(m, t)), fmt: (v: number) => fmtMetric(m, v) }))} />
          ) : <p className="muted" style={{ margin: 0 }}>Click a key metric to plot it here.</p>}
        </section>
      );
      case 'notes': return <NotesWidget title={title(w, 'pixel', { fontSize: 18, fontWeight: 600 })} />;
      case 'channels': return <ChannelsWidget title={title(w)} />;
      case 'budget': return <BudgetWidget title={title(w)} editable={editable} />;
      case 'assets': return <AssetsWidget title={title(w)} />;
      case 'table': return (
        <section className="card flush">
          <div style={{ padding: '16px 20px 0' }} className="row">{title(w)}{w.config?.asset && <span className="tag">{s.assets.find((a) => a.id === w.config!.asset)?.name}</span>}</div>
          <CampaignTable title={w.title} level={(w.config?.level as Level) ?? 'Campaigns'} assetId={w.config?.asset} group={w.config?.group}
            onLevel={(l) => editable ? patch(w.id, (x) => ({ config: { ...x.config, level: l } })) : undefined}
            onAsset={editable ? (a) => patch(w.id, (x) => ({ config: { ...x.config, asset: a } })) : undefined}
            onGroup={editable ? (g) => patch(w.id, (x) => ({ config: { ...x.config, group: g } })) : undefined} />
        </section>
      );
      case 'note': return (
        <section className="card" style={{ background: '#FFFBEA', borderColor: '#F3E3A8' }}>
          {title(w)}
          <EditableText multiline value={w.config?.text ?? ''} label="Note text" disabled={!editable} style={{ fontSize: 14, lineHeight: '21px', whiteSpace: 'pre-wrap', display: 'block', minHeight: 40 }}
            onSave={(t) => patch(w.id, (x) => ({ config: { ...x.config, text: t } }))} />
          <span className="cell-sub">Visible to everyone this view is shared with.</span>
        </section>
      );
      case 'activity': return <ActivityWidget title={title(w)} />;
      default: return <section className="card">{title(w)}<p className="muted">This widget is not available.</p></section>;
    }
  };

  const frame = (w: Widget, i: number) => {
    const span = resizing?.id === w.id ? resizing.span : w.span;
    return (
      <div key={w.id} className="wgt" style={{ gridColumn: `span ${span}` }} data-dragging={drag === w.id || undefined} data-drop={over === w.id && drag !== w.id ? 'true' : undefined}
        onDragOver={(e) => { if (drag && drag !== w.id) { e.preventDefault(); setOver(w.id); } }}
        onDragLeave={() => setOver((o) => (o === w.id ? null : o))}
        onDrop={(e) => { e.preventDefault(); if (drag && drag !== w.id) move(drag, w.id); setDrag(null); setOver(null); }}>
        {editable && (
          <div className="wgt-bar" role="toolbar" aria-label={`${w.title} tools`}>
            <button className="grip hide-m" draggable aria-label={`Drag to move ${w.title}`} title="Drag to move"
              onDragStart={(e) => { setDrag(w.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', w.id); const el = (e.currentTarget as HTMLElement).closest('.wgt') as HTMLElement; if (el) e.dataTransfer.setDragImage(el, 24, 16); }}
              onDragEnd={() => { setDrag(null); setOver(null); }}>⋮⋮</button>
            <button aria-label={`Move ${w.title} earlier`} title="Move earlier" disabled={i === 0} onClick={() => shift(w.id, -1)}>{mobile ? '↑' : '←'}</button>
            <button aria-label={`Move ${w.title} later`} title="Move later" disabled={i === view.widgets.length - 1} onClick={() => shift(w.id, 1)}>{mobile ? '↓' : '→'}</button>
            <span className="hide-m">
              <MenuButton className="" ariaLabel={`Width of ${w.title}`} label={<span style={{ fontSize: 12 }}>{w.span === 12 ? 'Full' : `${w.span}/12`}</span>}>
                {(close) => [[3, 'Quarter'], [4, 'Third'], [6, 'Half'], [8, 'Two thirds'], [12, 'Full width']].map(([n, l]) => <button key={n} role="menuitemradio" aria-checked={w.span === n} onClick={() => { patch(w.id, { span: n as number }); close(); }}>{l}<span className="cell-sub">{n} of 12 columns</span></button>)}
              </MenuButton>
            </span>
            <button aria-label={`Duplicate ${w.title}`} title="Duplicate" onClick={() => setWidgets((l) => { const a = [...l]; a.splice(i + 1, 0, { ...w, id: newId('w'), title: `${w.title} (copy)` }); return a; })}>⧉</button>
            <button aria-label={`Remove ${w.title}`} title="Remove" onClick={() => remove(w)}>✕</button>
          </div>
        )}
        {body(w)}
        {editable && <div className="resize" role="separator" aria-orientation="vertical" aria-label={`Resize ${w.title}`} title="Drag to resize" onPointerDown={(e) => startResize(e, w)} />}
        {resizing?.id === w.id && <span className="span-tip">{resizing.span}/12</span>}
      </div>
    );
  };

  return (
    <div className="page">
      {mobile && <MobileHero cur={cur} prev={prev} days={days} />}
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <p className="eyebrow">{ws.kind === 'personal' ? 'Personal workspace' : 'All channels'} · {activeCamps} active campaign{activeCamps === 1 ? '' : 's'}</p>
          <h1 className="h1"><EditableText value={view.name} label="View name" disabled={!editable} onSave={(n) => ensureHome((v) => ({ ...v, name: n || v.name }))} /></h1>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {editable && <button className="btn" aria-pressed={customize} onClick={() => setCustomize((c) => !c)}>{customize ? 'Done' : 'Customize'}</button>}
          <ExportMenu title={view.name} link={`/overview?view=${view.id}`} sheets={() => workbook(s, range.range, { workspaceId: ws.id }, view.name)} />
          {view.ownerId === me.id ? <button className="btn" onClick={() => { if (view.id === homeId && !s.views.some((v) => v.id === homeId)) set((x) => saveView(x, view)); setSharing(true); }}>Share view</button> : null}
        </div>
      </div>

      <div className="view-tabs" role="group" aria-label="Views">
        {allViews.map((v) => (
          <button key={v.id} className="view-tab" aria-pressed={v.id === view.id} onClick={() => switchView(v.id)}>
            {v.ownerId !== me.id && <Avatar sm m={s.members.find((m) => m.id === v.ownerId)} />}{v.name}
          </button>
        ))}
        <MenuButton className="view-tab" ariaLabel="View options" label="+ View">
          {(close) => <>
            <button role="menuitem" onClick={() => { newView(); close(); }}>New view<span className="cell-sub">Starts from the default widgets.</span></button>
            <button role="menuitem" onClick={() => { newView(view); close(); }}>Duplicate “{view.name}”<span className="cell-sub">Your own copy to change freely.</span></button>
            {view.ownerId === me.id && view.id !== homeId && <><div className="menu-sep" /><button role="menuitem" onClick={() => { deleteView(); close(); }} style={{ color: 'var(--negative)' }}>Delete this view</button></>}
            {view.id === homeId && <><div className="menu-sep" /><button role="menuitem" onClick={() => { const before = view.widgets; setWidgets(() => defaultWidgets()); toast('Overview reset to the default widgets.', () => set((x) => updateWidgets(x, () => before))); close(); }}>Reset my overview</button></>}
          </>}
        </MenuButton>
      </div>

      {owner && (
        <div className="card" style={{ padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10, background: 'var(--blush)', borderColor: 'var(--blush)' }}>
          <Avatar sm m={owner} />
          <span className="grow" style={{ fontSize: 13 }}><b>{owner.name}</b> shared this view with you · {editable ? 'you can edit it, and changes show for everyone it’s shared with' : 'view only'}.{shareRole === 'comment' ? ' You can comment.' : ''}</span>
          {!editable && <button className="btn sm" onClick={() => newView(view)}>Make my own copy</button>}
          <ShareButton className="btn sm" spec={{ kind: 'view', itemId: view.id, title: view.name, link: `/overview?view=${view.id}` }} />
        </div>
      )}
      {editable && !owner && view.widgets.length > 0 && !mobile && (
        <p className="small muted" style={{ margin: '-12px 0 0' }}>Everything here is editable in place: drag a widget by ⋮⋮, drag its right edge to resize, click any title or number with a dotted outline to change it.</p>
      )}

      {view.widgets.length === 0 ? (
        <Empty title="An empty board" action={editable ? <button className="btn primary" onClick={() => setGallery(true)}>+ Add widget</button> : undefined}>Add the widgets you want to see, then drag them into place.</Empty>
      ) : (
        <div ref={boardRef} className={`board${customize ? ' editing' : ''}`}>
          {view.widgets.map(frame)}
          {editable && <button className="add-tile" onClick={() => setGallery(true)}>+ Add widget</button>}
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>Sample data. {range.label} compared with {`Oct ${range.range.from + 1}–${range.range.to + 1}`}.</p>

      {gallery && (
        <Dialog wide title="Add a widget" onClose={() => setGallery(false)}>
          <div className="gallery">
            {GALLERY.map((g) => (
              <button key={g.type} onClick={() => { setWidgets((l) => [...l, { id: newId('w'), type: g.type, title: g.title, span: g.span, config: g.config ? { ...g.config } : undefined }]); setGallery(false); toast(`Added “${g.title}”. Drag it where you want it.`); }}>
                <span style={{ fontWeight: 700 }}>{g.title}</span><span className="cell-sub">{g.desc}</span>
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {sharing && <ShareDialog spec={{ kind: 'view', itemId: view.id, title: view.name, link: `/overview?view=${view.id}`, file: () => ({ name: `${view.name}.xlsx`, sheets: workbook(s, range.range, { workspaceId: ws.id }, view.name) }) }} onClose={() => setSharing(false)} />}
    </div>
  );
}

// ── widgets ──

function KpisWidget({ w, title, editable, cur, prev, days, plotted, onPlot, setMetrics }: {
  w: Widget; title: ReactNode; editable: boolean; cur: Totals; prev: Totals; days: Totals[]; plotted: MetricId[]; onPlot: (m: MetricId) => void; setMetrics: (m: MetricId[]) => void;
}) {
  const metrics: MetricId[] = w.config?.metrics ?? ['spend', 'impr', 'clicks', 'ctr', 'conv', 'cpa', 'roas'];
  const [drag, setDrag] = useState<MetricId | null>(null);
  const missing = METRIC_DEFS.filter((d) => !metrics.includes(d.id));
  const mobile = useIsMobile();
  return (
    <section aria-label="Key metrics" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="row" style={{ minHeight: 24 }}><span style={{ fontSize: 13, fontWeight: 600, color: 'var(--muted)' }}>{title}</span><span className="small muted hide-m">· click a card to plot it{editable ? ', drag to reorder' : ''}</span>
        {editable && missing.length > 0 && <span className="ml-auto"><MenuButton className="btn sm" ariaLabel="Add a metric" label="+ Metric">{(close) => missing.map((d) => <button key={d.id} role="menuitem" onClick={() => { setMetrics([...metrics, d.id]); close(); }}>{d.label}</button>)}</MenuButton></span>}</div>
      <div className="kpi-row" style={mobile ? { gridTemplateColumns: 'repeat(2, minmax(0,1fr))' } : undefined}>
        {metrics.map((id) => {
          const d = metricDef(id), on = plotted.includes(id), v = d.value(cur), pv = d.value(prev);
          const dv = id === 'ctr' ? (v != null && pv != null ? v - pv : null) : id === 'roas' ? (v != null && pv != null ? v - pv : null) : delta(v, pv);
          const deltaText = id === 'ctr' ? (dv == null ? '—' : `${dv >= 0 ? '+' : '−'}${Math.abs(dv * 100).toFixed(2)} pt`) : id === 'roas' ? (dv == null ? '—' : `${dv >= 0 ? '+' : '−'}${Math.abs(dv).toFixed(2)}`) : null;
          const good = dv == null || d.goodWhenUp == null ? 'flat' : (dv >= 0) === d.goodWhenUp ? 'good' : 'bad';
          return (
            <div key={id} style={{ position: 'relative', display: 'flex' }}
              onDragOver={(e) => { if (drag && drag !== id) e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); if (drag && drag !== id) { const a = metrics.filter((m) => m !== drag); a.splice(a.indexOf(id), 0, drag); setMetrics(a); } setDrag(null); }}>
              <button className="kpi" aria-pressed={on} draggable={editable} onDragStart={(e) => { setDrag(id); e.dataTransfer.setData('text/plain', id); e.stopPropagation(); }} onDragEnd={() => setDrag(null)}
                onClick={() => onPlot(id)} style={{ flex: 1, borderColor: on ? d.color : undefined, boxShadow: `inset 0 4px 0 ${on ? d.color : 'transparent'}`, opacity: drag === id ? 0.5 : 1 }}>
                <span className="row" style={{ justifyContent: 'space-between', fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>{d.label}<span style={{ width: 10, height: 10, background: on ? d.color : 'transparent', border: `2px solid ${d.color}` }} /></span>
                <span className="num kpi-v" style={{ fontSize: 22, lineHeight: '28px', fontWeight: 600 }}>{fmtMetric(id, v)}</span>
                <span className="num small" style={{ fontWeight: 600 }}>{deltaText != null ? <span className={good}>{deltaText}</span> : <Delta v={dv} goodWhenUp={d.goodWhenUp} />} <span style={{ fontFamily: 'var(--f-ui)', fontWeight: 500, color: 'var(--muted)' }}>vs Oct</span></span>
                <Spark vals={days.map((t) => dayVal(id, t))} color={d.color} />
              </button>
              {editable && metrics.length > 1 && <button className="kpi-x" aria-label={`Remove ${d.label}`} title={`Remove ${d.label}`} onClick={() => setMetrics(metrics.filter((m) => m !== id))}
                style={{ position: 'absolute', top: -8, right: -8, width: 20, height: 20, borderRadius: 2, border: 0, background: 'var(--ink)', color: '#fff', fontSize: 11, display: 'none' }}>✕</button>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function NotesWidget({ title }: { title: ReactNode }) {
  const { s, set, ws, toast, log } = useStore();
  const notes = s.notes.filter((n) => n.workspaceId === ws.id && !s.dismissed.includes(n.id));
  const act = (n: (typeof notes)[number]) => {
    const a = n.action;
    if (a.kind === 'route') { navigate(a.to); return; }
    if (a.kind === 'budget') {
      const before = s.adsets.find((x) => x.id === a.adSetId)?.dailyBudget ?? 0;
      set((x) => ({ ...setAdSetBudget(x, a.adSetId, a.value), dismissed: [...x.dismissed, n.id] }));
      log(`applied Kato’s note: ${a.label.replace('Apply ', '')} on ${s.campaigns.find((c) => c.id === s.adsets.find((x) => x.id === a.adSetId)?.campaignId)?.name}`);
      toast(`${a.label.replace('Apply', 'Applied')}.`, () => set((x) => ({ ...setAdSetBudget(x, a.adSetId, before), dismissed: x.dismissed.filter((d) => d !== n.id) })));
    }
    if (a.kind === 'resume') {
      set((x) => ({ ...x, campaigns: x.campaigns.map((c) => (c.id === a.campaignId ? { ...c, on: true } : c)), dismissed: [...x.dismissed, n.id] }));
      log(`resumed ${s.campaigns.find((c) => c.id === a.campaignId)?.name}`, `/campaigns/${a.campaignId}`);
      toast('Resumed.', () => set((x) => ({ ...x, campaigns: x.campaigns.map((c) => (c.id === a.campaignId ? { ...c, on: false } : c)), dismissed: x.dismissed.filter((d) => d !== n.id) })));
    }
  };
  return (
    <section className="card ink" style={{ gap: 14 }}>
      <div className="row" style={{ gap: 10 }}><Octo w={22} h={24} />{title}<span className="num ml-auto small" style={{ color: 'var(--on-ink)' }}>{notes.length} new</span></div>
      {notes.length === 0 && <p style={{ margin: 0, color: 'var(--on-ink)', fontSize: 13 }}>All caught up. Kato will leave a note when something needs you.</p>}
      {notes.map((n) => (
        <article key={n.id} className="ink-note">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}><h3 style={{ margin: 0, fontSize: 14, lineHeight: '20px', fontWeight: 600 }}>{n.title}</h3><span className="impact">{n.impact}</span></div>
          <p style={{ margin: 0, fontSize: 13, lineHeight: '19px', color: 'var(--on-ink)' }}>{n.body}</p>
          <div className="row"><button className="ink-btn" onClick={() => act(n)}>{n.action.label}</button>
            <button className="ink-btn ghost" onClick={() => { set((x) => ({ ...x, dismissed: [...x.dismissed, n.id] })); toast('Note dismissed.', () => set((x) => ({ ...x, dismissed: x.dismissed.filter((d) => d !== n.id) }))); }}>Dismiss</button></div>
        </article>
      ))}
    </section>
  );
}

function ChannelsWidget({ title }: { title: ReactNode }) {
  const { s, ws, range } = useStore();
  const rs = buildRows(s, 'Channels', range.range, { workspaceId: ws.id }).filter((r) => r.t.spend > 0).sort((a, b) => b.t.spend - a.t.spend);
  const total = rs.reduce((t, r) => t + r.t.spend, 0) || 1;
  return (
    <section className="card">
      <div className="card-head">{title}<span className="card-sub">Share of spend · ROAS</span></div>
      {rs.map((r) => (
        <a key={r.id} href={`#/campaigns?channel=${r.id}`} style={{ display: 'grid', gridTemplateColumns: '110px minmax(0,1fr) 64px 52px', gap: 12, alignItems: 'center', fontSize: 13, color: 'var(--ink)', textDecoration: 'none' }} title={`${r.name}: ${Math.round((r.t.spend / total) * 100)}% of spend`}>
          <span style={{ fontWeight: 500 }}>{r.name}</span>
          <span style={{ height: 12, background: 'var(--blush)' }}><span style={{ display: 'block', height: 12, width: `${(r.t.spend / total) * 100}%`, background: 'var(--pink)' }} /></span>
          <span className="num" style={{ textAlign: 'right' }}>{moneyK(r.t.spend)}</span>
          <span className="num" style={{ textAlign: 'right', fontWeight: 600 }}>{times(roas(r.t))}</span>
        </a>
      ))}
      {rs.length === 0 && <p className="muted" style={{ margin: 0 }}>No spend yet in this workspace.</p>}
    </section>
  );
}

function BudgetWidget({ title, editable }: { title: ReactNode; editable: boolean }) {
  const { s, set, ws, toast, log } = useStore();
  const ids = s.adsets.filter((a) => s.campaigns.some((c) => c.id === a.campaignId && c.workspaceId === ws.id)).map((a) => a.id);
  const spent = totals(METRICS, ids, { from: 0, to: DAYS - 1 }).spend;
  const projected = (spent / DAYS) * MONTH_DAYS;
  const share = spent / ws.monthlyBudget, elapsed = DAYS / MONTH_DAYS;
  const status = projected > ws.monthlyBudget * 1.03 ? ['Over pace', 'var(--negative)'] : projected < ws.monthlyBudget * 0.85 ? ['Under pace', 'var(--amber)'] : ['On pace', 'var(--positive)'];
  const filled = Math.min(MONTH_DAYS, Math.round(share * MONTH_DAYS));
  return (
    <section className="card">
      <div className="card-head">{title}<span style={{ fontSize: 12, fontWeight: 600, color: status[1] }}>{status[0]}</span></div>
      <div className="row" style={{ alignItems: 'baseline' }}>
        <span className="num" style={{ fontSize: 28, fontWeight: 600 }}>{money(spent)}</span>
        <span className="num" style={{ fontSize: 14, color: 'var(--muted)' }}>of <EditableText value={money(ws.monthlyBudget)} label="Monthly budget" disabled={!editable} className="num"
          onSave={(v) => { const n = Number(v.replace(/[^0-9.]/g, '')); if (n > 0) { set((x) => ({ ...x, workspaces: x.workspaces.map((w) => (w.id === ws.id ? { ...w, monthlyBudget: Math.round(n) } : w)) })); log(`set the November budget to ${money(n)}`); toast(`November budget: ${money(n)}.`); } }} /></span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${MONTH_DAYS}, minmax(0,1fr))`, gap: 3 }} role="img" aria-label={`${Math.round(share * 100)}% of budget spent, ${Math.round(elapsed * 100)}% of the month elapsed`}>
        {Array.from({ length: MONTH_DAYS }, (_, i) => <span key={i} style={{ aspectRatio: '1 / 1', background: i === DAYS - 1 ? '#fff' : i < filled ? 'var(--teal)' : 'var(--line)', outline: i === DAYS - 1 ? '2px solid var(--ink)' : 'none', outlineOffset: -2 }} />)}
      </div>
      <div className="row wrap" style={{ gap: 16, fontSize: 12, color: 'var(--muted)' }}>
        <span className="row" style={{ gap: 6 }}><span style={{ width: 10, height: 10, background: 'var(--teal)' }} />Spent {Math.round(share * 100)}%</span>
        <span className="row" style={{ gap: 6 }}><span style={{ width: 10, height: 10, background: '#fff', outline: '2px solid var(--ink)', outlineOffset: -2 }} />Today · day {DAYS} of {MONTH_DAYS}</span>
        <span className="num ml-auto">Projected {money(projected)}</span>
      </div>
    </section>
  );
}

function AssetsWidget({ title }: { title: ReactNode }) {
  const { s, ws, range } = useStore();
  const rs = buildRows(s, 'Assets', range.range, { workspaceId: ws.id }).sort((a, b) => b.t.spend - a.t.spend);
  const max = Math.max(1, ...rs.map((r) => r.t.spend));
  return (
    <section className="card">
      <div className="card-head">{title}<a className="small" href="#/campaigns?level=Assets">Full breakdown</a></div>
      {rs.map((r) => {
        const a = s.assets.find((x) => x.id === r.id)!;
        return (
          <a key={r.id} href={`#/assets/${r.id}`} style={{ display: 'grid', gridTemplateColumns: '28px minmax(0,1.2fr) minmax(0,1fr) 64px 48px', gap: 10, alignItems: 'center', fontSize: 13, color: 'var(--ink)', textDecoration: 'none' }}>
            <span style={{ width: 28, height: 28, borderRadius: 2, background: a.color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Octo w={16} h={18} /></span>
            <span style={{ minWidth: 0 }}><span style={{ fontWeight: 600, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span><span className="cell-sub">{r.sub}</span></span>
            <span style={{ height: 10, background: 'var(--line-soft)' }}><span style={{ display: 'block', height: 10, width: `${(r.t.spend / max) * 100}%`, background: 'var(--teal)' }} /></span>
            <span className="num" style={{ textAlign: 'right' }}>{moneyK(r.t.spend)}</span>
            <span className="num" style={{ textAlign: 'right', fontWeight: 600 }}>{times(roas(r.t))}</span>
          </a>
        );
      })}
      <span className="cell-sub">Conversions: {rs.map((r) => `${r.name} ${int(r.t.conv)}`).join(' · ')}</span>
    </section>
  );
}

function ActivityWidget({ title }: { title: ReactNode }) {
  const { s, ws } = useStore();
  const items = s.activity.filter((a) => a.workspaceId === ws.id).slice(0, 6);
  return (
    <section className="card">
      <div className="card-head">{title}<a className="small" href="#/shared">All activity</a></div>
      <ul className="feed">{items.map((a) => (
        <li key={a.id}><Avatar sm m={s.members.find((m) => m.id === a.byId)} /><span className="grow"><b>{memberName(s, a.byId)}</b> {a.link ? <a href={`#${a.link}`}>{a.text}</a> : a.text}</span><span className="cell-sub">{ago(a.at)}</span></li>
      ))}</ul>
    </section>
  );
}

/** Mobile home hero: spend this month with the stepped daily chart, on ink. */
function MobileHero({ cur, prev, days }: { cur: Totals; prev: Totals; days: Totals[] }) {
  const { range } = useStore();
  const d = delta(cur.spend, prev.spend);
  return (
    <header className="card ink" style={{ margin: '-16px -16px 0', borderRadius: 0, padding: '20px 20px 24px', gap: 12 }}>
      <span style={{ fontSize: 13, color: 'var(--on-ink)' }}>Spend · {range.short}</span>
      <div className="row" style={{ alignItems: 'baseline', gap: 10 }}><span className="num" style={{ fontSize: 34, lineHeight: '40px', fontWeight: 600 }}>{money(cur.spend)}</span><span className="num" style={{ fontSize: 13, fontWeight: 600, color: 'var(--pink)' }}>{d == null ? '' : `${d >= 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(1)}%`}</span></div>
      <svg viewBox="0 0 350 80" preserveAspectRatio="none" style={{ width: '100%', height: 80 }} role="img" aria-label="Stepped daily spend chart">
        {(() => { const vals = days.map((t) => t.spend), min = Math.min(...vals), max = Math.max(...vals), dx = 350 / vals.length; let p = ''; vals.forEach((v, i) => { const y = (6 + (1 - (v - min) / ((max - min) || 1)) * 68).toFixed(1); p += (i ? `V${y}` : `M0 ${y}`) + `H${((i + 1) * dx).toFixed(1)}`; }); return <><path d={`${p}V80H0Z`} fill="rgba(229,120,144,0.18)" /><path d={p} fill="none" stroke="#E57890" strokeWidth={2.5} /></>; })()}
      </svg>
      <span className="small" style={{ color: 'var(--on-ink)' }}>CPA {money2(cpa(cur))} · CTR {pct(ctr(cur))} · ROAS {times(roas(cur))}</span>
    </header>
  );
}
