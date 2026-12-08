import { useEffect, useState, type FormEvent } from 'react';
import { api, type SignIn as SignInResult } from '../api';
import { AccountLogo } from '../components/AccountLogo';
import { setCompanyTheme, type CompanyTheme } from '../companyTheme';

const params = () => new URLSearchParams(location.search);

/**
 * Sign-in screen: the company's logo (64px, from ?account=<slug>, else the Kato.8 octopus), email and password,
 * and "Try the demo" for anyone. With ?invite=<token> it is the invite screen: set a name and password.
 */
export function SignIn({ onSignedIn }: { onSignedIn: (r: SignInResult) => void }) {
  const invite = params().get('invite');
  const [brand, setBrand] = useState<{ name: string; logo_url: string | null } | null>(null);
  const [inv, setInv] = useState<{ email: string; name: string | null; account: { name: string; logo_url: string | null } } | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const slug = params().get('account');
    setCompanyTheme(null);
    if (slug) api<{ account: { name: string; logo_url: string | null; theme: CompanyTheme | null } | null }>(`/v1/branding?account=${encodeURIComponent(slug)}`)
      .then((r) => { setBrand(r.account); setCompanyTheme(r.account?.theme ?? null); }, () => {});
    if (invite) api<any>(`/v1/auth/invite?token=${encodeURIComponent(invite)}`).then((r) => { setInv(r); setName(r.name ?? ''); },
      () => setError('This invite link has expired or was already used. Ask your account admin for a new one.'));
  }, [invite]);

  const done = (r: SignInResult) => {
    // Drop the invite token and account slug from the address bar once used.
    history.replaceState(null, '', location.pathname);
    onSignedIn(r);
  };
  const go = async (what: string, fn: () => Promise<SignInResult>) => {
    setBusy(what); setError(null);
    try { done(await fn()); } catch (e: any) { setError(e.message); } finally { setBusy(null); }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (invite) go('invite', () => api('/v1/auth/invite', { body: { token: invite, name, password } }));
    else go('login', () => api('/v1/auth/login', { body: { email, password } }));
  };
  const demo = (persona: 'studio' | 'advertiser') => go(persona, () => api('/v1/auth/demo', { body: { persona } }));

  const company = inv?.account ?? brand;
  return (
    <div className="signin">
      <div className="signin-card">
        <div className="signin-logo"><AccountLogo src={company?.logo_url} companyName={company?.name ?? 'Kato.8'} size={64} /></div>
        <h1 className="title signin-title">{invite ? `Join ${inv?.account.name ?? 'your team'}` : company ? `Sign in to ${company.name}` : 'Sign in'}</h1>
        <p className="signin-sub">{invite ? (inv ? <>Set a password for <b>{inv.email}</b>.</> : 'Checking your invite…') : 'Ad performance, budgets and creatives for in-game advertising.'}</p>
        <form onSubmit={submit} className="form">
          {invite ? (
            <label>Your name<input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required /></label>
          ) : (
            <label>Work email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          )}
          <label>{invite ? 'New password' : 'Password'}
            <input type="password" autoComplete={invite ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={invite ? 10 : undefined} />
            {invite && <span className="help">At least 10 characters.</span>}
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn btn-primary btn-block" disabled={!!busy || (!!invite && !inv)}>{busy === 'login' || busy === 'invite' ? 'Signing in…' : invite ? 'Set password and sign in' : 'Sign in'}</button>
        </form>
        {!invite && <>
          <div className="signin-or"><span>or</span></div>
          <div className="demo-box">
            <h2 className="heading">Try the demo</h2>
            <p className="help">Sample data from Blind Sight, no account needed. Nothing you do changes real data; your dashboard layout is kept for this visit.</p>
            <div className="demo-actions">
              <button className="btn" disabled={!!busy} onClick={() => demo('studio')}>{busy === 'studio' ? 'Opening…' : 'Explore as the studio'}</button>
              <button className="btn" disabled={!!busy} onClick={() => demo('advertiser')}>{busy === 'advertiser' ? 'Opening…' : 'Explore as an advertiser'}</button>
            </div>
          </div>
        </>}
      </div>
      <p className="signin-foot small">Kato.8 · Advertising Backend</p>
    </div>
  );
}
