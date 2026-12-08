import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useApp, DEFAULT_NAV, roleLabel } from '../App';
import { api, uploadFile, type Account, type Member, type Row } from '../api';
import { AccountLogo, KATO8_LOGO } from '../components/AccountLogo';
import { ReorderList } from '../components/ReorderList';
import { DataTable, Loading, useAsync } from '../components/ui';
import { DEFAULT_WIDGETS, WIDGETS } from './Overview';
import { merge } from '../prefs';
import { previewCompanyTheme, sampleLogo, scopedVars, type Check, type SuggestedTheme, type Suggestions } from '../companyTheme';

type Tab = 'layout' | 'profile' | 'branding' | 'members' | 'accounts';

export function Settings() {
  const { pageArg, me, isDemo } = useApp();
  const platformStaff = me.account?.kind === 'platform' && me.user.role !== 'advertiser_viewer';
  const [tab, setTab] = useState<Tab>((pageArg as Tab) || 'layout');
  const [target, setTarget] = useState<string | null>(me.account?.account_id ?? null);
  useEffect(() => { if (pageArg) setTab(pageArg as Tab); }, [pageArg]);
  const tabs: [Tab, string, string, string][] = [
    ['layout', 'Your dashboard', 'Widgets, menu order and theme', '▦'],
    ['profile', 'Profile', 'Your name, email and password', '☺'],
    ['branding', 'Branding', 'Company logo and sign-in page', '◑'],
    ['members', 'Members', 'Invite people and set roles', '⚇'],
  ];
  if (platformStaff) tabs.push(['accounts', 'Company accounts', 'Advertiser accounts on Kato.8', '▤']);
  const own = target === me.account?.account_id;
  return (
    <>
      <div className="settings-tabs" role="tablist" aria-label="Settings sections">
        {tabs.map(([k, label, desc, icon]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            <span className="settings-tab-icon" aria-hidden>{icon}</span>
            <span><span className="settings-tab-label">{label}</span><span className="settings-tab-desc">{desc}</span></span>
          </button>
        ))}
      </div>
      {isDemo && tab !== 'layout' && <div className="notice">The demo is read-only here. Sign in with a company account to change these settings.</div>}
      {!own && (tab === 'branding' || tab === 'members') && target && (
        <div className="notice">You are managing another company's account. <button className="link" onClick={() => setTarget(me.account?.account_id ?? null)}>Back to {me.account?.name}</button></div>
      )}
      {tab === 'layout' && <LayoutSettings />}
      {tab === 'profile' && <Profile />}
      {tab === 'branding' && target && <Branding accountId={target} />}
      {tab === 'members' && target && <Members accountId={target} />}
      {tab === 'accounts' && platformStaff && <Accounts onManage={(id, t) => { setTarget(id); setTab(t); }} />}
      {(tab === 'branding' || tab === 'members') && !target && <p className="muted">Your sign-in does not belong to a company account.</p>}
    </>
  );
}

// ── Your dashboard: Overview widgets, navigation, theme ──

function LayoutSettings() {
  const { prefs, updatePrefs, prefsSaving, viewer, isDemo, navPages } = useApp();
  const isStaff = viewer.role !== 'advertiser_viewer';
  const widgets = merge(DEFAULT_WIDGETS, prefs.overview?.widgets);
  const byId = new Map(WIDGETS.map((w) => [w.id, w]));
  const nav = navPages;
  const visibleNav = nav.filter((n) => n.visible).length;
  return (
    <div className="settings-grid">
      <section className="card">
        <div className="card-head"><div><h2 className="card-title">Navigation</h2><p className="card-sub">Put the pages you use first at the top and hide the rest. Pages stay in their section: Reporting or Operations. Hidden pages still open from links.</p></div></div>
        <ReorderList label="Navigation pages" items={nav.map((n) => ({ id: n.key, visible: n.visible, label: n.label, sub: n.group === 'reporting' ? (isStaff ? 'Reporting' : 'Your campaigns') : (isStaff ? 'Operations' : 'Your ads'), locked: n.visible && visibleNav === 1 }))}
          onChange={(next) => updatePrefs((p) => ({ ...p, nav: { items: next.map((s) => ({ key: s.id, visible: s.visible })) } }))} />
        <div className="form-row end"><button className="btn btn-sm" onClick={() => updatePrefs((p) => ({ ...p, nav: { items: DEFAULT_NAV(isStaff).map((s) => ({ key: s.id, visible: true })) } }))}>Reset navigation</button></div>
      </section>
      <section className="card">
        <div className="card-head"><div><h2 className="card-title">Overview widgets</h2><p className="card-sub">What your Overview shows, in this order. You can also rearrange them on the Overview with Customize.</p></div></div>
        <ReorderList label="Overview widgets" items={widgets.map((w) => ({ ...w, label: byId.get(w.id)!.label, sub: byId.get(w.id)!.kind === 'kpi' ? 'Metric' : 'Chart or table' }))}
          onChange={(next) => updatePrefs((p) => ({ ...p, overview: { widgets: next } }))} />
        <div className="form-row end"><button className="btn btn-sm" onClick={() => updatePrefs((p) => ({ ...p, overview: { widgets: DEFAULT_WIDGETS } }))}>Reset overview</button></div>
      </section>
      <section className="card">
        <h2 className="card-title">Theme</h2>
        <div className="seg" role="group" aria-label="Theme" style={{ marginTop: 'var(--space-2)' }}>
          {(['system', 'light', 'dark'] as const).map((t) => <button key={t} aria-pressed={(prefs.theme ?? 'system') === t} onClick={() => updatePrefs((p) => ({ ...p, theme: t }))}>{t === 'system' ? 'Match my computer' : t === 'light' ? 'Light' : 'Dark'}</button>)}
        </div>
        <p className="small muted save-state">{prefsSaving === 'saving' ? 'Saving…' : prefsSaving === 'saved' ? (isDemo ? 'Saved for this demo visit.' : 'Saved. These settings follow your sign-in on any computer.') : prefsSaving === 'error' ? 'Could not save. Check your connection.' : 'Only you see these settings.'}</p>
      </section>
    </div>
  );
}

// ── Profile ──

function Profile() {
  const { me, setMe, isDemo } = useApp();
  const [name, setName] = useState(me.user.name ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [pw, setPw] = useState({ current_password: '', new_password: '' });
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const saveName = async (e: FormEvent) => {
    e.preventDefault();
    try { const r = await api<Row>('/v1/me', { method: 'PATCH', body: { name } }); setMe((m) => ({ ...m, user: r.user })); setMsg('Name saved.'); } catch (err: any) { setMsg(err.message); }
  };
  const savePw = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<Row>('/v1/me/password', { method: 'PUT', body: pw });
      if (r.token) (await import('../api')).setToken(r.token);
      setPw({ current_password: '', new_password: '' }); setPwMsg('Password changed. Other sessions were signed out.');
    } catch (err: any) { setPwMsg(err.message); }
  };
  return (
    <div className="settings-grid">
      <section className="card">
        <h2 className="card-title">Your details</h2>
        <form className="form" onSubmit={saveName}>
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} disabled={isDemo} /></label>
          <label>Email<input value={me.user.email} disabled /></label>
          <dl className="facts"><dt>Company</dt><dd>{me.account?.name ?? '–'}</dd><dt>Access</dt><dd>{roleLabel(me.user.role)}{me.user.account_role === 'admin' ? ', account admin' : ''}</dd></dl>
          {msg && <p className="small muted">{msg}</p>}
          <div><button className="btn btn-primary" disabled={isDemo}>Save name</button></div>
        </form>
      </section>
      <section className="card">
        <h2 className="card-title">Password</h2>
        <form className="form" onSubmit={savePw}>
          <label>Current password<input type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} disabled={isDemo} required /></label>
          <label>New password<input type="password" autoComplete="new-password" minLength={10} value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} disabled={isDemo} required /><span className="help">At least 10 characters.</span></label>
          {pwMsg && <p className="small muted">{pwMsg}</p>}
          <div><button className="btn btn-primary" disabled={isDemo}>Change password</button></div>
        </form>
      </section>
    </div>
  );
}

// ── Branding: the account logo ──

function Branding({ accountId }: { accountId: string }) {
  const { me, setMe } = useApp();
  const data = useAsync(() => api<{ account: Account; can_manage: boolean }>(`/v1/accounts/${accountId}`), [accountId]);
  const [pending, setPending] = useState<{ file: File; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [fresh, setFresh] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  if (!data.data) return <Loading error={data.error} />;
  const { account: a, can_manage } = data.data;
  const applied = (acc: Account) => {
    data.reload();
    if (acc.account_id === me.account?.account_id) setMe((m) => ({ ...m, account: acc }));
  };

  const pick = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!/^image\/(png|jpeg|svg\+xml)$/.test(file.type)) return setError('Upload a PNG, SVG or JPG.');
    if (file.size > 2 * 1024 * 1024) return setError('This file is larger than 2 MB. Upload a smaller one.');
    const url = URL.createObjectURL(file);
    if (file.type !== 'image/svg+xml') {
      const img = new Image();
      img.src = url;
      try { await img.decode(); } catch { return setError('This image could not be read.'); }
      if (img.naturalWidth < 128 || img.naturalHeight < 128) return setError(`This image is ${img.naturalWidth} × ${img.naturalHeight}. Upload one at least 128 × 128.`);
    }
    setPending({ file, url });
  };
  const save = async () => {
    if (!pending) return;
    setBusy(true);
    try { const r = await uploadFile<{ account: Account }>(`/v1/accounts/${a.account_id}/logo`, pending.file, {}, 'PUT'); setPending(null); setFresh(true); applied(r.account); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const restore = async () => {
    setBusy(true);
    try { const r = await api<{ account: Account }>(`/v1/accounts/${a.account_id}/logo`, { method: 'DELETE' }); setConfirmReset(false); applied(r.account); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const toggle = async (on: boolean) => {
    try { const r = await api<{ account: Account }>(`/v1/accounts/${a.account_id}`, { method: 'PATCH', body: { show_powered_by: on } }); applied(r.account); } catch (e: any) { setError(e.message); }
  };
  const shown = pending?.url ?? a.logo_url;
  return (
    <div className="settings-grid">
      <section className="card">
        <h2 className="card-title">Account logo {!can_manage && <span className="badge">Admins only</span>}</h2>
        <p className="card-sub">Shown to everyone in {a.name}: the sidebar, the browser tab and the sign-in screen. Without an upload it is the Kato.8 octopus.</p>
        <div className="logo-set">
          <AccountLogo src={shown} companyName={a.name} size={96} />
          {can_manage ? (
            <button className="drop" onClick={() => input.current?.click()}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
              <b>Upload a new logo</b> or drop it here<br />PNG, SVG or JPG · up to 2 MB · at least 128 × 128
            </button>
          ) : <p className="small muted">Only {a.name}'s account admins can change the logo.</p>}
          <input ref={input} type="file" accept="image/png,image/jpeg,image/svg+xml" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {can_manage && a.logo_url && (
          <label className="toggle-row">
            <span className="switch" role="switch" aria-checked={a.show_powered_by} data-on={a.show_powered_by} tabIndex={0}
              onClick={() => toggle(!a.show_powered_by)} onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(!a.show_powered_by); } }} />
            <span>Show "Powered by Kato.8" in the sidebar<br /><span className="help">On by default. Turn off to show only your logo.</span></span>
          </label>
        )}
        {can_manage && (
          <div className="form-row">
            {pending && <><button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save logo'}</button><button className="btn" onClick={() => setPending(null)}>Cancel</button></>}
            {!pending && a.logo_url && !confirmReset && <button className="btn" onClick={() => setConfirmReset(true)}>Restore Kato.8 logo</button>}
          </div>
        )}
        {confirmReset && (
          <div className="confirm">
            <p>Everyone in {a.name} will see the Kato.8 logo again.</p>
            <div className="form-row"><button className="btn btn-danger-outline" disabled={busy} onClick={restore}>Restore Kato.8 logo</button><button className="btn" onClick={() => setConfirmReset(false)}>Keep current logo</button></div>
          </div>
        )}
      </section>
      <section className="card">
        <h2 className="card-title">Preview</h2>
        <p className="card-sub">What people in {a.name} see in the sidebar.</p>
        <div className="side-preview">
          <div className="side-head"><AccountLogo src={shown} companyName={a.name} size={32} showName /></div>
          <div className="nav"><button aria-current="page"><span className="nav-icon">◧</span>Overview</button><button><span className="nav-icon">◑</span>Advertiser report</button><button><span className="nav-icon">◎</span>Campaigns</button></div>
          {shown && a.show_powered_by && <div className="powered-by"><img src={KATO8_LOGO} alt="" className="px" />Powered by Kato.8</div>}
        </div>
      </section>
      <CompanyColours account={a} canManage={can_manage} fresh={fresh} applied={applied} />
    </div>
  );
}

// ── Company colours: themes suggested from the logo ──

const worst = (cs: Check[]) => cs.filter((c) => c.min >= 4.5).reduce((m, c) => Math.min(m, c.ratio), Infinity);

function CompanyColours({ account: a, canManage, fresh, applied }: { account: Account; canManage: boolean; fresh: boolean; applied: (a: Account) => void }) {
  const { isDemo } = useApp();
  const [data, setData] = useState<Suggestions | null>(null);
  const [primary, setPrimary] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<'light' | 'dark'>(() => (document.documentElement.getAttribute('data-theme') === 'dark' || (!document.documentElement.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light'));
  const [trying, setTrying] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);

  useEffect(() => () => previewCompanyTheme(null), []);
  useEffect(() => {
    if (!a.logo_url) { setData(null); return; }
    let live = true;
    setLoading(true); setError(null);
    (async () => {
      // The browser reads every format (JPG, SVG gradients); the server can read PNG and SVG itself if sampling fails.
      let samples: string | undefined;
      try { samples = await sampleLogo(a.logo_url!); } catch { samples = undefined; }
      return api<Suggestions>(`/v1/accounts/${a.account_id}/theme/suggestions`, { body: { samples, primary } });
    })().then((r) => { if (live) setData(r); }, (e) => { if (live) setError(e.message); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [a.account_id, a.logo_url, primary]);

  const tryOn = (t: SuggestedTheme | null) => { setTrying(t?.id ?? null); previewCompanyTheme(t); };
  const apply = async (t: SuggestedTheme) => {
    setBusy(t.id); setError(null);
    try {
      const r = await api<{ account: Account }>(`/v1/accounts/${a.account_id}/theme`, { method: 'PUT', body: { theme: { name: t.name, base: t.base, second: t.second, light: t.light, dark: t.dark } } });
      tryOn(null); applied(r.account);
    } catch (e: any) { setError(e.message); } finally { setBusy(null); }
  };
  const restore = async () => {
    setBusy('restore'); setError(null);
    try { const r = await api<{ account: Account }>(`/v1/accounts/${a.account_id}/theme`, { method: 'DELETE' }); tryOn(null); applied(r.account); } catch (e: any) { setError(e.message); } finally { setBusy(null); }
  };
  const inUse = (t: SuggestedTheme) => !!a.theme && a.theme.base === t.base && a.theme.light.brand === t.light.brand && a.theme.light.accent === t.light.accent && a.theme.light.surface === t.light.surface;
  const mayApply = canManage && !isDemo;

  return (
    <section className="card colours-card">
      <div className="card-head">
        <div>
          <h2 className="card-title">Company colours {a.theme ? <span className="badge">In use: {a.theme.name}</span> : <span className="badge">Kato.8 colours</span>}</h2>
          <p className="card-sub">Themes made from {a.name}'s logo for the whole dashboard: buttons, highlights, charts and page tones, in light and dark. Every theme is checked so text stays readable (WCAG AA). Status colours such as green for good and orange for problems do not change.</p>
        </div>
        {data && <div className="seg" role="group" aria-label="Preview mode"><button aria-pressed={mode === 'light'} onClick={() => setMode('light')}>Light</button><button aria-pressed={mode === 'dark'} onClick={() => setMode('dark')}>Dark</button></div>}
      </div>
      {fresh && data && <p className="notice">New logo saved. Here are colours that match it. Nothing changes until {mayApply ? 'you apply one' : 'an admin applies one'}.</p>}
      {!a.logo_url && <p className="muted">Upload your company logo above and we will suggest colours that match it.</p>}
      {loading && !data && <p className="muted">Reading your logo's colours…</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {data && (
        <>
          <div className="palette">
            <span className="small muted">From your logo</span>
            {data.palette.swatches.map((s) => (
              <button key={s.hex} className="swatch-btn" aria-pressed={(primary ?? data.suggestions[0]?.base) === s.hex} onClick={() => setPrimary(s.hex)}
                title={`Build themes on ${s.hex}${s.share ? ` (${Math.round(s.share * 100)}% of the logo)` : ''}`}>
                <span className="swatch" style={{ background: s.hex }} /><span className="figure">{s.hex}</span>
              </button>
            ))}
            {primary && <button className="btn btn-sm" onClick={() => setPrimary(undefined)}>Automatic</button>}
            <span className="help">Pick a colour to build the themes on it.</span>
          </div>
          <div className="theme-cards">
            {data.suggestions.map((t) => {
              const tokens = t[mode];
              const checks = t.checks[mode];
              const ok = checks.filter((c) => c.min >= 4.5).every((c) => c.pass);
              return (
                <article key={t.id} className="theme-card" data-active={inUse(t) || undefined}>
                  <ThemeSample tokens={tokens} name={a.name} />
                  <div className="theme-body">
                    <h3 className="heading">{t.name} {inUse(t) && <span className="badge">In use</span>}</h3>
                    <p className="small muted">{t.description}</p>
                    <div className="token-row">{(['brand', 'accent', 'accent-soft', 'surface', 'ink'] as const).map((k) => <span key={k} className="swatch" style={{ background: tokens[k] }} title={`${k} ${tokens[k]}`} />)}</div>
                    <button className={`a11y ${ok ? 'ok' : 'bad'}`} onClick={() => setDetails(details === t.id ? null : t.id)} aria-expanded={details === t.id}>
                      {ok ? '✓' : '!'} Text contrast {ok ? 'passes' : 'fails'} AA · lowest {worst(checks).toFixed(1)}:1
                    </button>
                    {details === t.id && (
                      <table className="checks"><tbody>{checks.map((c) => (
                        <tr key={c.pair}><td>{c.pair}</td><td className="figure">{c.ratio.toFixed(2)}:1</td><td>{c.pass ? '✓' : c.min < 4.5 ? 'Low (advisory)' : '✗'}</td></tr>
                      ))}</tbody></table>
                    )}
                    <div className="form-row">
                      {trying === t.id ? <button className="btn" onClick={() => tryOn(null)}>Stop preview</button> : <button className="btn" onClick={() => tryOn(t)}>Try on dashboard</button>}
                      {mayApply && !inUse(t) && <button className="btn btn-primary" disabled={!!busy} onClick={() => apply(t)}>{busy === t.id ? 'Applying…' : `Apply to ${a.name}`}</button>}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {trying && <p className="notice">Previewing on your screen only. {mayApply ? 'Apply it to change the colours for everyone in ' + a.name + '.' : ''}</p>}
          {!canManage && <p className="small muted">Only {a.name}'s account admins can change the company colours.</p>}
          {isDemo && <p className="small muted">The demo is read-only: you can preview themes but not apply them.</p>}
        </>
      )}
      {mayApply && a.theme && <div className="form-row"><button className="btn" disabled={!!busy} onClick={restore}>Restore Kato.8 colours</button></div>}
    </section>
  );
}

/** A small dashboard drawn with one theme's tokens: sidebar, KPI, bars, a button and a link. */
function ThemeSample({ tokens, name }: { tokens: SuggestedTheme['light']; name: string }) {
  return (
    <div className="theme-sample" style={scopedVars(tokens)} aria-hidden="true">
      <div className="ts-side">
        <b>{name}</b>
        <span className="ts-nav" data-on>Overview</span><span className="ts-nav">Campaigns</span><span className="ts-nav">Audience</span>
      </div>
      <div className="ts-main">
        <div className="ts-kpi"><span className="ts-label">Viewable impressions</span><span className="ts-value">48.2K</span><span className="ts-delta">+12%</span></div>
        <div className="ts-bars">{[40, 65, 52, 80, 71, 92].map((h, i) => <span key={i} style={{ height: `${h}%` }} />)}</div>
        <div className="ts-actions"><span className="ts-btn">New campaign</span><span className="ts-link">View report</span></div>
      </div>
    </div>
  );
}

// ── Members ──

function Members({ accountId }: { accountId: string }) {
  const { me } = useApp();
  const data = useAsync(() => api<{ account: Account; members: Member[]; can_manage: boolean }>(`/v1/accounts/${accountId}`), [accountId]);
  const [form, setForm] = useState({ email: '', name: '', account_role: 'member', role: 'ops' });
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!data.data) return <Loading error={data.error} />;
  const { account: a, members, can_manage } = data.data;
  const platform = a.kind === 'platform';
  const inviteUrl = (u: string) => `${location.origin}${u}`;
  const act = async (fn: () => Promise<any>) => { setError(null); try { await fn(); data.reload(); } catch (e: any) { setError(e.message); } };
  const invite = (e: FormEvent) => {
    e.preventDefault();
    act(async () => {
      const r = await api<Row>(`/v1/accounts/${a.account_id}/members`, { body: { ...form, role: platform ? form.role : undefined } });
      setLink({ email: r.user.email, url: inviteUrl(r.url) });
      setForm({ email: '', name: '', account_role: 'member', role: 'ops' });
    });
  };
  return (
    <>
      {can_manage && (
        <section className="card">
          <h2 className="card-title">Invite someone to {a.name}</h2>
          <p className="card-sub">{platform ? 'Kato.8 staff see every advertiser. Ad operations can edit assets and schedules; admins can also manage builds, players and company accounts.' : `People in ${a.name} see ${a.name}'s campaigns only, as final numbers with the 50-player privacy rule.`}</p>
          <form className="form inline" onSubmit={invite}>
            <label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
            <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Optional" /></label>
            {platform && <label>Access<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="ops">Ad operations</option><option value="admin">Kato.8 admin</option></select></label>}
            <label>Account role<select value={form.account_role} onChange={(e) => setForm({ ...form, account_role: e.target.value })}><option value="member">Member</option><option value="admin">Account admin</option></select></label>
            <button className="btn btn-primary">Create invite</button>
          </form>
          {link && (
            <div className="invite-link">
              <p className="small">Send this link to <b>{link.email}</b>. It works once and expires in 7 days. Email sending is not connected yet.</p>
              <div className="form-row"><input readOnly value={link.url} className="mono grow" onFocus={(e) => e.target.select()} /><button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(link.url)}>Copy link</button></div>
            </div>
          )}
        </section>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <section className="card">
        <div className="card-head"><div><h2 className="card-title">Members of {a.name}</h2><p className="card-sub">{members.length} {members.length === 1 ? 'person' : 'people'}. Account admins can invite people, change the logo and remove members.</p></div></div>
        <DataTable rows={members} initialSort={{ key: 'name', dir: 'asc' }} empty="No one has a sign-in for this account yet. Invite someone above." columns={[
          { key: 'name', label: 'Name', sortValue: (m) => m.name ?? m.email, render: (m) => <div><div className="cell-main">{m.name ?? '–'}{m.user_id === me.user.user_id && <span className="badge">You</span>}</div><div className="cell-sub">{m.email}</div></div> },
          { key: 'role', label: 'Access', render: (m) => roleLabel(m.role) },
          { key: 'account_role', label: 'Account role', render: (m) => can_manage && m.user_id !== me.user.user_id && m.status !== 'disabled'
            ? <select className="mini-select" value={m.account_role} onChange={(e) => act(() => api(`/v1/accounts/${a.account_id}/members/${m.user_id}`, { method: 'PATCH', body: { account_role: e.target.value } }))}><option value="member">Member</option><option value="admin">Account admin</option></select>
            : m.account_role === 'admin' ? 'Account admin' : 'Member' },
          { key: 'status', label: 'Status', render: (m) => <span className={`badge status-${m.status}`}>{m.status === 'invited' ? 'Invited' : m.status === 'disabled' ? 'Disabled' : 'Active'}</span> },
          { key: 'last_login_at', label: 'Last sign-in', render: (m) => <span className="mono muted">{m.last_login_at ? m.last_login_at.slice(0, 16).replace('T', ' ') + ' UTC' : '–'}</span> },
          { key: 'actions', label: '', render: (m) => can_manage && m.user_id !== me.user.user_id ? (
            <div className="row-actions">
              {m.status === 'invited' && <button className="btn btn-sm" onClick={() => act(async () => { const r = await api<Row>(`/v1/accounts/${a.account_id}/members/${m.user_id}/invite`, { method: 'POST' }); setLink({ email: m.email, url: inviteUrl(r.url) }); })}>New invite link</button>}
              {m.status === 'active' && <button className="btn btn-sm" onClick={() => act(() => api(`/v1/accounts/${a.account_id}/members/${m.user_id}`, { method: 'PATCH', body: { status: 'disabled' } }))}>Disable</button>}
              {m.status === 'disabled' && <button className="btn btn-sm" onClick={() => act(() => api(`/v1/accounts/${a.account_id}/members/${m.user_id}`, { method: 'PATCH', body: { status: 'active' } }))}>Enable</button>}
              <button className="btn btn-sm btn-danger-outline" onClick={() => { if (confirm(`Remove ${m.email} from ${a.name}? They will be signed out.`)) act(() => api(`/v1/accounts/${a.account_id}/members/${m.user_id}`, { method: 'DELETE' })); }}>Remove</button>
            </div>) : null },
        ]} />
      </section>
    </>
  );
}

// ── Company accounts (Kato.8 staff) ──

function Accounts({ onManage }: { onManage: (id: string, tab: Tab) => void }) {
  const { me, catalog, isDemo } = useApp();
  const list = useAsync(() => api<{ items: (Account & { members: number; advertiser_name: string | null })[] }>('/v1/accounts'), []);
  const [form, setForm] = useState({ name: '', admin_email: '', admin_name: '', advertiser_id: '' });
  const [made, setMade] = useState<{ name: string; email: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canCreate = me.user.role === 'admin' && me.user.account_role === 'admin' && !isDemo;
  if (!list.data) return <Loading error={list.error} />;
  const taken = new Set(list.data.items.map((a) => a.advertiser_id));
  const free = catalog.advertisers.filter((v) => !taken.has(v.advertiser_id) && v.category !== 'house');
  const create = async (e: FormEvent) => {
    e.preventDefault(); setError(null);
    try {
      const r = await api<Row>('/v1/accounts', { body: { ...form, advertiser_id: form.advertiser_id || undefined } });
      setMade({ name: r.account.name, email: r.invite.user.email, url: `${location.origin}${r.invite.url}` });
      setForm({ name: '', admin_email: '', admin_name: '', advertiser_id: '' });
      list.reload();
    } catch (err: any) { setError(err.message); }
  };
  return (
    <>
      <section className="card">
        <div className="card-head"><div><h2 className="card-title">Company accounts</h2><p className="card-sub">Kato.8 runs the platform account; each advertiser company has its own account, logo and members.</p></div></div>
        <DataTable rows={list.data.items} initialSort={{ key: 'name', dir: 'asc' }} columns={[
          { key: 'name', label: 'Company', render: (a) => <AccountLogo src={a.logo_url} companyName={a.name} size={24} showName /> },
          { key: 'kind', label: 'Type', render: (a) => (a.kind === 'platform' ? 'Platform (Kato.8)' : 'Advertiser') },
          { key: 'slug', label: 'Sign-in link', render: (a) => <span className="mono muted">/?account={a.slug}</span> },
          { key: 'members', label: 'People', num: true },
          { key: 'logo', label: 'Logo', render: (a) => (a.logo_url ? 'Custom' : 'Kato.8 default') },
          { key: 'actions', label: '', render: (a) => <div className="row-actions"><button className="btn btn-sm" onClick={() => onManage(a.account_id, 'members')}>Members</button><button className="btn btn-sm" onClick={() => onManage(a.account_id, 'branding')}>Branding</button></div> },
        ]} />
      </section>
      {canCreate && (
        <section className="card">
          <h2 className="card-title">Create a company account</h2>
          <p className="card-sub">For an advertiser that should sign in and see its own campaigns. The person you name becomes the account's first admin.</p>
          <form className="form inline" onSubmit={create}>
            <label>Company name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
            <label>Advertiser<select value={form.advertiser_id} onChange={(e) => { const v = catalog.advertiser(e.target.value); setForm({ ...form, advertiser_id: e.target.value, name: form.name || v?.name || '' }); }}>
              <option value="">New advertiser</option>{free.map((v) => <option key={v.advertiser_id} value={v.advertiser_id}>{v.name}</option>)}</select></label>
            <label>Admin email<input type="email" value={form.admin_email} onChange={(e) => setForm({ ...form, admin_email: e.target.value })} required /></label>
            <label>Admin name<input value={form.admin_name} onChange={(e) => setForm({ ...form, admin_name: e.target.value })} placeholder="Optional" /></label>
            <button className="btn btn-primary">Create account</button>
          </form>
          {error && <p className="form-error" role="alert">{error}</p>}
          {made && <div className="invite-link"><p className="small">{made.name} is ready. Send this link to <b>{made.email}</b> to set their password:</p>
            <div className="form-row"><input readOnly value={made.url} className="mono grow" onFocus={(e) => e.target.select()} /><button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(made.url)}>Copy link</button></div></div>}
        </section>
      )}
    </>
  );
}
