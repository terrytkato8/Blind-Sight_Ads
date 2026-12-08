import { useEffect, useRef, useState, type ReactNode } from 'react';
import { newId } from '../data/seed';
import type { AgeGate, CheckTone, Creative, FileMeta, Pin } from '../data/types';
import { ago } from '../lib/format';
import { audit, notify } from '../ops';
import { AGE_GATES, AGE_MIN, SPECS, galleryStatus, liveIds, specChecks, versionsOf, type GalleryStatus, type Spec } from '../core/specs';
export { AGE_GATES, SPECS, galleryStatus, liveIds, specChecks, versionsOf, type GalleryStatus, type Spec };
import { memberName, useStore, type State } from '../store';
import { Avatar, Dialog, Octo } from './ui';

// Media picked this session (object URLs can't be saved). Saved state keeps a small thumbnail instead.
export const sessionMedia = new Map<string, string>();
export const mediaOf = (c: Creative) => sessionMedia.get(c.id) ?? c.media;
/** The creative itself: its video, image, or the art block with the octopus and headline. */
export function CreativeArt({ c, fit = 'cover', play = true, style }: { c: Creative; fit?: 'cover' | 'contain'; play?: boolean; style?: React.CSSProperties }) {
  const media = mediaOf(c);
  const box: React.CSSProperties = { width: '100%', height: '100%', display: 'block', objectFit: fit, background: c.art, ...style };
  if (media && /\.(mp4|webm)$|^blob:.*#video/.test(media)) return play ? <video src={media.replace('#video', '')} style={box} autoPlay muted loop playsInline poster={c.thumb} /> : <img src={c.thumb} alt="" style={box} />;
  if (media && !/#audio$/.test(media)) return <img src={media.replace('#image', '')} alt={c.name} style={box} />;
  if (c.thumb) return <img src={c.thumb} alt={c.name} style={box} />;
  return (
    <div style={{ ...box, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4%', overflow: 'hidden', containerType: 'size' } as React.CSSProperties}>
      <Octo w={'28%' as any} h={'40%' as any} />
      <span className="pixel" style={{ color: c.artInk, fontWeight: 700, fontSize: 'clamp(9px, 9cqw, 30px)', lineHeight: 1.05, textAlign: 'center', padding: '0 6%' }}>{c.headline}</span>
    </div>
  );
}

// ── comments pinned to the creative ──

export function PinBoard({ c, v, canPin, children }: { c: Creative; v: number; canPin: boolean; children: ReactNode }) {
  const { s, set, me, toast, act } = useStore();
  const pins = s.pins.filter((p) => p.creativeId === c.id && p.v === v);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [text, setText] = useState('');
  const [hot, setHot] = useState<string | null>(null);
  const add = () => {
    if (!draft || !text.trim()) return;
    const pin: Pin = { id: newId('pin'), creativeId: c.id, v, x: draft.x, y: draft.y, text: text.trim(), byId: me.id, at: Date.now(), resolved: false };
    act('addPin', { id: pin.id, creativeId: c.id, v, x: draft.x, y: draft.y, text: text.trim() });
    setDraft(null); setText(''); toast('Comment pinned to the creative.');
  };
  const n = (p: Pin) => pins.indexOf(p) + 1;
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
      <div style={{ position: 'relative', flex: '1 1 320px', cursor: canPin ? 'crosshair' : undefined }}
        onClick={(e) => { if (!canPin) return; const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setDraft({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }); setText(''); }}>
        {children}
        {pins.map((p) => (
          <button key={p.id} className="pin" aria-label={`Comment ${n(p)}: ${p.text}`} data-resolved={p.resolved || undefined} data-hot={hot === p.id || undefined}
            onMouseEnter={() => setHot(p.id)} onMouseLeave={() => setHot(null)} onClick={(e) => { e.stopPropagation(); setHot(p.id); }}
            style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}>{n(p)}</button>
        ))}
        {draft && (
          <div className="pin-pop" style={{ left: `min(${draft.x * 100}%, calc(100% - 260px))`, top: `calc(${draft.y * 100}% + 18px)` }} onClick={(e) => e.stopPropagation()}>
            <textarea className="input" autoFocus rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Comment on this spot" aria-label="Pinned comment"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add(); } if (e.key === 'Escape') setDraft(null); }} style={{ width: '100%' }} />
            <div className="row"><button className="btn sm primary" onClick={add} disabled={!text.trim()}>Pin comment</button><button className="btn sm" onClick={() => setDraft(null)}>Cancel</button></div>
          </div>
        )}
        {draft && <span className="pin" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, background: 'var(--ink)', color: '#fff' }}>+</span>}
      </div>
      <div style={{ flex: '1 1 220px', minWidth: 0 }} className="stack">
        <div className="row"><b className="grow">Pinned comments · v{v}</b><span className="cell-sub">{pins.filter((p) => !p.resolved).length} open</span></div>
        {canPin && <span className="cell-sub">Click anywhere on the creative to pin a comment to that spot.</span>}
        {pins.length === 0 && <p className="muted small" style={{ margin: 0 }}>No comments on this version.</p>}
        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {pins.map((p) => (
            <li key={p.id} onMouseEnter={() => setHot(p.id)} onMouseLeave={() => setHot(null)} className="row" style={{ alignItems: 'flex-start', gap: 8, padding: 8, borderRadius: 4, background: hot === p.id ? 'var(--blush)' : 'var(--ground)', opacity: p.resolved ? 0.6 : 1 }}>
              <span className="pin static" data-resolved={p.resolved || undefined}>{n(p)}</span>
              <span className="grow small"><b>{memberName(s, p.byId)}</b> <span className="muted">· {ago(p.at)}</span><br /><span style={{ textDecoration: p.resolved ? 'line-through' : undefined }}>{p.text}</span></span>
              <button className="btn sm" onClick={() => act('togglePin', { id: p.id })}>{p.resolved ? 'Reopen' : 'Resolve'}</button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

// ── in-game preview ──

type Scene = 'tv' | 'billboard' | 'shelf' | 'radio';
const SCENES: { id: Scene; label: string; level: string }[] = [
  { id: 'tv', label: 'Lobby TV', level: 'Motel lobby' }, { id: 'billboard', label: 'Billboard', level: 'Back alley' },
  { id: 'shelf', label: 'Bar shelf', level: 'Bar' }, { id: 'radio', label: 'Radio', level: 'Diner' },
];
export const defaultScene = (c: Creative): Scene => /audio/i.test(c.format) ? 'radio' : /2048×640|label/i.test(`${c.format} ${c.name}`) ? 'shelf' : /video/i.test(c.format) ? 'tv' : 'billboard';

/** The creative inside a Blind Sight scene, before it goes live. Same placement geometry and age gate as the game build. */
export function InGamePreview({ c }: { c: Creative }) {
  const [scene, setScene] = useState<Scene>(defaultScene(c));
  const [light, setLight] = useState<'on' | 'flicker' | 'dark'>('on');
  const [dist, setDist] = useState<'near' | 'mid' | 'far'>('mid');
  const [age, setAge] = useState(25);
  const gated = AGE_MIN[c.ageGate ?? 'All ages'] > age;
  const scale = dist === 'near' ? 1.35 : dist === 'mid' ? 1 : 0.62;
  const bright = light === 'on' ? 1 : light === 'dark' ? 0.45 : 0.8;
  const coverage = Math.round((scene === 'billboard' ? 9 : scene === 'tv' ? 6 : scene === 'shelf' ? 1.8 : 0) * scale * scale * 10) / 10;
  const viewability = scene === 'radio' ? null : Math.min(98, Math.round((coverage >= 1.5 ? 70 : 35) * bright + 25 * (dist === 'far' ? 0.3 : 1)));
  const shown: Creative = gated ? { ...c, name: 'House ad', art: '#0E7C86', artInk: '#FFFFFF', headline: 'Blind Sight OST — out now', thumb: undefined, media: undefined } : c;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <div className="seg" role="group" aria-label="Placement">{SCENES.map((x) => <button key={x.id} aria-pressed={scene === x.id} onClick={() => setScene(x.id)}>{x.label}</button>)}</div>
        <div className="seg" role="group" aria-label="Lighting">{(['on', 'flicker', 'dark'] as const).map((x) => <button key={x} aria-pressed={light === x} onClick={() => setLight(x)}>{x === 'on' ? 'Lights on' : x === 'flicker' ? 'Flicker' : 'Dark'}</button>)}</div>
        <div className="seg" role="group" aria-label="Distance">{(['near', 'mid', 'far'] as const).map((x) => <button key={x} aria-pressed={dist === x} onClick={() => setDist(x)}>{x[0].toUpperCase() + x.slice(1)}</button>)}</div>
        <label className="row small" style={{ gap: 6 }}>Player age<select className="input" style={{ height: 32 }} value={age} onChange={(e) => setAge(+e.target.value)}>{[15, 17, 19, 25].map((a) => <option key={a}>{a}</option>)}</select></label>
      </div>
      <div className={`game${light === 'flicker' ? ' flicker' : ''}`} style={{ filter: `brightness(${bright})` }} role="img" aria-label={`${c.name} on the ${SCENES.find((x) => x.id === scene)!.label} in ${SCENES.find((x) => x.id === scene)!.level}`}>
        <div className="game-floor" />
        {scene === 'tv' && <>
          <div className="game-wall-art" style={{ left: '8%', top: '16%' }} />
          <div className="game-tv" style={{ transform: `translate(-50%, -50%) perspective(900px) rotateY(-16deg) scale(${scale})` }}><div className="game-screen"><CreativeArt c={shown} /></div></div>
          <div className="game-desk" />
        </>}
        {scene === 'billboard' && <>
          <div className="game-building" style={{ left: '-2%', width: '22%', height: '78%' }} /><div className="game-building" style={{ right: '-2%', width: '20%', height: '70%' }} />
          <div className="game-billboard" style={{ transform: `translate(-50%, -50%) perspective(1000px) rotateY(12deg) scale(${scale})` }}><CreativeArt c={shown} /></div>
          <div className="game-rain" />
        </>}
        {scene === 'shelf' && <>
          <div className="game-shelf" style={{ top: '38%' }} /><div className="game-shelf" style={{ top: '70%' }} />
          {[18, 30, 64, 76].map((l) => <div key={l} className="game-bottle plain" style={{ left: `${l}%`, transform: `scale(${scale})` }} />)}
          <div className="game-bottle" style={{ left: '47%', transform: `scale(${scale * 1.1})` }}><div className="game-label"><CreativeArt c={shown} fit="cover" /></div></div>
        </>}
        {scene === 'radio' && <>
          <div className="game-radio" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
            <div className="game-radio-dial"><span className="num">{gated ? 'House ad' : `Now playing · ${c.name}`}</span></div>
            <div className="row" style={{ gap: 3, height: 40, alignItems: 'flex-end' }}>{Array.from({ length: 28 }, (_, i) => <span key={i} className="game-wave" style={{ height: `${20 + 70 * Math.abs(Math.sin(i * 1.7))}%`, animationDelay: `${i * 40}ms` }} />)}</div>
          </div>
        </>}
        <div className="game-hud num">BLIND SIGHT · {SCENES.find((x) => x.id === scene)!.level.toUpperCase()} · bs-1.2.1 · player {age}</div>
        {gated && <div className="game-gate">Age gate: {c.ageGate} · this player sees a house ad instead</div>}
      </div>
      <div className="row wrap small" style={{ gap: 16 }}>
        <span>Screen coverage <b className="num">{scene === 'radio' ? 'audio' : `${coverage}%`}</b></span>
        <span>Est. viewability <b className="num">{viewability == null ? `audible at −${dist === 'near' ? 12 : dist === 'mid' ? 20 : 28} dB` : `${viewability}%`}</b></span>
        <span className="muted">{viewability != null && coverage < 1.5 ? 'Below 1.5% of the screen: impressions here would not count as viewable.' : 'Counts toward viewable / audible impressions.'}</span>
      </div>
    </div>
  );
}

// ── upload portal with spec checks ──

const kindOf = (f: File): Spec['kinds'][number] => f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'model';
/** Reads what the browser can tell about a file: size, type, pixel size, length; and a small thumbnail to keep. */
export async function inspect(f: File): Promise<{ meta: FileMeta; thumb?: string; url: string }> {
  const url = URL.createObjectURL(f), kind = kindOf(f);
  const meta: FileMeta = { name: f.name, type: f.type || (f.name.endsWith('.glb') ? 'model/gltf-binary' : 'unknown'), size: f.size };
  const thumbOf = (el: HTMLImageElement | HTMLVideoElement, w: number, h: number) => {
    const c = document.createElement('canvas'), k = Math.min(1, 360 / Math.max(w, h)); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    try { c.getContext('2d')!.drawImage(el, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.7); } catch { return undefined; }
  };
  if (kind === 'image') {
    const img = new Image(); img.src = url;
    await new Promise((r) => { img.onload = r; img.onerror = r; });
    meta.w = img.naturalWidth; meta.h = img.naturalHeight;
    return { meta, url: `${url}#image`, thumb: meta.w ? thumbOf(img, meta.w, meta.h!) : undefined };
  }
  if (kind === 'video' || kind === 'audio') {
    const el = document.createElement(kind); el.preload = 'metadata'; el.muted = true; el.src = url;
    await new Promise((r) => { el.onloadedmetadata = r; el.onerror = r; setTimeout(r, 4000); });
    meta.duration = isFinite(el.duration) ? Math.round(el.duration * 10) / 10 : undefined;
    if (kind === 'video') {
      const v = el as HTMLVideoElement; meta.w = v.videoWidth; meta.h = v.videoHeight;
      v.currentTime = Math.min(0.5, (meta.duration ?? 1) / 2);
      await new Promise((r) => { v.onseeked = r; setTimeout(r, 1500); });
      return { meta, url: `${url}#video`, thumb: meta.w ? thumbOf(v, meta.w, meta.h!) : undefined };
    }
    return { meta, url: `${url}#audio` };
  }
  return { meta, url };
}

const TONE: Record<CheckTone, [string, string]> = { pass: ['#1A7F4B', '✓'], warn: ['#B45309', '!'], fail: ['#C2410C', '×'] };
export function CheckList({ checks }: { checks: [CheckTone, string, string][] }) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
      {checks.map(([t, title, d], i) => (
        <li key={i} className="row small" style={{ alignItems: 'flex-start', gap: 8, padding: 8, borderRadius: 4, background: t === 'pass' ? '#F2F8F4' : t === 'warn' ? '#FDF0E1' : '#FDEBE3' }}>
          <span aria-hidden style={{ flex: 'none', width: 16, height: 16, borderRadius: 2, background: TONE[t][0], color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{TONE[t][1]}</span>
          <span><b>{title}</b> · {d}</span>
        </li>
      ))}
    </ul>
  );
}

/** Upload a new creative, or a new version of one, with spec checks before anything is submitted. */
export function UploadPortal({ onClose, creative, presetAccount }: { onClose: () => void; creative?: Creative; presetAccount?: string }) {
  const { s, me, ws, toast, act, api } = useStore();
  const accounts = s.accounts.filter((a) => a.kind === 'advertiser' && a.workspaceId === ws.id && (!me.accountId || a.id === me.accountId));
  const [accountId, setAccountId] = useState(creative?.accountId ?? presetAccount ?? me.accountId ?? '');
  const assets = s.assets.filter((a) => a.workspaceId === ws.id && (accountId ? a.accountId === accountId : !a.accountId));
  const [assetId, setAssetId] = useState(creative?.assetId ?? assets[0]?.id ?? '');
  useEffect(() => { if (!assets.some((a) => a.id === assetId)) setAssetId(assets[0]?.id ?? ''); }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [specId, setSpecId] = useState(creative ? (SPECS.find((x) => x.format === creative.format)?.id ?? 'tv') : 'tv');
  const spec = SPECS.find((x) => x.id === specId)!;
  const [gate, setGate] = useState<AgeGate>(creative?.ageGate ?? (s.accounts.find((a) => a.id === accountId)?.brandSafety.minAge === 21 ? 'Alcohol 21+' : 'All ages'));
  const [name, setName] = useState(creative?.name ?? '');
  const [headline, setHeadline] = useState(creative?.headline ?? '');
  const [note, setNote] = useState(creative ? '' : 'First upload');
  const [file, setFile] = useState<{ meta: FileMeta; thumb?: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [rawFile, setRawFile] = useState<File | null>(null);
  const take = async (f?: File | null) => { if (!f) return; setBusy(true); const r = await inspect(f); setFile(r); setRawFile(f); if (!name) setName(f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ')); setBusy(false); };
  const checks = specChecks(s, file?.meta ?? null, spec, gate, accountId || undefined, `${name} ${headline} ${file?.meta.name ?? ''}`);
  const fails = checks.filter((c) => c[0] === 'fail').length;
  const save = async (submit: boolean) => {
    const id = creative?.id ?? newId('cr');
    let media: string | undefined, meta = file?.meta;
    if (rawFile && api) {
      // The server stores the file and reads its real type, size and length; those are what the spec checks use.
      setBusy(true);
      try { const r = await api.upload(rawFile); media = r.url; meta = { ...r.meta, name: rawFile.name }; } catch (e: any) { toast(e.message ?? 'Upload failed.'); setBusy(false); return; }
      setBusy(false);
    } else if (file) sessionMedia.set(id, file.url);
    act('saveUpload', { id, creativeId: creative?.id, accountId: accountId || undefined, assetId, specId, gate, name, headline, note, file: meta, thumb: file?.thumb, media, submit });
    toast(submit ? 'Uploaded and submitted for review.' : 'Saved as a draft.');
    onClose();
  };
  return (
    <Dialog wide title={creative ? `New version of “${creative.name}”` : 'Upload a creative'} onClose={onClose} footer={<>
      <span className="small muted grow">{fails ? `${fails} check${fails === 1 ? '' : 's'} failing: fix before submitting, or save as a draft.` : api ? 'The server checks the file again when it arrives.' : 'Checks run in your browser; nothing is uploaded in the demo.'}</span>
      <button className="btn" onClick={() => save(false)} disabled={!name.trim() && !creative}>Save as draft</button>
      <button className="btn primary" onClick={() => save(true)} disabled={!!fails || !file || busy}>Submit for review</button>
    </>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        {!creative && (accounts.length > 0 || !me.accountId) && <label className="field"><span className="lbl">Account</span><select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={!!me.accountId}>
          {!me.accountId && <option value="">Kato.8 Studios (own brands)</option>}{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
        {!creative && <label className="field"><span className="lbl">Asset</span><select className="input" value={assetId} onChange={(e) => setAssetId(e.target.value)}>{assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
        <label className="field"><span className="lbl">Placement spec</span><select className="input" value={specId} onChange={(e) => setSpecId(e.target.value)}>{SPECS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
        <label className="field"><span className="lbl">Age-gate category</span><select className="input" value={gate} onChange={(e) => setGate(e.target.value as AgeGate)}>{AGE_GATES.map((g) => <option key={g}>{g}</option>)}</select></label>
      </div>
      <div className={`drop${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); }}
        onClick={() => input.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') input.current?.click(); }}>
        <input ref={input} type="file" hidden accept={spec.kinds.includes('model') ? '.glb' : spec.types.join(',')} onChange={(e) => take(e.target.files?.[0])} />
        {file?.thumb ? <img src={file.thumb} alt="" style={{ height: 72, borderRadius: 2 }} /> : <Octo w={40} h={46} />}
        <span><b>{busy ? 'Reading file…' : file ? file.meta.name : 'Drop a file here, or click to choose'}</b><br /><span className="cell-sub">{file ? [file.meta.w && `${file.meta.w} × ${file.meta.h}`, file.meta.duration != null && `${file.meta.duration} s`, `${(file.meta.size / 1048576).toFixed(2)} MB`, file.meta.type].filter(Boolean).join(' · ') : `${spec.label}: ${spec.kinds.includes('model') ? '.glb' : spec.types.map((t) => t.split('/')[1]).join(', ')}, up to ${spec.maxMB} MB${spec.maxS ? `, ${spec.minS}–${spec.maxS} s` : ''}${spec.minW ? `, ${spec.minW} × ${spec.minH}` : ''}`}</span></span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        {!creative && <label className="field"><span className="lbl">Name</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>}
        <label className="field"><span className="lbl">Headline / on-screen text</span><input className="input" value={headline} onChange={(e) => setHeadline(e.target.value)} /></label>
        <label className="field"><span className="lbl">Version note</span><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed?" /></label>
      </div>
      <div className="field"><span className="lbl">Spec checks</span><CheckList checks={checks} /></div>
    </Dialog>
  );
}

export function MakerLine({ c }: { c: Creative }) {
  const { s, act } = useStore();
  const v = versionsOf(c), last = v[v.length - 1];
  return <span className="row small" style={{ gap: 6 }}><Avatar sm m={s.members.find((m) => m.id === last.byId)} /><span>v{last.v} by <b>{memberName(s, last.byId)}</b> · {ago(last.at)}</span></span>;
}
