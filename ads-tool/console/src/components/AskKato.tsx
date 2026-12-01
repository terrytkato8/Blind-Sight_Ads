import { useMemo, useState } from 'react';
import { navigate } from '../lib/router';
import { useStore } from '../store';
import { Dialog, Octo } from './ui';

// "Ask Kato" (⌘K). The results view for real questions is not designed yet, so this jumps to campaigns, assets,
// creatives and pages, and answers a few common questions by opening the screen that answers them.

interface Item { label: string; sub: string; to: string; words: string }
export function AskKato({ onClose }: { onClose: () => void }) {
  const { s, ws, me } = useStore();
  const mine = <T extends { accountId?: string }>(x: T) => !me.accountId || x.accountId === me.accountId;
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const items = useMemo<Item[]>(() => me.accountId ? [
    { label: 'What needs my approval?', sub: 'Creatives and SOWs waiting for you', to: '/approvals', words: 'approve approval creative sow' },
    { label: 'What do we owe?', sub: 'Invoices and prepaid budget', to: '/billing', words: 'invoice pay billing budget prepaid' },
    { label: 'Show proof of play', sub: 'Screenshots and clips from the game', to: '/insights?tab=proof', words: 'proof screenshot clip play' },
    { label: 'Open a support ticket', sub: 'Action', to: '/support', words: 'help ticket support issue' },
    ...s.campaigns.filter((c) => c.workspaceId === ws.id && mine(c)).map((c) => ({ label: c.name, sub: 'Campaign', to: '/messages', words: c.id })),
    ...s.creatives.filter((c) => c.workspaceId === ws.id && mine(c)).map((c) => ({ label: c.name, sub: `Creative · ${c.review}`, to: `/approvals?c=${c.id}`, words: c.format })),
  ] : [
    { label: 'Which ads lost CTR this week?', sub: 'Question · opens live creative performance', to: '/creatives?tab=live', words: 'ctr fatigue fatiguing lost drop click creative' },
    { label: 'What is limited by budget?', sub: 'Question · campaigns that need attention', to: '/campaigns?status=Needs%20attention', words: 'budget limited capped attention' },
    { label: 'How is each asset doing?', sub: 'Question · results broken down by asset', to: '/campaigns?level=Assets', words: 'asset product breakdown roas' },
    { label: 'Create a campaign', sub: 'Action', to: '/create', words: 'new create launch campaign builder' },
    { label: 'Review creatives', sub: 'Action', to: '/creatives', words: 'approve review creatives queue' },
    { label: 'What did my team share?', sub: 'Shared with you and team activity', to: '/shared', words: 'shared team share activity' },
    ...s.campaigns.filter((c) => c.workspaceId === ws.id).map((c) => ({ label: c.name, sub: `Campaign · ${c.id}`, to: `/campaigns/${c.id}`, words: c.id })),
    ...s.assets.filter((a) => a.workspaceId === ws.id).map((a) => ({ label: a.name, sub: `Asset · ${a.kind}`, to: `/assets/${a.id}`, words: a.kind })),
    ...s.creatives.filter((c) => c.workspaceId === ws.id).map((c) => ({ label: c.name, sub: `Creative · ${c.review}`, to: `/creatives?c=${c.id}`, words: c.format })),
  ], [s, ws.id, me.accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const ql = q.toLowerCase().trim();
  const shown = (ql ? items.filter((i) => `${i.label} ${i.sub} ${i.words}`.toLowerCase().includes(ql) || ql.split(/\s+/).every((w) => `${i.label} ${i.words}`.toLowerCase().includes(w))) : items.slice(0, 6)).slice(0, 9);
  const go = (i: Item) => { onClose(); navigate(i.to); };
  return (
    <Dialog title={<span className="row"><Octo w={22} h={24} /><span className="pixel">Ask Kato</span></span>} onClose={onClose}>
      <input className="input" autoFocus placeholder="Ask a question or jump to a campaign, asset or creative" value={q}
        onChange={(e) => { setQ(e.target.value); setSel(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel((x) => Math.min(shown.length - 1, x + 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); }
          if (e.key === 'Enter' && shown[sel]) go(shown[sel]);
        }} aria-label="Ask Kato" />
      <div className="palette-list" role="listbox">
        {shown.length ? shown.map((i, k) => (
          <button key={i.to + i.label} role="option" aria-selected={k === sel} onMouseEnter={() => setSel(k)} onClick={() => go(i)}>
            <span className="grow"><span style={{ fontWeight: 600, display: 'block' }}>{i.label}</span><span className="cell-sub">{i.sub}</span></span><span className="cell-sub">↵</span>
          </button>
        )) : <p className="muted" style={{ margin: 8 }}>Nothing matches “{q}”. Kato’s answers to free-form questions are coming; for now try a campaign or asset name.</p>}
      </div>
    </Dialog>
  );
}
