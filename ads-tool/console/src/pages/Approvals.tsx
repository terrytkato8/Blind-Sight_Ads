import { Fragment, useState } from 'react';
import type { Creative, ReviewState } from '../data/types';
import { ago } from '../lib/format';
import { navigate, useRoute } from '../lib/router';
import { accountOf, audit, can, ensureThread, notify, peopleWith, postMessage, sendEmail, visibleAccounts } from '../ops';
import { memberName, useStore, type State } from '../store';
import { CheckList, CreativeArt, GalleryStatus, InGamePreview, MakerLine, PinBoard, UploadPortal, galleryStatus, liveIds, versionsOf } from '../components/creative';
import { ThreadView } from '../components/Thread';
import { Avatar, Badge, Dialog, Empty } from '../components/ui';

/** Record an advertiser's decision on a creative: status, notifications, email, audit, and a note in its thread. */
export function decideAsClient(s: State, c: Creative, review: ReviewState, note: string): State {
  const who = memberName(s, s.userId), v = versionsOf(c).length;
  let st: State = { ...s, creatives: s.creatives.map((x) => (x.id === c.id ? { ...x, review, updatedAt: Date.now() } : x)) };
  let th: string; [st, th] = ensureThread(st, 'creative', c.id, c.name, c.accountId);
  st = postMessage(st, th, `${review === 'Approved' ? '✓ Approved' : '↺ Changes requested on'} v${v}${note ? `: ${note}` : '.'}`);
  const team = [c.byId, ...peopleWith(st, c.accountId ?? '', 'edit').filter((m) => !m.accountId).map((m) => m.id)];
  st = notify(st, team, 'approval', `${who} ${review === 'Approved' ? 'approved' : 'requested changes to'} ${c.name} (v${v})`, `/approvals?c=${c.id}`, { subject: `${review === 'Approved' ? 'Approved' : 'Changes requested'}: ${c.name}`, body: note || '' });
  return audit(st, review === 'Approved' ? 'Approved creative' : 'Requested creative changes', `${c.name} v${v}${note ? `: ${note}` : ''}`, c.accountId);
}
/** Kato.8 approved it internally; it now waits for the advertiser's approvers. */
export function sendToClient(s: State, c: Creative): State {
  const approvers = peopleWith(s, c.accountId!, 'approve').filter((m) => m.accountId === c.accountId);
  let st: State = { ...s, creatives: s.creatives.map((x) => (x.id === c.id ? { ...x, review: 'Advertiser review', updatedAt: Date.now() } : x)) };
  st = notify(st, approvers.map((m) => m.id), 'approval', `${c.name} (v${versionsOf(c).length}) is ready for your approval`, `/approvals?c=${c.id}`, { subject: `Creative ready for approval: ${c.name}`, body: 'Approve it or request changes; you can pin comments to exact spots on the creative.' });
  if (!approvers.length) st = sendEmail(st, [accountOf(s, c.accountId)!.billingEmail], `Creative ready for approval: ${c.name}`, 'Open Kato.8 Ads to review it.', 'approval');
  return audit(st, 'Sent creative for client approval', c.name, c.accountId);
}

export function ApprovalsPage() {
  const { s, me } = useStore();
  const { query } = useRoute();
  const accs = visibleAccounts(s, me).map((a) => a.id);
  const mine = s.creatives.filter((c) => c.accountId && accs.includes(c.accountId));
  const waiting = mine.filter((c) => c.review === 'Advertiser review');
  const decided = mine.filter((c) => c.review !== 'Advertiser review' && c.review !== 'Draft').sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const cur = mine.find((c) => c.id === query.get('c')) ?? waiting[0];
  return (
    <div className="page" style={{ maxWidth: 1600 }}>
      <div className="page-head">
        <div><p className="eyebrow">{waiting.length} waiting for {me.accountId ? 'you' : 'advertisers'}</p><h1 className="h1">Approvals</h1></div>
        <a className="btn" href="#/gallery">Asset gallery</a>
      </div>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <section className="card" style={{ flex: '1 1 260px', maxWidth: 340, padding: 8, gap: 4 }}>
          <span className="lbl" style={{ padding: '4px 8px' }}>Waiting</span>
          {waiting.length === 0 && <p className="small muted" style={{ margin: 8 }}>Nothing to approve.</p>}
          {[...waiting, ...decided].map((c, i) => <Fragment key={c.id}>
            {i === waiting.length && <span className="lbl" style={{ padding: '12px 8px 4px' }}>Decided</span>}
            <button className="thread-item" aria-current={cur?.id === c.id} onClick={() => navigate(`/approvals?c=${c.id}`)}>
              <span style={{ width: 52, height: 52, borderRadius: 2, overflow: 'hidden', flex: 'none' }}><CreativeArt c={c} play={false} /></span>
              <span className="grow" style={{ minWidth: 0 }}><b style={{ fontSize: 13, display: 'block' }}>{c.name}</b><span className="cell-sub">{accountOf(s, c.accountId)?.name} · v{versionsOf(c).length}</span><br /><Badge status={c.review} /></span>
            </button>
          </Fragment>)}
        </section>
        {cur ? <ApprovalDetail key={cur.id} c={cur} /> : <div style={{ flex: '3 1 520px' }}><Empty title="All caught up">Creatives Kato.8 sends for your approval show up here.</Empty></div>}
      </div>
    </div>
  );
}

function ApprovalDetail({ c }: { c: Creative }) {
  const { s, set, me, toast } = useStore();
  const versions = versionsOf(c);
  const [v, setV] = useState(versions.length);
  const [tab, setTab] = useState<'pins' | 'game' | 'checks' | 'thread'>('pins');
  const [deciding, setDeciding] = useState<ReviewState | null>(null);
  const [newVersion, setNewVersion] = useState(false);
  const acc = accountOf(s, c.accountId)!;
  const mayApprove = can(s, me.id, 'approve', c.accountId) && (!!me.accountId || acc.roles[me.id] === 'Owner');
  const openPins = s.pins.filter((p) => p.creativeId === c.id && p.v === versions.length && !p.resolved).length;
  const approvers = peopleWith(s, acc.id, 'approve').filter((m) => m.accountId === acc.id);
  return (
    <section className="card" style={{ flex: '3 1 560px', minWidth: 0, gap: 16 }}>
      <div className="row wrap" style={{ gap: 12 }}>
        <div className="grow"><h2 className="h2" style={{ fontSize: 20 }}>{c.name}</h2><span className="row small wrap" style={{ gap: 8 }}><MakerLine c={c} /> · {acc.name} · {c.format} · age gate {c.ageGate ?? 'All ages'} · <Badge status={c.review} /></span></div>
        <label className="row small" style={{ gap: 6 }}>Version<select className="input" style={{ height: 32 }} value={v} onChange={(e) => setV(+e.target.value)}>{versions.map((x) => <option key={x.v} value={x.v}>v{x.v}{x.v === versions.length ? ' (latest)' : ''}</option>)}</select></label>
      </div>
      <div role="tablist" className="tabs" style={{ borderBottom: '1px solid var(--line)' }}>
        {([['pins', `Comments on the creative · ${s.pins.filter((p) => p.creativeId === c.id && p.v === v && !p.resolved).length}`], ['game', 'In-game preview'], ['checks', 'Spec checks'], ['thread', 'Conversation']] as const).map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'pins' && (
        <PinBoard c={c} v={v} canPin={can(s, me.id, 'comment', c.accountId)}>
          <div style={{ aspectRatio: c.format.includes('9:16') || c.format.includes('2:3') ? '9 / 12' : c.format.includes('2048') ? '3.2 / 1' : '16 / 9', borderRadius: 4, overflow: 'hidden', border: '1px solid var(--line)' }}><CreativeArt c={c} /></div>
        </PinBoard>
      )}
      {tab === 'game' && <InGamePreview c={c} />}
      {tab === 'checks' && <CheckList checks={c.checks} />}
      {tab === 'thread' && <ThreadView kind="creative" refId={c.id} title={c.name} accountId={c.accountId} height={360} />}
      <div className="card" style={{ padding: 14, gap: 6, background: 'var(--ground)' }}>
        <b className="small">Version history</b>
        {[...versions].reverse().map((x) => <div key={x.v} className="row small" style={{ gap: 8 }}><span className="tag">v{x.v}</span><Avatar sm m={s.members.find((m) => m.id === x.byId)} /><span className="grow">{x.note}{x.file ? ` · ${x.file.name}` : ''}</span><span className="cell-sub">{memberName(s, x.byId)} · {ago(x.at)}</span></div>)}
      </div>
      <div className="row wrap" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
        {c.review === 'Advertiser review' ? (mayApprove ? <>
          <span className="small muted grow">{openPins ? `${openPins} open comment${openPins === 1 ? '' : 's'} on v${versions.length}.` : 'No open comments.'}</span>
          <button className="btn lg" onClick={() => setDeciding('Changes requested')}>Request changes</button>
          <button className="btn primary lg" onClick={() => setDeciding('Approved')}>Approve v{versions.length}</button>
        </> : <span className="small muted grow">Waiting for {approvers.map((m) => m.name).join(', ') || acc.name} — {!me.accountId && <>Demo: switch to {approvers[0]?.name ?? 'their contact'} in the account menu to approve as the client. <button className="btn sm" onClick={() => { set((x) => notify(x, approvers.map((m) => m.id), 'approval', `Reminder: ${c.name} is waiting for your approval`, `/approvals?c=${c.id}`, { subject: `Reminder: approve ${c.name}`, body: '' })); toast('Reminder sent.'); }}>Send reminder</button></>}</span>)
          : <span className="small muted grow">{c.review === 'Changes requested' ? 'Changes requested. Upload a new version to send it back for approval.' : c.review === 'Approved' ? `Approved${galleryStatus(s, c, liveIds(s)) === 'Live' ? ' and live in game' : ''}.` : c.review}</span>}
        {!me.accountId && c.review === 'Changes requested' && <button className="btn primary" onClick={() => setNewVersion(true)}>Upload v{versions.length + 1}</button>}
      </div>
      {deciding && <DecideDialog c={c} review={deciding} onClose={() => setDeciding(null)} />}
      {newVersion && <UploadPortal creative={c} onClose={() => setNewVersion(false)} />}
    </section>
  );
}

function DecideDialog({ c, review, onClose }: { c: Creative; review: ReviewState; onClose: () => void }) {
  const { set, toast } = useStore();
  const [note, setNote] = useState('');
  const need = review === 'Changes requested';
  return (
    <Dialog title={review === 'Approved' ? `Approve “${c.name}”?` : `Request changes to “${c.name}”`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={need && !note.trim()} onClick={() => { set((x) => decideAsClient(x, c, review, note.trim())); toast(review === 'Approved' ? 'Approved. Kato.8 was notified.' : 'Changes requested. Kato.8 was notified.'); onClose(); }}>{review === 'Approved' ? 'Approve' : 'Send'}</button></>}>
      <p className="small muted" style={{ margin: 0 }}>{review === 'Approved' ? 'Approving lets Kato.8 put this version live on the placements in your IO.' : 'Pinned comments on the creative go along with this note.'}</p>
      <textarea className="input" rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder={need ? 'What should change?' : 'Note (optional)'} />
    </Dialog>
  );
}

// ── team asset gallery ──

const STATUSES: (GalleryStatus | 'All')[] = ['All', 'Draft', 'In review', 'Changes requested', 'Approved', 'Live'];
const ST_BADGE: Record<GalleryStatus, string> = { Draft: 'Draft', 'In review': 'In review', 'Changes requested': 'Changes requested', Approved: 'Approved', Live: 'Active' };

export function GalleryPage() {
  const { s, me, ws } = useStore();
  const { query } = useRoute();
  const live = liveIds(s);
  const accs = visibleAccounts(s, me).map((a) => a.id);
  const all = s.creatives.filter((c) => c.workspaceId === ws.id && (!me.accountId || (c.accountId && accs.includes(c.accountId))));
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('All');
  const [maker, setMaker] = useState('');
  const [acc, setAcc] = useState('');
  const [q, setQ] = useState('');
  const [upload, setUpload] = useState(false);
  const list = all.filter((c) => (status === 'All' || galleryStatus(s, c, live) === status) && (!maker || versionsOf(c).some((v) => v.byId === maker)) && (!acc || (acc === 'own' ? !c.accountId : c.accountId === acc)) && (!q || c.name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (versionsOf(b).slice(-1)[0].at) - (versionsOf(a).slice(-1)[0].at));
  const makers = [...new Set(all.flatMap((c) => versionsOf(c).map((v) => v.byId)))];
  const open = all.find((c) => c.id === query.get('c'));
  return (
    <div className="page" style={{ maxWidth: 1600 }}>
      <div className="page-head">
        <div><p className="eyebrow">{all.length} creatives · {all.filter((c) => galleryStatus(s, c, live) === 'Live').length} live in game</p><h1 className="h1">Asset gallery</h1></div>
        <button className="btn primary" onClick={() => setUpload(true)}>Upload</button>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        {STATUSES.map((x) => <button key={x} className="btn sm" aria-pressed={status === x} onClick={() => setStatus(x)}>{x}{x !== 'All' ? ` · ${all.filter((c) => galleryStatus(s, c, live) === x).length}` : ''}</button>)}
        <select className="input" style={{ height: 32 }} value={maker} onChange={(e) => setMaker(e.target.value)} aria-label="Made by"><option value="">Anyone</option>{makers.map((id) => <option key={id} value={id}>Made by {memberName(s, id)}</option>)}</select>
        {!me.accountId && <select className="input" style={{ height: 32 }} value={acc} onChange={(e) => setAcc(e.target.value)} aria-label="Account"><option value="">All accounts</option><option value="own">Kato.8’s own brands</option>{s.accounts.filter((a) => a.kind === 'advertiser').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
        <input className="input" style={{ height: 32 }} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search creatives" />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 14 }}>
        {list.map((c) => { const st = galleryStatus(s, c, live); return (
          <a key={c.id} href={`#/gallery?c=${c.id}`} className="card" style={{ padding: 0, gap: 0, overflow: 'hidden', textDecoration: 'none', color: 'var(--ink)' }}>
            <div style={{ aspectRatio: '16 / 10', position: 'relative' }}><CreativeArt c={c} play={false} /><span style={{ position: 'absolute', top: 8, left: 8 }}><Badge status={ST_BADGE[st]} /></span>{st === 'Live' && <span className="tag" style={{ position: 'absolute', top: 8, right: 8, background: 'var(--pink)' }}>LIVE</span>}</div>
            <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <b style={{ fontSize: 14 }}>{c.name}</b>
              <span className="cell-sub">{c.accountId ? accountOf(s, c.accountId)?.name : s.assets.find((a) => a.id === c.assetId)?.name} · {c.format}{c.ageGate && c.ageGate !== 'All ages' ? ` · ${c.ageGate}` : ''}</span>
              <MakerLine c={c} />
            </div>
          </a>
        ); })}
      </div>
      {list.length === 0 && <Empty title="Nothing matches">Try another status or maker.</Empty>}
      {open && <GalleryDetail c={open} onClose={() => navigate('/gallery')} />}
      {upload && <UploadPortal onClose={() => setUpload(false)} />}
    </div>
  );
}

function GalleryDetail({ c, onClose }: { c: Creative; onClose: () => void }) {
  const { s, set, me, toast } = useStore();
  const versions = versionsOf(c);
  const [tab, setTab] = useState<'versions' | 'game' | 'pins'>('versions');
  const [up, setUp] = useState(false);
  const st = galleryStatus(s, c);
  const submit = () => { set((x) => audit({ ...x, creatives: x.creatives.map((y) => (y.id === c.id ? { ...y, review: 'In review', updatedAt: Date.now() } : y)) }, 'Submitted for review', c.name, c.accountId)); toast('Submitted for review.'); };
  return (
    <Dialog wide title={c.name} onClose={onClose} footer={<>
      <span className="grow small muted">Status: <b>{st}</b>{c.review === 'Advertiser review' ? ' (waiting on the advertiser)' : ''}</span>
      {!me.accountId && <button className="btn" onClick={() => setUp(true)}>Upload new version</button>}
      {c.review === 'Draft' && !me.accountId && <button className="btn primary" onClick={submit}>Submit for review</button>}
      {c.accountId && <a className="btn" href={`#/approvals?c=${c.id}`}>Approval page</a>}
      {!c.accountId && c.review !== 'Draft' && <a className="btn" href={`#/creatives?c=${c.id}`}>Review page</a>}
    </>}>
      <div role="tablist" className="tabs" style={{ borderBottom: '1px solid var(--line)' }}>
        {([['versions', `Versions · ${versions.length}`], ['game', 'In-game preview'], ['pins', 'Pinned comments']] as const).map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'versions' && <>
        <div style={{ aspectRatio: '16 / 9', borderRadius: 4, overflow: 'hidden', border: '1px solid var(--line)' }}><CreativeArt c={c} fit="contain" /></div>
        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[...versions].reverse().map((x) => (
            <li key={x.v} className="row" style={{ gap: 10, padding: 10, border: '1px solid var(--line)', borderRadius: 4 }}>
              <span className="tag" style={{ background: x.v === versions.length ? 'var(--pink)' : 'var(--chip)' }}>v{x.v}</span>
              {x.thumb ? <img src={x.thumb} alt="" style={{ width: 56, height: 36, objectFit: 'cover', borderRadius: 2 }} /> : null}
              <span className="grow small"><b>{x.note}</b><br /><span className="muted">{x.file ? `${x.file.name} · ${x.file.w ? `${x.file.w}×${x.file.h} · ` : ''}${x.file.duration ? `${x.file.duration}s · ` : ''}${(x.file.size / 1048576).toFixed(1)} MB` : 'No file details'}</span></span>
              <Avatar sm m={s.members.find((m) => m.id === x.byId)} /><span className="small">{memberName(s, x.byId)}<br /><span className="cell-sub">{ago(x.at)}</span></span>
            </li>
          ))}
        </ol>
      </>}
      {tab === 'game' && <InGamePreview c={c} />}
      {tab === 'pins' && <PinBoard c={c} v={versions.length} canPin><div style={{ aspectRatio: '16 / 9', borderRadius: 4, overflow: 'hidden' }}><CreativeArt c={c} /></div></PinBoard>}
      {up && <UploadPortal creative={c} onClose={() => setUp(false)} />}
    </Dialog>
  );
}
