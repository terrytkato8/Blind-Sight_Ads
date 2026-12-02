import { useState } from 'react';
import { newId } from '../data/seed';
import type { Deal, DealLine, DealStage } from '../data/types';
import { ago, money } from '../lib/format';
import { navigate } from '../lib/router';
import { accountOf, approveSow, audit, can, dealTotal, declineEnvelope, notify, sendEmail, sendSow, setStage, signEnvelope, visibleAccounts } from '../ops';
import { memberName, useStore } from '../store';
import { effectiveRate, itemFor, rateCardOf, type RateItem } from '../core/rates';
import { ThreadView } from '../components/Thread';
import { Avatar, Badge, Dialog, Empty } from '../components/ui';

const STAGES: DealStage[] = ['RFP', 'Proposal', 'SOW review', 'Approved', 'Signed', 'Live'];

export function DealsPage() {
  const { s, me, act } = useStore();
  const [adding, setAdding] = useState(false);
  const accs = visibleAccounts(s, me).map((a) => a.id);
  const deals = s.deals.filter((d) => d.workspaceId === s.workspaceId && (accs.includes(d.accountId) || accs.includes(d.studioId)));
  const open = deals.filter((d) => d.stage !== 'Live' && d.stage !== 'Lost');
  return (
    <div className="page" style={{ maxWidth: 1600 }}>
      <div className="page-head">
        <div><p className="eyebrow">{open.length} open · {money(open.reduce((t, d) => t + (d.lines.length ? dealTotal(d) : d.rfp.budget), 0))} in the pipeline</p><h1 className="h1">Deals</h1></div>
        {!me.accountId && <button className="btn primary" onClick={() => setAdding(true)}>+ New RFP</button>}
      </div>
      <p className="small muted" style={{ margin: '-12px 0 0' }}>RFP → proposal → SOW. When the advertiser approves the SOW, the IO goes out for e-signature and the invoice, prepaid budget, studio payouts, campaign and calendar dates are created automatically.</p>
      <div className="pipeline">
        {STAGES.map((st) => { const list = deals.filter((d) => d.stage === st); return (
          <section key={st} className="lane" aria-label={st}>
            <h3><span>{st}</span><span className="num">{list.length}</span></h3>
            {list.map((d) => { const a = accountOf(s, d.accountId); return (
              <a key={d.id} href={`#/deals/${d.id}`} className="card" style={{ padding: 12, gap: 6, textDecoration: 'none', color: 'var(--ink)' }}>
                <span className="row small" style={{ gap: 6 }}><span style={{ width: 10, height: 10, background: a?.color }} />{a?.name}</span>
                <b style={{ fontSize: 13, lineHeight: '18px' }}>{d.name}</b>
                <span className="row small"><span className="num">{money(d.lines.length ? dealTotal(d) : d.rfp.budget)}</span><span className="ml-auto muted">{d.rfp.flightStart.slice(5)} → {d.rfp.flightEnd.slice(5)}</span></span>
                {d.stage === 'SOW review' && <span className="tag" style={{ background: 'var(--amber-bg)', alignSelf: 'flex-start' }}>Waiting on client approval</span>}
                {d.stage === 'Approved' && <span className="tag" style={{ background: 'var(--amber-bg)', alignSelf: 'flex-start' }}>IO out for signature</span>}
              </a>
            ); })}
          </section>
        ); })}
      </div>
      {deals.length === 0 && <Empty title="No deals yet">RFPs from advertisers show up here.</Empty>}
      {adding && <NewRfp onClose={() => setAdding(false)} />}
    </div>
  );
}

function NewRfp({ onClose }: { onClose: () => void }) {
  const { s, set, me, toast, act } = useStore();
  const advs = s.accounts.filter((a) => a.kind === 'advertiser' && a.workspaceId === s.workspaceId), studios = s.accounts.filter((a) => a.kind === 'studio');
  const [f, setF] = useState({ accountId: advs[0]?.id, studioId: studios[0]?.id, name: '', brief: '', budget: '20000', flightStart: '2027-02-01', flightEnd: '2027-03-31', due: '2026-12-10' });
  const up = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = () => {
    const d: Deal = { id: newId('deal'), workspaceId: s.workspaceId, accountId: f.accountId!, studioId: f.studioId!, name: f.name.trim(), stage: 'RFP', ownerId: me.id, createdAt: Date.now(),
      rfp: { received: '2026-12-01', due: f.due, brief: f.brief, budget: Number(f.budget) || 0, flightStart: f.flightStart, flightEnd: f.flightEnd, objectives: [] }, lines: [], terms: '', history: [{ at: Date.now(), byId: me.id, text: 'RFP logged' }] };
    act('createRfp', { id: d.id, accountId: f.accountId!, studioId: f.studioId!, name: d.name, brief: f.brief, budget: Number(f.budget) || 0, flightStart: f.flightStart, flightEnd: f.flightEnd, due: f.due });
    toast('RFP logged. Its response deadline is on the calendar.'); onClose(); navigate(`/deals/${d.id}`);
  };
  return (
    <Dialog title="New RFP" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.name.trim()} onClick={save}>Log RFP</button></>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px,1fr))', gap: 12 }}>
        <label className="field"><span className="lbl">Advertiser</span><select className="input" value={f.accountId} onChange={(e) => up('accountId', e.target.value)}>{advs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="field"><span className="lbl">Studio / game</span><select className="input" value={f.studioId} onChange={(e) => up('studioId', e.target.value)}>{studios.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.games?.join(', ')}</option>)}</select></label>
      </div>
      <label className="field"><span className="lbl">Deal name</span><input className="input" autoFocus value={f.name} onChange={(e) => up('name', e.target.value)} placeholder="Lumen — Spring audio takeover" /></label>
      <label className="field"><span className="lbl">Brief</span><textarea className="input" rows={3} value={f.brief} onChange={(e) => up('brief', e.target.value)} /></label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px,1fr))', gap: 12 }}>
        <label className="field"><span className="lbl">Budget (USD)</span><input className="input num" value={f.budget} onChange={(e) => up('budget', e.target.value.replace(/[^0-9]/g, ''))} /></label>
        <label className="field"><span className="lbl">Flight start</span><input className="input" type="date" value={f.flightStart} onChange={(e) => up('flightStart', e.target.value)} /></label>
        <label className="field"><span className="lbl">Flight end</span><input className="input" type="date" value={f.flightEnd} onChange={(e) => up('flightEnd', e.target.value)} /></label>
        <label className="field"><span className="lbl">Response due</span><input className="input" type="date" value={f.due} onChange={(e) => up('due', e.target.value)} /></label>
      </div>
    </Dialog>
  );
}

export function DealDetail({ id }: { id: string }) {
  const { s, set, me, toast, act, api } = useStore();
  const d = s.deals.find((x) => x.id === id);
  const [lines, setLines] = useState<DealLine[] | null>(null);
  const [terms, setTerms] = useState<string | null>(null);
  const [signing, setSigning] = useState<number | null>(null);
  const [changes, setChanges] = useState(false);
  if (!d) return <div className="page"><Empty title="Deal not found" action={<a className="btn" href="#/deals">All deals</a>} /></div>;
  const acc = accountOf(s, d.accountId)!, studio = accountOf(s, d.studioId)!;
  const staff = !me.accountId;
  const editable = staff && (d.stage === 'RFP' || d.stage === 'Proposal');
  // Proposals are priced from the rate card: this advertiser's negotiated price, or the card less their discount or volume tier.
  const card = rateCardOf(s);
  const priced = (i: RateItem) => effectiveRate(s, acc.id, i, d.rfp.budget);
  const lineFrom = (i: RateItem, units?: number): DealLine => ({ id: newId('l'), placement: i.placement, format: i.format, pricing: i.pricing, units: units ?? (i.pricing === 'CPM' ? 500000 : 1), rate: priced(i).rate });
  const L = lines ?? d.lines, T = terms ?? d.terms;
  const total = dealTotal({ ...d, lines: L });
  const canApprove = can(s, me.id, 'approve', acc.id) && !!me.accountId;
  const g = d.generated;
  const save = (patch: Partial<Deal>) => act('updateDeal', { id: d.id, lines: patch.lines ?? d.lines, terms: patch.terms ?? d.terms });
  const commit = () => { if (lines || terms != null) { save({ lines: L, terms: T }); setLines(null); setTerms(null); } };
  const si = d.envelope?.signers.findIndex((x) => x.status === 'sent' || x.status === 'viewed') ?? -1;
  const mySign = si >= 0 && d.envelope!.signers[si].memberId === me.id;
  // With DocuSign connected, signing happens in DocuSign's session; its webhook updates the deal.
  const startSigning = async (i: number) => {
    if (api?.cfg.esign === 'docusign') {
      try { const r = await api.call<{ url?: string }>('POST', `/v1/console/deals/${d.id}/signing-url`, {}); if (r.url) { location.href = r.url; return; } } catch (e: any) { toast(e.message); return; }
    }
    setSigning(i);
  };

  return (
    <div className="page">
      <p className="crumbs"><a href="#/deals">Deals</a> / <a href={`#/accounts/${acc.id}`}>{acc.name}</a></p>
      <div className="row wrap" style={{ gap: 12 }}>
        <h1 className="h1" style={{ fontSize: 30 }}>{d.name}</h1>
        <span className="tag" style={{ background: 'var(--blush)', fontSize: 12 }}>{d.stage}</span>
        <span className="ml-auto row small"><Avatar sm m={s.members.find((m) => m.id === d.ownerId)} />Owner {memberName(s, d.ownerId)}</span>
      </div>
      <div className="stepper" aria-label="Deal stage">{STAGES.map((st, i) => <span key={st} className={i < STAGES.indexOf(d.stage) ? 'done' : i === STAGES.indexOf(d.stage) ? 'cur' : ''}>{st}</span>)}</div>

      <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div className="stack" style={{ flex: '2 1 560px', minWidth: 0 }}>
          <section className="card">
            <div className="card-head"><h2 className="h2">RFP</h2><span className="card-sub">Received {d.rfp.received} · response due {d.rfp.due}</span></div>
            <p style={{ margin: 0, lineHeight: '21px' }}>{d.rfp.brief || <span className="muted">No brief.</span>}</p>
            <div className="row wrap small" style={{ gap: 18 }}><span>Budget <b className="num">{money(d.rfp.budget)}</b></span><span>Flight <b className="num">{d.rfp.flightStart} → {d.rfp.flightEnd}</b></span><span>Game <b>{studio.games?.join(', ')}</b> ({studio.rating})</span>{d.rfp.objectives.length > 0 && <span>Goals <b>{d.rfp.objectives.join(', ')}</b></span>}</div>
          </section>

          <section className="card">
            <div className="card-head"><h2 className="h2">{d.stage === 'RFP' || d.stage === 'Proposal' ? 'Proposal' : 'Statement of work'}</h2>
              {editable && <span className="row" style={{ gap: 6 }}>
                {L.some((l) => { const i = itemFor(s, l.placement); return i && priced(i).rate !== l.rate; }) && <button className="btn sm" onClick={() => setLines(L.map((l) => { const i = itemFor(s, l.placement); return i ? { ...l, rate: priced(i).rate, pricing: i.pricing } : l; }))}>Price from rate card</button>}
                <button className="btn sm" disabled={!card.items.length} onClick={() => setLines([...L, lineFrom(card.items[0])])}>+ Line</button></span>}</div>
            {L.length === 0 ? <p className="muted" style={{ margin: 0 }}>No line items yet.{editable ? ' Add placements to build the proposal.' : ''}</p> : (
              <div className="table-wrap"><table className="data" style={{ minWidth: 640 }}>
                <thead><tr><th className="l">Placement</th><th className="l">Format</th><th className="l">Pricing</th><th>Units</th><th>Rate</th><th>Amount</th>{editable && <th />}</tr></thead>
                <tbody>{L.map((l, i) => { const up = (p: Partial<DealLine>) => setLines(L.map((x, j) => (j === i ? { ...x, ...p } : x))); return (
                  <tr key={l.id}>
                    <td className="l">{editable ? <select className="input" style={{ height: 32 }} value={l.placement} onChange={(e) => { const i = itemFor(s, e.target.value); up(i ? { ...lineFrom(i, l.pricing === i.pricing ? l.units : undefined), id: l.id } : { placement: e.target.value }); }}>{[...new Set([l.placement, ...card.items.map((i) => i.placement)])].map((p) => <option key={p}>{p}</option>)}</select> : l.placement}</td>
                    <td className="l">{editable ? <input className="input" style={{ height: 32, width: 120 }} value={l.format} onChange={(e) => up({ format: e.target.value })} /> : l.format}</td>
                    <td className="l">{editable ? <select className="input" style={{ height: 32 }} value={l.pricing} onChange={(e) => up({ pricing: e.target.value as DealLine['pricing'] })}><option>CPM</option><option>Flat</option></select> : l.pricing}</td>
                    <td className="num">{editable ? <input className="input num" style={{ height: 32, width: 110, textAlign: 'right' }} value={l.units} onChange={(e) => up({ units: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 })} /> : l.pricing === 'Flat' ? '—' : l.units.toLocaleString('en-US')}</td>
                    <td className="num">{editable ? <><input className="input num" style={{ height: 32, width: 80, textAlign: 'right' }} value={l.rate} onChange={(e) => up({ rate: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })} />{(() => { const i = itemFor(s, l.placement); if (!i) return null; const e = priced(i); return <span className="cell-sub" style={{ display: 'block', color: l.rate !== e.rate ? 'var(--amber-ink)' : undefined }} title={e.label}>{l.rate !== e.rate ? `rate card $${e.rate}` : e.source === 'card' ? 'card rate' : e.source === 'negotiated' ? 'negotiated' : `${Math.round(e.discount * 100)}% off $${i.rate}`}</span>; })()}</> : `$${l.rate}${l.pricing === 'CPM' ? ' CPM' : ''}`}</td>
                    <td className="num">{money(l.pricing === 'CPM' ? (l.units / 1000) * l.rate : l.rate * l.units)}</td>
                    {editable && <td><button className="btn sm ghost" aria-label="Remove line" onClick={() => setLines(L.filter((_, j) => j !== i))}>✕</button></td>}
                  </tr>
                ); })}
                  <tr className="total"><td className="l" colSpan={5}>Total</td><td className="num">{money(total)}</td>{editable && <td />}</tr></tbody>
              </table></div>
            )}
            <label className="field"><span className="lbl">Terms</span>
              {editable ? <textarea className="input" rows={2} value={T} onChange={(e) => setTerms(e.target.value)} placeholder="Payment terms, measurement, make-goods" /> : <p style={{ margin: 0 }} className="small">{T || '—'}</p>}</label>
            {total > d.rfp.budget * 1.05 && L.length > 0 && <p className="small" style={{ margin: 0, color: 'var(--amber-ink)' }}>Over the RFP budget by {money(total - d.rfp.budget)}.</p>}
            {staff && (
              <div className="row wrap" style={{ gap: 8 }}>
                {(lines || terms != null) && <button className="btn" onClick={commit}>Save changes</button>}
                {d.stage === 'RFP' && <button className="btn primary" disabled={!L.length} onClick={() => { commit(); act('sendProposal', { id: d.id }); toast('Proposal sent to the advertiser.'); }}>Send proposal</button>}
                {d.stage === 'Proposal' && <button className="btn primary" disabled={!L.length} onClick={() => { commit(); act('sendSow', { id: d.id }); toast('SOW sent for approval.'); }}>Send SOW for approval</button>}
              </div>
            )}
          </section>

          {d.stage === 'SOW review' && (
            <section className="card" style={{ borderColor: 'var(--pink)' }}>
              <div className="card-head"><h2 className="h2">SOW waiting for approval</h2><span className="card-sub">Approver: {s.members.filter((m) => m.accountId === acc.id && can(s, m.id, 'approve', acc.id)).map((m) => m.name).join(', ') || acc.billingEmail}</span></div>
              <SowDoc d={d} />
              {canApprove ? (
                <div className="row wrap" style={{ gap: 8 }}>
                  <button className="btn primary lg" onClick={() => { act('approveSow', { id: d.id }); toast('SOW approved. IO sent for signature; invoice, payouts and campaign created.'); }}>Approve SOW · {money(total)}</button>
                  <button className="btn lg" onClick={() => setChanges(true)}>Request changes</button>
                </div>
              ) : <p className="small muted" style={{ margin: 0 }}>Only {acc.name}’s approvers can approve this.{staff ? ' Demo: switch to their contact in the account menu (top right) to approve as the client.' : ''}</p>}
              <p className="small muted" style={{ margin: 0 }}>Approving creates, automatically: the IO for e-signature (DocuSign), invoice {acc.paymentTerms === 'Prepaid' ? 'and prepaid budget (funding starts the campaign)' : `(net 30)`}, {studio.name}’s payout statements at {Math.round((studio.revShare ?? 0.7) * 100)}% revenue share, a draft campaign on the in-game arm, a deal thread, and calendar dates.</p>
            </section>
          )}

          {g && (
            <section className="card">
              <div className="card-head"><h2 className="h2">Created when the SOW was approved</h2></div>
              <ul className="feed">
                <li>✎<span className="grow">IO e-signature (DocuSign {d.envelope?.id}) · <b>{d.envelope?.status}</b></span></li>
                {(() => { const inv = s.invoices.find((x) => x.id === g.invoiceId); return inv && <li>$<span className="grow">Invoice <a href="#/billing?tab=invoices">{inv.number}</a> · {money(inv.amount)} · due {inv.due}</span><Badge status={inv.status === 'Paid' ? 'Approved' : inv.status === 'Overdue' ? 'Rejected' : 'In review'} /><span className="cell-sub">{inv.status}</span></li>; })()}
                {(() => { const pp = s.prepaids.find((x) => x.id === g.prepaidId); return pp && acc.paymentTerms === 'Prepaid' && <li>▣<span className="grow">Prepaid budget <a href="#/billing?tab=prepaid">{money(pp.funded)} funded of {money(pp.committed)}</a></span><span className="cell-sub">{pp.status}</span></li>; })()}
                <li>⇄<span className="grow">{g.payoutIds.length} payout statement(s) for <a href="#/billing?tab=payouts">{studio.name}</a> · {money(s.payouts.filter((p) => g.payoutIds.includes(p.id)).reduce((t, p) => t + p.net, 0))} net</span></li>
                <li>◎<span className="grow">Campaign <a href={`#/campaigns/${g.campaignId}`}>{s.campaigns.find((c) => c.id === g.campaignId)?.name}</a> · {s.campaigns.find((c) => c.id === g.campaignId)?.status}</span></li>
                <li>▦<span className="grow">Calendar: <a href="#/calendar">flight {d.rfp.flightStart} → {d.rfp.flightEnd}, creative deadline, invoice due, payout dates</a></span></li>
              </ul>
            </section>
          )}

          {d.envelope && (
            <section className="card">
              <div className="card-head"><h2 className="h2">Insertion order · e-signature</h2><span className="row small" style={{ gap: 6 }}><span className="tag" style={{ background: '#FFE01B' }}>DocuSign</span>Envelope {d.envelope.id} · {d.envelope.status}</span></div>
              <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {d.envelope.signers.map((x, i) => (
                  <li key={i} className="row" style={{ gap: 10, padding: 10, border: '1px solid var(--line)', borderRadius: 4 }}>
                    <span className="stepn">{i + 1}</span>
                    <span className="grow"><b>{x.name}</b> · {x.role}<br /><span className="cell-sub">{x.email}</span></span>
                    {x.status === 'signed' ? <span className="small"><span className="sig" style={{ fontSize: 20 }}>{x.signature}</span><br /><span className="cell-sub">Signed {x.signedAt ? ago(x.signedAt) : ''}</span></span>
                      : <span className="tag" style={{ background: x.status === 'declined' ? '#FDEBE3' : x.status === 'waiting' ? 'var(--chip)' : 'var(--amber-bg)' }}>{x.status === 'waiting' ? 'Waiting for signer ' + i : x.status === 'sent' ? 'Sent · awaiting signature' : x.status}</span>}
                    {i === si && x.memberId === me.id && <button className="btn primary" onClick={() => startSigning(i)}>Review and sign</button>}
                  </li>
                ))}
              </ol>
              {si >= 0 && !mySign && <p className="small muted" style={{ margin: 0 }}>Waiting for {d.envelope.signers[si].name}. {staff ? <><button className="btn sm" onClick={() => { act('remindSigner', { id: d.id }); toast(`Reminder emailed to ${d.envelope!.signers[si].email}.`); }}>Send reminder</button> Demo: switch to {d.envelope.signers[si].name} to sign.</> : ''}</p>}
              {d.stage === 'Signed' && staff && <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={() => { act('markLive', { id: d.id }); toast('Deal is live.'); }}>Mark live</button>}
            </section>
          )}
        </div>

        <div className="stack" style={{ flex: '1 1 320px', minWidth: 0 }}>
          <section className="card">
            <h2 className="h2">Messages</h2>
            <ThreadView kind="deal" refId={d.id} title={d.name} accountId={acc.id} height={320} compact />
          </section>
          <section className="card">
            <h2 className="h2">History</h2>
            <ul className="feed">{[...d.history].reverse().map((h, i) => <li key={i}><Avatar sm m={s.members.find((m) => m.id === h.byId)} /><span className="grow">{h.text}</span><span className="cell-sub">{ago(h.at)}</span></li>)}</ul>
          </section>
        </div>
      </div>
      {signing != null && <SignDialog d={d} idx={signing} onClose={() => setSigning(null)} />}
      {changes && <ChangesDialog d={d} onClose={() => setChanges(false)} />}
    </div>
  );
}

/** The SOW / IO as the client sees it. */
export function SowDoc({ d, io }: { d: Deal; io?: boolean }) {
  const { s, act } = useStore();
  const acc = accountOf(s, d.accountId)!, studio = accountOf(s, d.studioId)!;
  return (
    <div className="doc">
      <h3>{io ? 'Insertion order' : 'Statement of work'} · {d.name}</h3>
      <p className="small muted" style={{ margin: '0 0 12px' }}>Between Kato.8 Ads (“Kato.8”) and {acc.name} (“Advertiser”), under the master services agreement. Inventory in {studio.games?.join(', ')} ({studio.rating}), published by {studio.name}.</p>
      <table className="data" style={{ marginBottom: 12 }}><thead><tr><th className="l">Placement</th><th className="l">Format</th><th>Quantity</th><th>Amount</th></tr></thead>
        <tbody>{d.lines.map((l) => <tr key={l.id}><td className="l">{l.placement}</td><td className="l">{l.format}</td><td className="num">{l.pricing === 'CPM' ? `${l.units.toLocaleString('en-US')} at $${l.rate} CPM` : 'Flat fee'}</td><td className="num">{money(l.pricing === 'CPM' ? (l.units / 1000) * l.rate : l.rate * l.units)}</td></tr>)}
          <tr className="total"><td className="l" colSpan={3}>Total</td><td className="num">{money(dealTotal(d))}</td></tr></tbody></table>
      <p style={{ margin: '0 0 6px' }}><b>Flight</b> {d.rfp.flightStart} to {d.rfp.flightEnd}. <b>Payment</b> {acc.paymentTerms === 'Prepaid' ? 'prepaid before the flight starts' : 'net 30 from invoice'}.</p>
      <p style={{ margin: 0 }}><b>Terms</b> {d.terms || 'Standard terms.'} Brand safety: {acc.brandSafety.minAge ? `players ${acc.brandSafety.minAge}+ only; ` : ''}{acc.brandSafety.blockedCategories.length ? `no ${acc.brandSafety.blockedCategories.join(', ').toLowerCase()}` : 'standard rules'}.</p>
    </div>
  );
}

function SignDialog({ d, idx, onClose }: { d: Deal; idx: number; onClose: () => void }) {
  const { set, toast, act } = useStore();
  const signer = d.envelope!.signers[idx];
  const [name, setName] = useState(signer.name);
  const [agree, setAgree] = useState(false);
  const [decline, setDecline] = useState<string | null>(null);
  return (
    <Dialog wide title={<span className="row"><span className="tag" style={{ background: '#FFE01B' }}>DocuSign</span>{d.envelope!.subject}</span>} onClose={onClose} footer={decline != null ? <>
      <input className="input grow" autoFocus placeholder="Reason for declining" value={decline} onChange={(e) => setDecline(e.target.value)} />
      <button className="btn" onClick={() => setDecline(null)}>Back</button>
      <button className="btn danger" disabled={!decline.trim()} onClick={() => { act('declineEnvelope', { id: d.id, idx, reason: decline.trim() }); toast('Declined. The deal owner was notified.'); onClose(); }}>Decline to sign</button>
    </> : <>
      <button className="btn ghost" onClick={() => setDecline('')}>Decline</button><span className="grow" />
      <button className="btn" onClick={onClose}>Finish later</button>
      <button className="btn primary" disabled={!agree || !name.trim()} onClick={() => { act('signEnvelope', { id: d.id, idx, signature: name.trim() }); toast('Signed. A copy is in Contracts.'); onClose(); }}>Adopt and sign</button>
    </>}>
      <SowDoc d={d} io />
      <div className="row wrap" style={{ gap: 16, alignItems: 'flex-end' }}>
        <label className="field grow"><span className="lbl">Type your name to sign as {signer.role.toLowerCase()}</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div style={{ minWidth: 220, borderBottom: '2px solid var(--ink)', padding: '0 8px' }}><span className="sig">{name}</span></div>
      </div>
      <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ width: 18, height: 18, accentColor: '#E57890' }} />I agree to use electronic records and signatures, and this is my legal signature.</label>
      <p className="cell-sub" style={{ margin: 0 }}>Demo: signing happens in Kato.8 Ads. In production this opens DocuSign’s signing session for the envelope, and DocuSign Connect reports the result back.</p>
    </Dialog>
  );
}

function ChangesDialog({ d, onClose }: { d: Deal; onClose: () => void }) {
  const { set, toast, act } = useStore();
  const [text, setText] = useState('');
  return (
    <Dialog title="Request changes to the SOW" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!text.trim()} onClick={() => {
      act('requestSowChanges', { id: d.id, text: text.trim() });
      toast('Sent back to the deal owner.'); onClose(); }}>Send</button></>}>
      <textarea className="input" rows={4} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="What should change?" />
    </Dialog>
  );
}
