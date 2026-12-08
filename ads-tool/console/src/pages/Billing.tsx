import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/api';
import { newId } from '../data/seed';
import type { Invoice, PaymentMethod, Prepaid } from '../data/types';
import { ago, money } from '../lib/format';
import { downloadXlsx, slug } from '../lib/export';
import { navigate, useRoute } from '../lib/router';
import { accountOf, audit, can, payInvoice, settleAch, statementSheet, topUp, visibleAccounts } from '../ops';
import { useStore } from '../store';
import { Dialog, Empty } from '../components/ui';

const TABS = [['overview', 'Overview'], ['invoices', 'Invoices'], ['prepaid', 'Prepaid budgets'], ['methods', 'Payment methods'], ['payments', 'Payments'], ['payouts', 'Studio payouts']] as const;
const STATUS_BG: Record<string, string> = { Paid: '#E8F3EC', Succeeded: '#E8F3EC', Open: 'var(--blush)', Processing: 'var(--teal-soft)', Overdue: '#FDEBE3', Failed: '#FDEBE3', Draft: 'var(--chip)', Void: 'var(--chip)', Scheduled: 'var(--teal-soft)', Funded: '#E8F3EC', 'Low balance': 'var(--amber-bg)', 'Awaiting funds': 'var(--amber-bg)', Closed: 'var(--chip)' };
const Pill = ({ s }: { s: string }) => <span className="tag" style={{ background: STATUS_BG[s] ?? 'var(--chip)' }}>{s}</span>;

export function BillingPage() {
  const { s, set, me, toast, act, api } = useStore();
  const { query } = useRoute();
  const tab = query.get('tab') ?? 'overview';
  const accs = visibleAccounts(s, me);
  const [accF, setAccF] = useState(me.accountId ?? '');
  const ids = (accF ? accs.filter((a) => a.id === accF) : accs).map((a) => a.id);
  const invoices = s.invoices.filter((i) => ids.includes(i.accountId));
  const prepaids = s.prepaids.filter((p) => ids.includes(p.accountId) && (accountOf(s, p.accountId)?.paymentTerms === 'Prepaid' || !p.dealId));
  const payouts = s.payouts.filter((p) => ids.includes(p.studioId) || (!me.accountId && !accF));
  const methods = s.methods.filter((m) => ids.includes(m.accountId));
  const payments = s.payments.filter((p) => ids.includes(p.accountId));
  const [paying, setPaying] = useState<{ invoice?: Invoice; prepaid?: Prepaid } | null>(null);
  const [adding, setAdding] = useState(false);
  const isStudio = me.accountId && accountOf(s, me.accountId)?.kind === 'studio';
  const owed = invoices.filter((i) => i.status === 'Open' || i.status === 'Overdue');
  const setTab = (t: string) => navigate(`/billing${t === 'overview' ? '' : `?tab=${t}`}`);
  return (
    <div className="page">
      <div className="page-head">
        <div><p className="eyebrow">{me.accountId ? accountOf(s, me.accountId)?.name : 'All accounts'} · payment portal</p><h1 className="h1">Billing</h1></div>
        {!me.accountId && <label className="row small" style={{ gap: 8 }}>Account<select className="input" value={accF} onChange={(e) => setAccF(e.target.value)}><option value="">All accounts</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
      </div>
      <div role="tablist" className="tabs" style={{ borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
        {TABS.filter(([k]) => !(isStudio && ['invoices', 'prepaid', 'methods'].includes(k))).map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'overview' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
          {!isStudio && <div className="card"><span className="lbl">Due now</span><span className="num" style={{ fontSize: 28, fontWeight: 600 }}>{money(owed.reduce((t, i) => t + i.amount, 0))}</span><span className="small muted">{owed.length} open invoice(s){owed.some((i) => i.status === 'Overdue') ? ', one overdue' : ''}</span>{owed[0] && <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={() => setPaying({ invoice: owed[0] })}>Pay {owed[0].number}</button>}</div>}
          {!isStudio && prepaids.map((p) => <PrepaidCard key={p.id} p={p} onTopUp={() => setPaying({ prepaid: p })} />)}
          {payouts.filter((p) => p.status !== 'Paid').slice(0, 2).map((p) => <div key={p.id} className="card"><span className="lbl">Next payout · {accountOf(s, p.studioId)?.name}</span><span className="num" style={{ fontSize: 28, fontWeight: 600 }}>{money(p.net)}</span><span className="small muted">{p.period} · pays {p.payDate}</span></div>)}
          <div className="card"><span className="lbl">Paid in the last 90 days</span><span className="num" style={{ fontSize: 28, fontWeight: 600 }}>{money(payments.filter((p) => p.status === 'Succeeded' && Date.now() - p.at < 90 * 864e5).reduce((t, p) => t + p.amount, 0))}</span><span className="small muted">{payments.length} payment(s)</span></div>
        </div>
      )}

      {tab === 'invoices' && (
        <section className="card flush"><div className="table-wrap"><table className="data" style={{ minWidth: 760 }}>
          <thead><tr><th className="l">Invoice</th><th className="l">Account</th><th className="l">Issued</th><th className="l">Due</th><th>Amount</th><th className="l">Status</th><th /></tr></thead>
          <tbody>{invoices.length === 0 && <tr><td colSpan={7} className="l muted">No invoices.</td></tr>}
            {invoices.map((i) => (
              <tr key={i.id}><td className="l"><span className="cell-main">{i.number}</span><span className="cell-sub">{i.lines[0]?.desc}{i.dealId ? <> · <a href={`#/deals/${i.dealId}`}>deal</a></> : ''}</span></td>
                <td className="l">{accountOf(s, i.accountId)?.name}</td><td className="l num">{i.issued}</td><td className="l num">{i.due}</td><td className="num">{money(i.amount)}</td>
                <td className="l"><Pill s={i.status} />{i.method && <span className="cell-sub"> · {i.method}</span>}</td>
                <td>{(i.status === 'Open' || i.status === 'Overdue') && can(s, me.id, 'pay', i.accountId) && <button className="btn sm primary" onClick={() => setPaying({ invoice: i })}>Pay</button>}
                  <button className="btn sm ghost" onClick={() => downloadXlsx([{ name: i.number, formats: ['text', 'money'], rows: [['Invoice', i.number], ['Account', accountOf(s, i.accountId)?.name ?? ''], ['Issued', i.issued], ['Due', i.due], [], ['Description', 'Amount'], ...i.lines.map((l) => [l.desc, l.amount]), ['Total', i.amount], ['Status', i.status]] }], slug(i.number))}>Download</button></td></tr>
            ))}</tbody></table></div></section>
      )}

      {tab === 'prepaid' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
          {prepaids.length === 0 ? <Empty title="No prepaid budgets">Accounts on prepaid terms get a budget automatically when their SOW is approved.</Empty> : prepaids.map((p) => <PrepaidCard key={p.id} p={p} onTopUp={() => setPaying({ prepaid: p })} />)}
        </div>
      )}

      {tab === 'methods' && (
        <section className="card">
          <div className="card-head"><h2 className="h2">Saved payment methods</h2>{(me.accountId ? can(s, me.id, 'pay', me.accountId) : true) && <button className="btn primary" onClick={() => setAdding(true)}>+ Add card or bank account</button>}</div>
          {methods.length === 0 && <p className="muted" style={{ margin: 0 }}>None saved.</p>}
          {methods.map((m) => (
            <div key={m.id} className="row" style={{ gap: 12, padding: 12, border: '1px solid var(--line)', borderRadius: 4 }}>
              <span className="tag" style={{ background: m.kind === 'card' ? 'var(--blush)' : 'var(--teal-soft)' }}>{m.kind === 'card' ? 'Card' : 'ACH'}</span>
              <span className="grow"><b>{m.label}</b><br /><span className="cell-sub">{accountOf(s, m.accountId)?.name} · {m.detail}</span></span>
              {m.isDefault ? <span className="small muted">Default</span> : <button className="btn sm" onClick={() => act('setDefaultMethod', { id: m.id })}>Make default</button>}
              <button className="btn sm ghost" onClick={() => { act('removeMethod', { id: m.id }); toast('Removed.'); }}>Remove</button>
            </div>
          ))}
        </section>
      )}

      {tab === 'payments' && (
        <section className="card flush"><div className="table-wrap"><table className="data" style={{ minWidth: 680 }}>
          <thead><tr><th className="l">When</th><th className="l">Account</th><th className="l">For</th><th className="l">Method</th><th>Amount</th><th className="l">Status</th><th /></tr></thead>
          <tbody>{payments.map((p) => (
            <tr key={p.id}><td className="l">{ago(p.at)}</td><td className="l">{accountOf(s, p.accountId)?.name}</td><td className="l">{p.invoiceId ? s.invoices.find((i) => i.id === p.invoiceId)?.number : 'Prepaid top-up'}</td><td className="l">{p.method}</td><td className="num">{money(p.amount)}</td><td className="l"><Pill s={p.status} /></td>
              <td>{p.status === 'Processing' && !me.accountId && (!api || api.cfg.payments === 'test') && <button className="btn sm" title="ACH debits settle in 3–5 business days; demo shortcut" onClick={() => { act('settleAch', { paymentId: p.id }); toast('ACH settled.'); }}>Mark settled</button>}</td></tr>
          ))}</tbody></table></div></section>
      )}

      {tab === 'payouts' && (
        <section className="card flush"><div className="table-wrap"><table className="data" style={{ minWidth: 760 }}>
          <thead><tr><th className="l">Studio</th><th className="l">Period</th><th>Gross revenue</th><th>Share</th><th>Net payout</th><th className="l">Pays</th><th className="l">Status</th><th /></tr></thead>
          <tbody>{payouts.length === 0 && <tr><td colSpan={8} className="l muted">No payout statements.</td></tr>}
            {payouts.map((p) => (
              <tr key={p.id}><td className="l"><span className="cell-main">{accountOf(s, p.studioId)?.name}</span><span className="cell-sub">{p.lines.map((l) => l.item).join(', ')}</span></td><td className="l">{p.period}</td>
                <td className="num">{money(p.gross)}</td><td className="num">{Math.round(p.share * 100)}%</td><td className="num" style={{ fontWeight: 700 }}>{money(p.net)}</td><td className="l num">{p.payDate}</td><td className="l"><Pill s={p.status} /></td>
                <td><button className="btn sm" onClick={() => downloadXlsx([statementSheet(p, accountOf(s, p.studioId)?.name ?? '')], `payout-${slug(accountOf(s, p.studioId)?.name ?? '')}-${slug(p.period)}`)}>Statement</button>
                  {!me.accountId && p.status === 'Scheduled' && <button className="btn sm ghost" onClick={() => { act('releasePayout', { id: p.id }); toast('Payout released.'); }}>Release</button>}</td></tr>
            ))}</tbody></table></div>
          <p className="small muted" style={{ margin: 0, padding: '12px 20px' }}>Statements are generated per month of each flight when an SOW is approved, at the studio’s revenue share, and paid 45 days after the month starts.</p></section>
      )}
      {paying && <PayDialog {...paying} onClose={() => setPaying(null)} />}
      {adding && <MethodDialog accountId={me.accountId ?? accF ?? accs.find((a) => a.kind === 'advertiser')?.id ?? ''} onClose={() => setAdding(false)} />}
    </div>
  );
}

function PrepaidCard({ p, onTopUp }: { p: Prepaid; onTopUp: () => void }) {
  const { s, me, act } = useStore();
  const left = p.funded - p.spent, pct = p.committed ? Math.min(100, (p.spent / p.committed) * 100) : 0, fpct = p.committed ? Math.min(100, (p.funded / p.committed) * 100) : 100;
  return (
    <div className="card">
      <div className="row"><span className="lbl grow">Prepaid budget · {accountOf(s, p.accountId)?.name}</span><Pill s={p.status} /></div>
      <span className="num" style={{ fontSize: 28, fontWeight: 600 }}>{money(left)} <span className="small muted">left</span></span>
      <div className="meter" role="img" aria-label={`${Math.round(pct)}% spent, ${Math.round(fpct)}% funded`}><span style={{ width: `${pct}%`, background: 'var(--teal)' }} /><span style={{ width: `${Math.max(0, fpct - pct)}%`, background: 'var(--teal-soft)' }} /></div>
      <span className="small muted">{money(p.spent)} spent · {money(p.funded)} funded · {money(p.committed)} committed{p.dealId ? <> · <a href={`#/deals/${p.dealId}`}>deal</a></> : ''}</span>
      {can(s, me.id, 'pay', p.accountId) && <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={onTopUp}>{p.status === 'Awaiting funds' ? 'Fund budget' : 'Add funds'}</button>}
    </div>
  );
}

// ── payments (test mode: nothing is charged; only test card and bank numbers are accepted) ──
const luhn = (n: string) => { let sum = 0, alt = false; for (let i = n.length - 1; i >= 0; i--) { let d = +n[i]; if (alt) { d *= 2; if (d > 9) d -= 9; } sum += d; alt = !alt; } return n.length >= 13 && sum % 10 === 0; };
const TEST_CARDS: Record<string, string> = { '4242424242424242': 'Visa', '5555555555554444': 'Mastercard', '378282246310005': 'Amex', '4000000000000002': 'Visa (declines)' };
const abaOk = (r: string) => /^\d{9}$/.test(r) && (3 * (+r[0] + +r[3] + +r[6]) + 7 * (+r[1] + +r[4] + +r[7]) + (+r[2] + +r[5] + +r[8])) % 10 === 0;
const TEST_ROUTING = '110000000';

function useCardForm() {
  const [f, setF] = useState({ number: '', exp: '', cvc: '', name: '', zip: '' });
  const n = f.number.replace(/\D/g, '');
  const [mm, yy] = f.exp.split('/').map((x) => +x);
  const expOk = mm >= 1 && mm <= 12 && yy >= 27 || (yy === 26 && mm >= 12);
  const err = !n ? '' : !luhn(n) ? 'That card number is not valid.' : !TEST_CARDS[n] ? 'Demo is in test mode: use 4242 4242 4242 4242.' : n === '4000000000000002' ? 'Card declined (test card).' : '';
  const ok = !!n && !err && expOk && /^\d{3,4}$/.test(f.cvc) && f.name.trim().length > 1;
  return { f, setF, ok, err, label: n ? `${TEST_CARDS[n] ?? 'Card'} •••• ${n.slice(-4)}` : '', detail: `Expires ${f.exp}`, expOk };
}
function CardFields({ c }: { c: ReturnType<typeof useCardForm> }) {
  const up = (k: string, v: string) => c.setF((x) => ({ ...x, [k]: v }));
  return <>
    <label className="field"><span className="lbl">Card number</span><input className="input num" inputMode="numeric" autoComplete="off" placeholder="4242 4242 4242 4242" value={c.f.number} onChange={(e) => up('number', e.target.value.replace(/[^\d ]/g, '').slice(0, 23))} />{c.err && <span className="small" style={{ color: 'var(--negative)' }}>{c.err}</span>}</label>
    <div className="row" style={{ gap: 12 }}>
      <label className="field grow"><span className="lbl">Expiry (MM/YY)</span><input className="input num" placeholder="08/28" value={c.f.exp} onChange={(e) => up('exp', e.target.value.replace(/[^\d/]/g, '').slice(0, 5))} />{c.f.exp.length === 5 && !c.expOk && <span className="small" style={{ color: 'var(--negative)' }}>Expired or invalid.</span>}</label>
      <label className="field grow"><span className="lbl">CVC</span><input className="input num" autoComplete="off" value={c.f.cvc} onChange={(e) => up('cvc', e.target.value.replace(/\D/g, '').slice(0, 4))} /></label>
      <label className="field grow"><span className="lbl">ZIP</span><input className="input num" value={c.f.zip} onChange={(e) => up('zip', e.target.value.slice(0, 10))} /></label>
    </div>
    <label className="field"><span className="lbl">Name on card</span><input className="input" value={c.f.name} onChange={(e) => up('name', e.target.value)} /></label>
  </>;
}
function useAchForm() {
  const [f, setF] = useState({ routing: '', account: '', type: 'Checking', holder: '', authorize: false });
  const err = !f.routing ? '' : !abaOk(f.routing) ? 'That routing number is not valid.' : f.routing !== TEST_ROUTING ? `Demo is in test mode: use routing ${TEST_ROUTING}.` : '';
  const ok = !err && !!f.routing && /^\d{4,17}$/.test(f.account) && f.holder.trim().length > 1 && f.authorize;
  return { f, setF, ok, err, label: `${f.type} •••• ${f.account.slice(-4)}`, detail: 'Test bank account' };
}
function AchFields({ a, amount, payee }: { a: ReturnType<typeof useAchForm>; amount?: number; payee: string }) {
  const up = (k: string, v: any) => a.setF((x) => ({ ...x, [k]: v }));
  return <>
    <div className="row" style={{ gap: 12 }}>
      <label className="field grow"><span className="lbl">Routing number</span><input className="input num" inputMode="numeric" placeholder={TEST_ROUTING} value={a.f.routing} onChange={(e) => up('routing', e.target.value.replace(/\D/g, '').slice(0, 9))} /></label>
      <label className="field grow"><span className="lbl">Account number</span><input className="input num" inputMode="numeric" autoComplete="off" placeholder="000123456789" value={a.f.account} onChange={(e) => up('account', e.target.value.replace(/\D/g, '').slice(0, 17))} /></label>
    </div>
    {a.err && <span className="small" style={{ color: 'var(--negative)' }}>{a.err}</span>}
    <div className="row" style={{ gap: 12 }}>
      <label className="field"><span className="lbl">Type</span><select className="input" value={a.f.type} onChange={(e) => up('type', e.target.value)}><option>Checking</option><option>Savings</option></select></label>
      <label className="field grow"><span className="lbl">Account holder</span><input className="input" value={a.f.holder} onChange={(e) => up('holder', e.target.value)} /></label>
    </div>
    <label className="row small" style={{ gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={a.f.authorize} onChange={(e) => up('authorize', e.target.checked)} style={{ width: 18, height: 18, accentColor: '#E57890', marginTop: 1 }} />
      <span>I authorize Kato.8 Ads to debit this account {amount ? `for ${money(amount)}` : 'for payments I approve'} on behalf of {payee}, and to credit it to fix errors. ACH debits settle in 3–5 business days.</span></label>
  </>;
}

function PayDialog({ invoice, prepaid, onClose }: { invoice?: Invoice; prepaid?: Prepaid; onClose: () => void }) {
  const { s, set, toast, api, send } = useStore();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const accountId = invoice?.accountId ?? prepaid!.accountId;
  const acc = accountOf(s, accountId)!;
  const saved = s.methods.filter((m) => m.accountId === accountId);
  const [choice, setChoice] = useState<string>(saved.find((m) => m.isDefault)?.id ?? 'card');
  const [amount, setAmount] = useState(String(prepaid ? Math.max(1000, prepaid.committed - prepaid.funded) : invoice!.amount));
  const [save, setSave] = useState(true);
  const card = useCardForm(), ach = useAchForm();
  const m = saved.find((x) => x.id === choice);
  const kind: 'card' | 'ach' = m ? m.kind : (choice as 'card' | 'ach');
  const ok = m ? true : kind === 'card' ? card.ok : ach.ok;
  const amt = invoice ? invoice.amount : Number(amount) || 0;
  if (api?.cfg.payments === 'stripe') return <StripePay invoice={invoice} prepaid={prepaid} onClose={onClose} />;
  const go = async () => {
    const label = m ? m.label : kind === 'card' ? card.label : ach.label;
    if (send) {
      setBusy(true); setError('');
      try {
        const r = await send('/v1/console/pay', { invoiceId: invoice?.id, prepaidId: prepaid?.id, amount: amt, save, savedMethodId: m?.id, card: !m && kind === 'card' ? card.f : undefined, ach: !m && kind === 'ach' ? ach.f : undefined });
        toast(r.message ?? 'Paid.'); onClose();
      } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not reach the server.'); } finally { setBusy(false); }
      return;
    }
    set((x) => {
      let y = x;
      if (!m && save) y = { ...y, methods: [...y.methods, { id: newId('pm'), accountId, kind, label, detail: kind === 'card' ? card.detail : ach.detail, isDefault: !y.methods.some((z) => z.accountId === accountId) }] };
      return invoice ? payInvoice(y, invoice.id, kind, label) : topUp(y, prepaid!.id, amt, kind, label);
    });
    toast(kind === 'card' ? `Paid ${money(amt)} with ${label}.` : `ACH debit of ${money(amt)} started; it settles in 3–5 business days.`);
    onClose();
  };
  return (
    <Dialog title={invoice ? `Pay ${invoice.number}` : `Add funds · ${acc.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok || amt <= 0 || busy} onClick={go}>{kind === 'card' ? `Pay ${money(amt)}` : `Debit ${money(amt)} by ACH`}</button></>}>
      <div className="row" style={{ justifyContent: 'space-between' }}><span className="muted">{invoice ? invoice.lines[0]?.desc : 'Prepaid ad budget'}</span>
        {invoice ? <span className="num" style={{ fontSize: 24, fontWeight: 600 }}>{money(invoice.amount)}</span> : <label className="row small">Amount $<input className="input num" style={{ width: 120 }} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} /></label>}</div>
      <div className="field"><span className="lbl">Pay with</span>
        <div className="stack" style={{ gap: 6 }}>
          {saved.map((x) => <label key={x.id} className="row" style={{ gap: 10, padding: 10, border: `2px solid ${choice === x.id ? 'var(--pink)' : 'var(--line)'}`, borderRadius: 4, cursor: 'pointer' }}><input type="radio" name="pm" checked={choice === x.id} onChange={() => setChoice(x.id)} style={{ accentColor: '#E57890' }} /><span className="grow"><b>{x.label}</b><br /><span className="cell-sub">{x.kind === 'card' ? 'Card · instant' : 'ACH bank debit · 3–5 days, no card fee'}</span></span></label>)}
          {(['card', 'ach'] as const).map((k) => <label key={k} className="row" style={{ gap: 10, padding: 10, border: `2px solid ${choice === k ? 'var(--pink)' : 'var(--line)'}`, borderRadius: 4, cursor: 'pointer' }}><input type="radio" name="pm" checked={choice === k} onChange={() => setChoice(k)} style={{ accentColor: '#E57890' }} /><b>{k === 'card' ? 'New card' : 'New bank account (ACH)'}</b></label>)}
        </div>
      </div>
      {choice === 'card' && <CardFields c={card} />}
      {choice === 'ach' && <AchFields a={ach} amount={amt} payee={acc.name} />}
      {!m && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} style={{ width: 18, height: 18, accentColor: '#E57890' }} />Save for future payments (only the last 4 digits are kept)</label>}
      {error && <p role="alert" className="small" style={{ margin: 0, color: 'var(--negative)' }}>{error}</p>}
      <p className="cell-sub" style={{ margin: 0 }}>Test mode: nothing is charged and card or bank numbers are never stored{api ? ' (the server checks them and keeps only the last 4 digits)' : ''}. With Stripe connected, Stripe’s secure form replaces these fields.</p>
    </Dialog>
  );
}

// ── Stripe: the secure Payment Element; card and bank details go straight to Stripe, never to Kato.8 ──
let stripeJs: Promise<void> | null = null;
const loadStripe = () => (stripeJs ??= new Promise((res, rej) => { const el = document.createElement('script'); el.src = 'https://js.stripe.com/v3/'; el.onload = () => res(); el.onerror = () => rej(new Error('Could not load Stripe.')); document.head.appendChild(el); }));
function StripePay({ invoice, prepaid, onClose }: { invoice?: Invoice; prepaid?: Prepaid; onClose: () => void }) {
  const { s, api, toast } = useStore();
  const acc = accountOf(s, invoice?.accountId ?? prepaid!.accountId)!;
  const [kind, setKind] = useState<'card' | 'ach'>('card');
  const [amount, setAmount] = useState(String(prepaid ? Math.max(1000, prepaid.committed - prepaid.funded) : invoice!.amount));
  const [state, setState] = useState<'loading' | 'ready' | 'paying'>('loading');
  const [error, setError] = useState('');
  const mount = useRef<HTMLDivElement>(null), stripe = useRef<any>(null), elements = useRef<any>(null);
  const amt = invoice ? invoice.amount : Number(amount) || 0;
  useEffect(() => {
    let live = true; setState('loading'); setError('');
    (async () => {
      await loadStripe();
      const r = await api!.call<{ clientSecret: string; publishableKey: string }>('POST', '/v1/console/pay/intent', { invoiceId: invoice?.id, prepaidId: prepaid?.id, amount: amt, kind });
      if (!live) return;
      stripe.current = (window as any).Stripe(r.publishableKey);
      elements.current = stripe.current.elements({ clientSecret: r.clientSecret, appearance: { theme: 'stripe', variables: { colorPrimary: '#A83A52', borderRadius: '4px', fontFamily: 'Inter, system-ui, sans-serif' } } });
      if (mount.current) mount.current.innerHTML = '';
      elements.current.create('payment').mount(mount.current);
      setState('ready');
    })().catch((e) => live && setError(e.message ?? 'Could not start the payment.'));
    return () => { live = false; };
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const pay = async () => {
    setState('paying'); setError('');
    const { error: e } = await stripe.current.confirmPayment({ elements: elements.current, redirect: 'if_required', confirmParams: { return_url: location.href } });
    if (e) { setError(e.message); setState('ready'); return; }
    toast(kind === 'card' ? 'Payment submitted. It shows as paid as soon as Stripe confirms it.' : 'Bank debit started. It settles in 3–5 business days.'); onClose();
  };
  return (
    <Dialog title={invoice ? `Pay ${invoice.number}` : `Add funds · ${acc.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={state !== 'ready'} onClick={pay}>{state === 'paying' ? 'Paying…' : `Pay ${money(amt)}`}</button></>}>
      <div className="row" style={{ justifyContent: 'space-between' }}><span className="muted">{invoice ? invoice.lines[0]?.desc : 'Prepaid ad budget'}</span>
        {invoice ? <span className="num" style={{ fontSize: 24, fontWeight: 600 }}>{money(invoice.amount)}</span> : <label className="row small">Amount $<input className="input num" style={{ width: 120 }} value={amount} onBlur={() => setKind((k) => k)} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} /></label>}</div>
      <div className="seg" role="group" aria-label="Pay by"><button aria-pressed={kind === 'card'} onClick={() => setKind('card')}>Card</button><button aria-pressed={kind === 'ach'} onClick={() => setKind('ach')}>Bank account (ACH)</button></div>
      <div ref={mount} style={{ minHeight: 120 }}>{state === 'loading' && !error && <p className="small muted">Loading the secure payment form…</p>}</div>
      {error && <p role="alert" className="small" style={{ margin: 0, color: 'var(--negative)' }}>{error}</p>}
      <p className="cell-sub" style={{ margin: 0 }}>Payments are processed by Stripe. Card and bank details go straight to Stripe and never reach Kato.8’s servers.</p>
    </Dialog>
  );
}

function MethodDialog({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const { s, set, toast, api, send } = useStore();
  const [error, setError] = useState('');
  if (api?.cfg.payments === 'stripe') return <Dialog title="Payment methods" onClose={onClose}><p style={{ margin: 0 }}>With Stripe connected, you add a card or bank account when you pay, in Stripe’s secure form. It is remembered for next time.</p></Dialog>;
  const [kind, setKind] = useState<'card' | 'ach'>('card');
  const card = useCardForm(), ach = useAchForm();
  const ok = kind === 'card' ? card.ok : ach.ok;
  const acc = accountOf(s, accountId);
  return (
    <Dialog title={`Add a payment method${acc ? ` · ${acc.name}` : ''}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok} onClick={async () => {
      if (send) { try { await send('/v1/console/pay/method', { accountId, card: kind === 'card' ? card.f : undefined, ach: kind === 'ach' ? ach.f : undefined }); toast('Saved.'); onClose(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not reach the server.'); } return; }
      const m: PaymentMethod = { id: newId('pm'), accountId, kind, label: kind === 'card' ? card.label : ach.label, detail: kind === 'card' ? card.detail : ach.detail, isDefault: !s.methods.some((x) => x.accountId === accountId) };
      set((x) => audit({ ...x, methods: [...x.methods, m] }, 'Added payment method', m.label, accountId)); toast('Saved.'); onClose(); }}>Save</button></>}>
      <div className="seg" role="group" aria-label="Type"><button aria-pressed={kind === 'card'} onClick={() => setKind('card')}>Card</button><button aria-pressed={kind === 'ach'} onClick={() => setKind('ach')}>Bank account (ACH)</button></div>
      {kind === 'card' ? <CardFields c={card} /> : <AchFields a={ach} payee={acc?.name ?? 'your company'} />}
      {error && <p role="alert" className="small" style={{ margin: 0, color: 'var(--negative)' }}>{error}</p>}
      <p className="cell-sub" style={{ margin: 0 }}>Test mode: use 4242 4242 4242 4242 or routing {TEST_ROUTING}.</p>
    </Dialog>
  );
}
