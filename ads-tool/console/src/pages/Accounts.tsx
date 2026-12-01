import { useState } from 'react';
import type { AccountRole, BrandSafety, NotifKind } from '../data/types';
import { ago, money } from '../lib/format';
import { navigate, useRoute } from '../lib/router';
import { PERM_LABEL, ROLE_PERMS, accountOf, audit, can, notify, prefFor, visibleAccounts } from '../ops';
import { memberName, useStore } from '../store';
import { ThreadView } from '../components/Thread';
import { KIND_LABEL } from '../components/Notifications';
import { Avatar, Empty, Switch } from '../components/ui';
import { SowDoc } from './Deals';

const ROLES: AccountRole[] = ['Owner', 'Admin', 'Buyer', 'Approver', 'Finance', 'Viewer'];

export function AccountsPage() {
  const { s, me } = useStore();
  const accs = visibleAccounts(s, me);
  if (me.accountId) return <AccountDetail id={me.accountId} />;
  return (
    <div className="page">
      <div className="page-head"><div><p className="eyebrow">Advertisers and studios · contracts, brand safety and roles per account</p><h1 className="h1">Accounts</h1></div></div>
      {(['advertiser', 'studio'] as const).map((k) => (
        <section key={k} className="stack" style={{ gap: 10 }}>
          <h2 className="h2">{k === 'advertiser' ? 'Advertisers' : 'Studios (paid out)'}</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14 }}>
            {accs.filter((a) => a.kind === k).map((a) => {
              const open = s.invoices.filter((i) => i.accountId === a.id && (i.status === 'Open' || i.status === 'Overdue')).reduce((t, i) => t + i.amount, 0);
              return (
                <a key={a.id} href={`#/accounts/${a.id}`} className="card" style={{ textDecoration: 'none', color: 'var(--ink)', gap: 10 }}>
                  <div className="row" style={{ gap: 12 }}><span style={{ width: 40, height: 40, borderRadius: 2, background: a.color, flex: 'none' }} /><span className="grow"><b className="display" style={{ fontSize: 17 }}>{a.name}</b><br /><span className="cell-sub">{k === 'studio' ? `${a.games?.join(', ')} · ${a.rating} · ${Math.round((a.revShare ?? 0) * 100)}% share` : `${a.paymentTerms} · ${a.brandSafety.minAge ? `${a.brandSafety.minAge}+ only` : 'all ages'}`}</span></span></div>
                  <span className="small">{a.contracts.filter((c) => c.status === 'Signed').length} signed contract(s) · {a.contracts.filter((c) => c.status === 'Out for signature').length} out for signature{open ? <> · <b style={{ color: 'var(--negative)' }}>{money(open)} due</b></> : ''}</span>
                  <span className="row" style={{ gap: 4 }}>{Object.keys(a.roles).slice(0, 6).map((id) => <Avatar key={id} sm m={s.members.find((m) => m.id === id)} />)}</span>
                </a>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

export function AccountDetail({ id }: { id: string }) {
  const { s, set, me, toast } = useStore();
  const { query } = useRoute();
  const a = accountOf(s, id);
  const tab = query.get('tab') ?? 'people';
  const [rules, setRules] = useState<BrandSafety | null>(null);
  const [doc, setDoc] = useState<string | null>(null);
  if (!a || (me.accountId && me.accountId !== id)) return <div className="page"><Empty title="Account not found" /></div>;
  const R = rules ?? a.brandSafety;
  const mayRoles = can(s, me.id, 'manage-roles', a.id), mayRules = can(s, me.id, 'edit-rules', a.id);
  const people = [...new Set([...Object.keys(a.roles), ...s.members.filter((m) => m.accountId === a.id).map((m) => m.id)])].map((uid) => s.members.find((m) => m.id === uid)!).filter(Boolean);
  const setRole = (uid: string, r: AccountRole | '') => {
    set((x) => { let y = { ...x, accounts: x.accounts.map((z) => { if (z.id !== a.id) return z; const roles = { ...z.roles }; if (r) roles[uid] = r; else delete roles[uid]; return { ...z, roles }; }) };
      y = notify(y, [uid], 'system', r ? `Your role on ${a.name} is now ${r}` : `You were removed from ${a.name}`, `/accounts/${a.id}`);
      return audit(y, 'Changed role', `${memberName(x, uid)} on ${a.name}: ${a.roles[uid] ?? 'none'} → ${r || 'removed'}`, a.id); });
    toast('Role updated.');
  };
  const listEdit = (k: keyof BrandSafety, label: string) => (
    <label className="field"><span className="lbl">{label}</span><input className="input" disabled={!mayRules} value={(R[k] as string[]).join(', ')} onChange={(e) => setRules({ ...R, [k]: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
  );
  return (
    <div className="page">
      <p className="crumbs">{!me.accountId && <><a href="#/accounts">Accounts</a> / </>}{a.kind === 'studio' ? 'Studio' : 'Advertiser'}</p>
      <div className="row wrap" style={{ gap: 14 }}>
        {a.logo ? <img src={a.logo} alt="" style={{ height: 40 }} /> : <span style={{ width: 48, height: 48, borderRadius: 2, background: a.color }} />}
        <div className="grow"><h1 className="h1" style={{ fontSize: 30 }}>{a.name}</h1><span className="small muted">{a.billingEmail} · {a.paymentTerms}{a.games ? ` · ${a.games.join(', ')} (${a.rating}) · ${Math.round((a.revShare ?? 0) * 100)}% revenue share` : ''}{me.accountId ? ` · your role: ${a.roles[me.id] ?? 'Viewer'}` : ''}</span></div>
        <a className="btn" href="#/billing">Billing</a>{a.kind === 'advertiser' && <a className="btn" href="#/deals">Deals</a>}
      </div>
      <div role="tablist" className="tabs" style={{ borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
        {([['people', 'People and roles'], ['contracts', `Contracts · ${a.contracts.length}`], ['safety', 'Brand safety'], ['messages', 'Messages']] as const).map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => navigate(`/accounts/${a.id}?tab=${k}`)}>{l}</button>)}
      </div>

      {tab === 'people' && <>
        <section className="card flush"><div className="table-wrap"><table className="data" style={{ minWidth: 640 }}>
          <thead><tr><th className="l">Person</th><th className="l">Company</th><th className="l">Role on {a.name}</th><th className="l">Can</th></tr></thead>
          <tbody>{people.map((m) => { const r = a.roles[m.id]; return (
            <tr key={m.id}><td className="l"><span className="row"><Avatar sm m={m} /><span><span className="cell-main">{m.name}</span><span className="cell-sub">{m.email}</span></span></span></td>
              <td className="l">{m.accountId ? accountOf(s, m.accountId)?.name : 'Kato.8'}</td>
              <td className="l">{mayRoles && m.id !== me.id ? <select className="input" style={{ height: 32 }} value={r ?? ''} onChange={(e) => setRole(m.id, e.target.value as AccountRole)} aria-label={`Role for ${m.name}`}><option value="">No access</option>{ROLES.map((x) => <option key={x}>{x}</option>)}</select> : r ?? '—'}</td>
              <td className="l small" style={{ whiteSpace: 'normal' }}>{r ? ROLE_PERMS[r].map((p) => PERM_LABEL[p]).join(' · ') : '—'}</td></tr>
          ); })}</tbody></table></div>
          {mayRoles && <div className="row" style={{ padding: '12px 20px', gap: 8 }}><span className="small muted grow">Add a Kato.8 teammate:</span><select className="input" style={{ height: 32 }} value="" onChange={(e) => e.target.value && setRole(e.target.value, 'Viewer')} aria-label="Add teammate"><option value="">Choose…</option>{s.members.filter((m) => !m.accountId && !a.roles[m.id]).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>}
        </section>
        <section className="card"><h2 className="h2">What each role can do</h2>
          <div className="table-wrap"><table className="data"><thead><tr><th className="l">Permission</th>{ROLES.map((r) => <th key={r} style={{ textAlign: 'center' }}>{r}</th>)}</tr></thead>
            <tbody>{Object.entries(PERM_LABEL).map(([p, l]) => <tr key={p}><td className="l">{l}</td>{ROLES.map((r) => <td key={r} style={{ textAlign: 'center' }}>{ROLE_PERMS[r].includes(p) ? '✓' : <span className="muted">·</span>}</td>)}</tr>)}</tbody></table></div>
        </section>
      </>}

      {tab === 'contracts' && (
        <section className="card flush"><div className="table-wrap"><table className="data" style={{ minWidth: 700 }}>
          <thead><tr><th className="l">Document</th><th className="l">Type</th><th className="l">Status</th><th className="l">Signed</th><th className="l">Expires</th><th>Value</th><th /></tr></thead>
          <tbody>{a.contracts.map((c) => { const expSoon = c.expires && c.expires < '2027-03-01'; return (
            <tr key={c.id}><td className="l"><span className="cell-main">{c.title}</span>{c.dealId && <a className="cell-sub" href={`#/deals/${c.dealId}`}>Deal</a>}</td><td className="l"><span className="tag">{c.kind}</span></td>
              <td className="l"><span className="tag" style={{ background: c.status === 'Signed' ? '#E8F3EC' : c.status === 'Out for signature' ? 'var(--amber-bg)' : 'var(--chip)' }}>{c.status}</span></td>
              <td className="l num">{c.signedAt ?? '—'}</td><td className="l num" style={{ color: expSoon ? 'var(--negative)' : undefined }}>{c.expires ?? '—'}{expSoon ? ' · renew soon' : ''}</td><td className="num">{c.value ? money(c.value) : '—'}</td>
              <td>{c.dealId && s.deals.find((d) => d.id === c.dealId)?.lines.length ? <button className="btn sm" onClick={() => setDoc(c.dealId!)}>View</button> : null}</td></tr>
          ); })}</tbody></table></div>
          {doc && <div style={{ padding: 20 }}><div className="row" style={{ marginBottom: 8 }}><b className="grow">Document</b><button className="btn sm" onClick={() => setDoc(null)}>Close</button></div><SowDoc d={s.deals.find((d) => d.id === doc)!} io /></div>}
        </section>
      )}

      {tab === 'safety' && (
        <section className="card">
          <div className="card-head"><div><h2 className="h2">Brand safety rules</h2><span className="card-sub">Applied to every creative and placement for {a.name}: upload checks, the in-game age gate and placement exclusions.</span></div>{!mayRules && <span className="tag">Read only for your role</span>}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
            <label className="field"><span className="lbl">Minimum player age</span><select className="input" disabled={!mayRules} value={R.minAge} onChange={(e) => setRules({ ...R, minAge: +e.target.value as BrandSafety['minAge'] })}>{[0, 13, 17, 18, 21].map((x) => <option key={x} value={x}>{x ? `${x}+` : 'All ages'}</option>)}</select></label>
            {listEdit('blockedCategories', 'Blocked content categories')}{listEdit('blockedKeywords', 'Blocked words in creatives')}{listEdit('excludedGames', 'Excluded games or levels')}{listEdit('competitorSeparation', 'Keep away from (competitors)')}
            <label className="row" style={{ gap: 10 }}><Switch on={R.requireApproval} label="Require client approval" onChange={(v) => mayRules && setRules({ ...R, requireApproval: v })} /><span className="small"><b>Require {a.name}’s approval</b> before a creative goes live</span></label>
          </div>
          <label className="field"><span className="lbl">Notes</span><textarea className="input" rows={2} disabled={!mayRules} value={R.notes} onChange={(e) => setRules({ ...R, notes: e.target.value })} /></label>
          {rules && <div className="row" style={{ gap: 8 }}><button className="btn primary" onClick={() => { set((x) => audit({ ...x, accounts: x.accounts.map((z) => (z.id === a.id ? { ...z, brandSafety: rules } : z)) }, 'Changed brand safety rules', `${a.name}: ${Object.keys(rules).filter((k) => JSON.stringify((rules as any)[k]) !== JSON.stringify((a.brandSafety as any)[k])).join(', ')}`, a.id)); setRules(null); toast('Rules saved and logged.'); }}>Save rules</button><button className="btn" onClick={() => setRules(null)}>Discard</button></div>}
          <p className="small muted" style={{ margin: 0 }}>Last changed: {(() => { const e = s.audit.find((x) => x.accountId === a.id && x.action === 'Changed brand safety rules'); return e ? `${memberName(s, e.actorId)}, ${ago(e.at)}` : 'not since the account was set up'; })()}.</p>
        </section>
      )}

      {tab === 'messages' && <section className="card"><ThreadView kind="account" refId={a.id} title={a.name} accountId={a.id} height={480} /></section>}
    </div>
  );
}

export function NotificationsPage() {
  const { s, set, me } = useStore();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const mine = s.notifications.filter((n) => n.userId === me.id && (!unreadOnly || !n.read));
  const kinds = Object.keys(KIND_LABEL) as NotifKind[];
  const setPref = (k: NotifKind, ch: 'app' | 'email', v: boolean) => set((x) => ({ ...x, notifPrefs: { ...x.notifPrefs, [me.id]: { ...x.notifPrefs[me.id], [k]: { ...prefFor(x, me.id, k), [ch]: v } } } }));
  return (
    <div className="page">
      <div className="page-head"><div><p className="eyebrow">{me.name}</p><h1 className="h1">Notifications</h1></div>
        <div className="row" style={{ gap: 8 }}><button className="btn" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(!unreadOnly)}>Unread only</button><button className="btn" onClick={() => set((x) => ({ ...x, notifications: x.notifications.map((n) => (n.userId === me.id ? { ...n, read: true } : n)) }))}>Mark all read</button></div></div>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <section className="card" style={{ flex: '2 1 480px', minWidth: 0 }}>
          {mine.length === 0 && <p className="muted" style={{ margin: 0 }}>You’re all caught up.</p>}
          <ul className="feed">{mine.map((n) => (
            <li key={n.id} style={{ background: n.read ? undefined : '#FDF6F8' }}><span className="tag">{KIND_LABEL[n.kind]}</span>
              <span className="grow">{n.link ? <a href={`#${n.link}`} onClick={() => set((x) => ({ ...x, notifications: x.notifications.map((y) => (y.id === n.id ? { ...y, read: true } : y)) }))} style={{ fontWeight: n.read ? 400 : 600 }}>{n.text}</a> : n.text}</span><span className="cell-sub">{ago(n.at)}</span></li>
          ))}</ul>
        </section>
        <section className="card" style={{ flex: '1 1 320px', minWidth: 0 }}>
          <h2 className="h2">How you’re notified</h2>
          <table className="data"><thead><tr><th className="l">About</th><th style={{ textAlign: 'center' }}>In app</th><th style={{ textAlign: 'center' }}>Email</th></tr></thead>
            <tbody>{kinds.map((k) => { const p = prefFor(s, me.id, k); return <tr key={k}><td className="l">{KIND_LABEL[k]}</td><td style={{ textAlign: 'center' }}><Switch on={p.app} label={`${KIND_LABEL[k]} in app`} onChange={(v) => setPref(k, 'app', v)} /></td><td style={{ textAlign: 'center' }}><Switch on={p.email} label={`${KIND_LABEL[k]} by email`} onChange={(v) => setPref(k, 'email', v)} /></td></tr>; })}</tbody></table>
          <span className="cell-sub">Emails go to {me.email}. Demo: they land in Team & admin → Email outbox instead of being sent.</span>
        </section>
      </div>
    </div>
  );
}
