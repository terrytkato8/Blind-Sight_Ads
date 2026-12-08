import { useState, type FormEvent } from 'react';
import { Api, ApiError, type ApiConfig, type StateResp } from '../lib/api';

/** Sign in to the Kato.8 Ads backend, or set a password from an invite link (#/welcome?invite=…). */
export function Login({ cfg, onSignedIn }: { cfg: ApiConfig; onSignedIn: (token: string, s: StateResp) => void }) {
  const invite = new URLSearchParams(location.hash.split('?')[1] ?? '').get('invite');
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [again, setAgain] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError('');
    if (invite && password !== again) { setError('The two passwords don’t match.'); return; }
    setBusy(true);
    try {
      const api = new Api(cfg, null, () => {});
      const r = await api.call<StateResp & { token: string }>('POST', invite ? '/v1/console/auth/accept' : '/v1/console/auth/login', invite ? { token: invite, password } : { email, password });
      if (invite) history.replaceState(null, '', `${location.pathname}#/overview`);
      onSignedIn(r.token, r);
    } catch (x) { setError(x instanceof ApiError ? x.message : 'Could not reach the server.'); } finally { setBusy(false); }
  };
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, background: 'var(--ground)' }}>
      <form onSubmit={submit} className="card" style={{ width: '100%', maxWidth: 400, padding: 28, gap: 16 }}>
        <div className="row" style={{ gap: 12 }}><img className="px" src="./kato8-octopus.png" alt="" style={{ width: 36, height: 40, objectFit: 'contain' }} /><span className="brand-name" style={{ color: 'var(--ink)' }}>Kato.8 Ads</span></div>
        <h1 className="h1" style={{ fontSize: 26 }}>{invite ? 'Set your password' : 'Sign in'}</h1>
        {invite && <p className="small muted" style={{ margin: 0 }}>You were invited to Kato.8 Ads. Choose a password of at least 10 characters.</p>}
        {!invite && <label className="field"><span className="lbl">Work email</span><input className="input" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} required /></label>}
        <label className="field"><span className="lbl">{invite ? 'New password' : 'Password'}</span><input className="input" type="password" autoComplete={invite ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus={!!invite} /></label>
        {invite && <label className="field"><span className="lbl">Repeat it</span><input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></label>}
        {error && <p role="alert" className="small" style={{ margin: 0, color: 'var(--negative)' }}>{error}</p>}
        <button className="btn primary lg" disabled={busy}>{busy ? 'One moment…' : invite ? 'Set password and sign in' : 'Sign in'}</button>
        <p className="cell-sub" style={{ margin: 0 }}>Connected to {cfg.base || location.host}. Payments: {cfg.payments === 'stripe' ? 'Stripe' : 'test mode'} · e-signature: {cfg.esign === 'docusign' ? 'DocuSign' : 'in-app'} · email: {cfg.email === 'resend' ? 'sent' : 'outbox only'}.</p>
      </form>
    </div>
  );
}
