import type { Account } from '../data/types.js';
import type { State } from './state.js';

// The rate card: the base price list, volume tiers for bigger budgets, and each advertiser's negotiated rates.
// A studio's revenue share lives on its account (revShare).

export interface RateItem { id: string; placement: string; format: string; pricing: 'CPM' | 'Flat'; rate: number; unit: string }
export interface VolumeTier { minSpend: number; discount: number }
export interface RateCard { items: RateItem[]; tiers: VolumeTier[]; updatedAt?: number; updatedBy?: string }
/** What one advertiser pays: a discount off the card, and/or a negotiated price per placement. */
export type AccountRates = NonNullable<Account['rates']>;

export const DEFAULT_RATE_CARD: RateCard = {
  items: [
    { id: 'rc_tv', placement: 'Lobby TVs (Motel, Diner)', format: 'Video 15s', pricing: 'CPM', rate: 18, unit: 'per 1,000 viewable impressions' },
    { id: 'rc_radio', placement: 'In-game radio', format: 'Audio 20s', pricing: 'CPM', rate: 9, unit: 'per 1,000 audible impressions' },
    { id: 'rc_billboard', placement: 'Street billboard (Back alley)', format: 'Image 2:1', pricing: 'Flat', rate: 3000, unit: 'per flight' },
    { id: 'rc_shelf', placement: 'Bar shelf product placement (21+)', format: '3D prop + label', pricing: 'Flat', rate: 12000, unit: 'per month' },
    { id: 'rc_poster', placement: 'Wall posters', format: 'Image 2:3', pricing: 'CPM', rate: 8, unit: 'per 1,000 viewable impressions' },
    { id: 'rc_vending', placement: 'Vending machines (Harbor Lights)', format: 'Prop wrap', pricing: 'CPM', rate: 10, unit: 'per 1,000 viewable impressions' },
    { id: 'rc_prop', placement: '3D prop placement', format: '3D prop', pricing: 'Flat', rate: 5000, unit: 'per flight' },
  ],
  tiers: [{ minSpend: 25000, discount: 0.05 }, { minSpend: 50000, discount: 0.1 }, { minSpend: 100000, discount: 0.15 }],
};
export const DEFAULT_ACCOUNT_RATES: Record<string, AccountRates> = {
  acc_lumen: { discount: 0, overrides: { rc_tv: 17, rc_radio: 8.5 }, notes: 'Annual agreement 2026: TV and radio at negotiated CPMs.' },
  acc_amryn: { discount: 0, overrides: {}, minSpend: 12000, notes: 'Bar shelf only; minimum one month.' },
  acc_fizz: { discount: 0.1, overrides: {}, notes: 'New-customer discount on the first deal.' },
};

export const rateCardOf = (s: State): RateCard => s.rateCard ?? DEFAULT_RATE_CARD;
export const accountRates = (s: State, accountId?: string): AccountRates => s.accounts.find((a) => a.id === accountId)?.rates ?? { discount: 0, overrides: {} };
export const tierFor = (card: RateCard, budget: number) => [...card.tiers].sort((a, b) => b.minSpend - a.minSpend).find((t) => budget >= t.minSpend);

export interface EffectiveRate { rate: number; base: number; source: 'negotiated' | 'discount' | 'volume' | 'card'; discount: number; label: string }
/** The price an advertiser pays for one placement: a negotiated price wins; otherwise the larger of their discount and the volume tier. */
export function effectiveRate(s: State, accountId: string | undefined, item: RateItem, budget = 0): EffectiveRate {
  const r = accountRates(s, accountId), tier = tierFor(rateCardOf(s), budget);
  const over = r.overrides[item.id];
  if (over != null && over > 0) return { rate: over, base: item.rate, source: 'negotiated', discount: item.rate ? 1 - over / item.rate : 0, label: 'Negotiated rate' };
  const d = Math.max(r.discount || 0, tier?.discount ?? 0);
  if (!d) return { rate: item.rate, base: item.rate, source: 'card', discount: 0, label: 'Card rate' };
  const rate = Math.round(item.rate * (1 - d) * 100) / 100;
  return { rate, base: item.rate, source: (r.discount || 0) >= (tier?.discount ?? 0) ? 'discount' : 'volume', discount: d, label: (r.discount || 0) >= (tier?.discount ?? 0) ? `Account discount ${Math.round(d * 100)}%` : `Volume tier ${Math.round(d * 100)}% (budget ≥ $${tier!.minSpend.toLocaleString('en-US')})` };
}
export const itemFor = (s: State, placement: string) => rateCardOf(s).items.find((i) => i.placement === placement);
