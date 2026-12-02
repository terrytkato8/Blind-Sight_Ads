import type {
  Account, AuditEntry, BrandSafety, CalEvent, Deal, Email, Invoice, Message, Notification, Payment, PaymentMethod, Payout, Pin, Prepaid, ProofItem, ReportSchedule, Thread, Ticket,
} from './types.js';

// Sample data for deals, billing, messaging, support, planning and admin. Times are relative to when the demo first loads.
const H = 3600e3, D = 24 * H, now = Date.now();

const safety = (p: Partial<BrandSafety>): BrandSafety => ({ minAge: 0, blockedCategories: [], blockedKeywords: [], excludedGames: [], competitorSeparation: [], requireApproval: true, notes: '', ...p });

export const ACCOUNTS: Account[] = [
  { id: 'acc_lumen', workspaceId: 'ws_k8', name: 'Lumen Audio', kind: 'advertiser', color: '#1F3A5F', billingEmail: 'ap@lumen.example', logo: './media/lumen-logo.svg', paymentTerms: 'Net 30',
    brandSafety: safety({ minAge: 13, blockedCategories: ['Gambling', 'Political'], blockedKeywords: ['cheap', 'knockoff'], competitorSeparation: ['Sonix', 'Bassline'], notes: 'No placement within 2 rooms of another audio brand. Logo must stay legible at 1080p.' }),
    roles: { u_lena: 'Owner', u_terry: 'Admin', u_jordan: 'Buyer', u_priya: 'Finance', u_mai: 'Viewer' },
    contracts: [
      { id: 'ct_l1', kind: 'MSA', title: 'Master services agreement', status: 'Signed', signedAt: '2026-03-02', expires: '2028-03-01' },
      { id: 'ct_l2', kind: 'IO', title: 'IO-2026-031 · Holiday in-game radio & TV', status: 'Signed', signedAt: '2026-10-21', dealId: 'deal_lumen_q4', value: 18400 },
      { id: 'ct_l3', kind: 'SOW', title: 'SOW · Lumen Pro Q1 launch', status: 'Draft', dealId: 'deal_lumen_q1', value: 31800 },
    ] },
  { id: 'acc_amryn', workspaceId: 'ws_k8', name: 'Amryn', kind: 'advertiser', color: '#5E7A4F', billingEmail: 'finance@amryn.example', paymentTerms: 'Prepaid',
    brandSafety: safety({ minAge: 21, blockedCategories: ['Content aimed at minors', 'Drink-driving scenes'], excludedGames: ['Harbor Lights (rated T)'], blockedKeywords: ['shots', 'binge'], competitorSeparation: ['Other spirits brands'], notes: 'Alcohol: serve only to players whose verified age is 21+ (18+ outside the US). Always show the responsibility line.' }),
    roles: { u_omar: 'Owner', u_terry: 'Admin', u_mai: 'Buyer', u_priya: 'Finance' },
    contracts: [
      { id: 'ct_a1', kind: 'MSA', title: 'Master services agreement', status: 'Signed', signedAt: '2026-06-14', expires: '2027-06-13' },
      { id: 'ct_a2', kind: 'IO', title: 'IO-2026-034 · Holiday bar shelf takeover', status: 'Signed', signedAt: '2026-10-25', dealId: 'deal_amryn', value: 24000 },
    ] },
  { id: 'acc_fizz', workspaceId: 'ws_k8', name: 'Fizzbit Soda', kind: 'advertiser', color: '#E0613F', billingEmail: 'billing@fizzbit.example', paymentTerms: 'Prepaid',
    brandSafety: safety({ minAge: 0, blockedCategories: ['Horror gore'], notes: 'Family brand: Harbor Lights only, no horror titles.' }),
    roles: { u_terry: 'Admin', u_jordan: 'Buyer' }, contracts: [{ id: 'ct_f1', kind: 'NDA', title: 'Mutual NDA', status: 'Signed', signedAt: '2026-11-18' }] },
  { id: 'acc_k8games', workspaceId: 'ws_k8', name: 'Kato.8 Games (Blind Sight)', kind: 'studio', color: '#0E7C86', billingEmail: 'studio@kato8.example', paymentTerms: 'Net 30', revShare: 0.7, games: ['Blind Sight'], rating: 'M (17+)',
    brandSafety: safety({ minAge: 17, blockedCategories: ['Gambling'], notes: 'Rated M: no ads aimed at children. No ads in the school level.' }),
    roles: { u_terry: 'Owner', u_priya: 'Finance', u_sam: 'Viewer' },
    contracts: [{ id: 'ct_k1', kind: 'MSA', title: 'Publisher agreement · 70% revenue share', status: 'Signed', signedAt: '2026-01-10', expires: '2029-01-09' }] },
  { id: 'acc_nightowl', workspaceId: 'ws_k8', name: 'Night Owl Games', kind: 'studio', color: '#3B2E5A', billingEmail: 'kai@nightowl.example', paymentTerms: 'Net 30', revShare: 0.65, games: ['Harbor Lights'], rating: 'T (13+)',
    brandSafety: safety({ minAge: 13, blockedCategories: ['Alcohol', 'Gambling', 'Horror gore'], notes: 'Rated T: no alcohol, no gambling.' }),
    roles: { u_kai: 'Owner', u_terry: 'Admin', u_priya: 'Finance' },
    contracts: [{ id: 'ct_n1', kind: 'MSA', title: 'Publisher agreement · 65% revenue share', status: 'Signed', signedAt: '2026-08-01', expires: '2028-07-31' }] },
];

const hist = (...h: [number, string, string][]) => h.map(([ago, byId, text]) => ({ at: now - ago, byId, text }));
export const DEALS: Deal[] = [
  { id: 'deal_fizz', workspaceId: 'ws_k8', accountId: 'acc_fizz', studioId: 'acc_nightowl', name: 'Fizzbit — Summer of Harbor Lights', stage: 'RFP', ownerId: 'u_jordan', createdAt: now - 2 * D,
    rfp: { received: '2026-11-29', due: '2026-12-05', brief: 'Product placement for Fizzbit Soda in a family-friendly game: vending machines and billboards, plus a short in-game radio jingle.', budget: 20000, flightStart: '2027-01-15', flightEnd: '2027-03-15', objectives: ['Awareness among 13–24', 'Brand recall'] },
    lines: [], terms: '', history: hist([2 * D, 'u_jordan', 'RFP received from billing@fizzbit.example']) },
  { id: 'deal_lumen_q1', workspaceId: 'ws_k8', accountId: 'acc_lumen', studioId: 'acc_k8games', name: 'Lumen Pro — Q1 launch in Blind Sight', stage: 'SOW review', ownerId: 'u_terry', createdAt: now - 9 * D,
    rfp: { received: '2026-11-20', due: '2026-11-27', brief: 'Launch Lumen Pro to horror players: lobby TVs, radio, and a billboard in the street level.', budget: 32000, flightStart: '2027-01-05', flightEnd: '2027-02-28', objectives: ['Reach 18–34 gamers', 'Audible impressions'] },
    lines: [
      { id: 'l1', placement: 'Lobby TVs (Motel, Diner)', format: 'Video 15s', pricing: 'CPM', units: 1200000, rate: 18 },
      { id: 'l2', placement: 'In-game radio', format: 'Audio 20s', pricing: 'CPM', units: 800000, rate: 9 },
      { id: 'l3', placement: 'Street billboard (Back alley)', format: 'Image 2:1', pricing: 'Flat', units: 1, rate: 3000 },
    ],
    terms: 'Net 30 from invoice. Impressions counted as viewable (TV, billboard) or audible (radio) per the Kato.8 measurement spec. Make-goods for under-delivery over 10%.',
    history: hist([9 * D, 'u_terry', 'RFP received'], [7 * D, 'u_terry', 'Proposal sent'], [2 * D, 'u_terry', 'SOW sent to Lena V. for approval']) },
  { id: 'deal_lumen_q4', workspaceId: 'ws_k8', accountId: 'acc_lumen', studioId: 'acc_k8games', name: 'Lumen — Holiday in-game radio & TV', stage: 'Live', ownerId: 'u_jordan', createdAt: now - 50 * D,
    rfp: { received: '2026-10-02', due: '2026-10-09', brief: 'Holiday awareness for Lumen Pro.', budget: 18400, flightStart: '2026-11-01', flightEnd: '2026-12-31', objectives: ['Audible impressions'] },
    lines: [{ id: 'l1', placement: 'In-game radio + lobby TVs', format: 'Audio 20s / Video 15s', pricing: 'CPM', units: 1000000, rate: 18.4 }],
    terms: 'Net 30.', envelope: { id: 'env_8812', provider: 'DocuSign', status: 'completed', subject: 'IO-2026-031 · Lumen holiday', docs: ['IO-2026-031.pdf'], sentAt: now - 42 * D, completedAt: now - 41 * D,
      signers: [{ name: 'Lena V.', email: 'lena@lumen.example', role: 'Advertiser', memberId: 'u_lena', status: 'signed', signedAt: now - 41 * D, signature: 'Lena V.' }, { name: 'Terry', email: 'terry@kato8.example', role: 'Kato.8', memberId: 'u_terry', status: 'signed', signedAt: now - 41 * D, signature: 'Terry' }] },
    generated: { campaignId: 'cmp_LUM01', invoiceId: 'inv_152', prepaidId: 'pp_lumen', payoutIds: ['po_k8_nov'], threadId: 'th_cmp_LUM01' },
    history: hist([50 * D, 'u_jordan', 'RFP received'], [44 * D, 'u_jordan', 'SOW approved by Lena V.; billing, payouts and campaign generated'], [41 * D, 'u_terry', 'IO signed by all parties (DocuSign)'], [31 * D, 'u_jordan', 'Campaign live']) },
  { id: 'deal_amryn', workspaceId: 'ws_k8', accountId: 'acc_amryn', studioId: 'acc_k8games', name: 'Amryn — Holiday bar shelf takeover', stage: 'Live', ownerId: 'u_mai', createdAt: now - 45 * D,
    rfp: { received: '2026-10-10', due: '2026-10-17', brief: 'Amryn bottle on the bar shelf in the Bar level, 21+ players only.', budget: 24000, flightStart: '2026-11-01', flightEnd: '2026-12-31', objectives: ['Viewable impressions among 21+'] },
    lines: [{ id: 'l1', placement: 'Bar shelf product placement (21+)', format: '3D prop + label', pricing: 'Flat', units: 1, rate: 24000 }],
    terms: 'Prepaid. Served only to verified 21+ players.', envelope: { id: 'env_8840', provider: 'DocuSign', status: 'completed', subject: 'IO-2026-034 · Amryn holiday', docs: ['IO-2026-034.pdf'], sentAt: now - 38 * D, completedAt: now - 37 * D,
      signers: [{ name: 'Omar H.', email: 'omar@amryn.example', role: 'Advertiser', memberId: 'u_omar', status: 'signed', signedAt: now - 37 * D, signature: 'Omar H.' }, { name: 'Terry', email: 'terry@kato8.example', role: 'Kato.8', memberId: 'u_terry', status: 'signed', signedAt: now - 37 * D, signature: 'Terry' }] },
    generated: { campaignId: 'cmp_AMR01', invoiceId: 'inv_141', prepaidId: 'pp_amryn', payoutIds: ['po_k8_nov'], threadId: 'th_deal_amryn' },
    history: hist([45 * D, 'u_mai', 'RFP received'], [39 * D, 'u_mai', 'SOW approved by Omar H.; billing, payouts and campaign generated'], [37 * D, 'u_terry', 'IO signed by all parties (DocuSign)'], [36 * D, 'u_omar', 'Prepaid budget funded by card']) },
];

export const INVOICES: Invoice[] = [
  { id: 'inv_141', accountId: 'acc_amryn', dealId: 'deal_amryn', number: 'INV-2026-0141', issued: '2026-10-25', due: '2026-10-25', amount: 24000, status: 'Paid', lines: [{ desc: 'Bar shelf takeover, Nov 1 – Dec 31 (prepaid)', amount: 24000 }], paidAt: now - 36 * D, method: 'Visa •••• 4242' },
  { id: 'inv_137', accountId: 'acc_lumen', number: 'INV-2026-0137', issued: '2026-10-01', due: '2026-10-31', amount: 9800, status: 'Paid', lines: [{ desc: 'September in-game radio', amount: 9800 }], paidAt: now - 33 * D, method: 'ACH · Chase •••• 6789' },
  { id: 'inv_152', accountId: 'acc_lumen', dealId: 'deal_lumen_q4', number: 'INV-2026-0152', issued: '2026-11-15', due: '2026-12-15', amount: 18400, status: 'Open', lines: [{ desc: 'Holiday in-game radio & TV, 1,000,000 impressions at $18.40 CPM', amount: 18400 }] },
  { id: 'inv_149', accountId: 'acc_lumen', number: 'INV-2026-0149', issued: '2026-10-20', due: '2026-11-19', amount: 2600, status: 'Overdue', lines: [{ desc: 'Make-good adjustment, October radio', amount: 2600 }] },
];
export const PREPAIDS: Prepaid[] = [
  { id: 'pp_amryn', accountId: 'acc_amryn', dealId: 'deal_amryn', funded: 24000, committed: 24000, spent: 5200, status: 'Funded' },
  { id: 'pp_lumen', accountId: 'acc_lumen', funded: 12000, committed: 11100, spent: 11100, status: 'Low balance' },
];
export const METHODS: PaymentMethod[] = [
  { id: 'pm_1', accountId: 'acc_amryn', kind: 'card', label: 'Visa •••• 4242', detail: 'Expires 08/28', isDefault: true },
  { id: 'pm_2', accountId: 'acc_lumen', kind: 'ach', label: 'Chase checking •••• 6789', detail: 'Verified bank account', isDefault: true },
  { id: 'pm_3', accountId: 'acc_lumen', kind: 'card', label: 'Amex •••• 0005', detail: 'Expires 02/27', isDefault: false },
];
export const PAYMENTS: Payment[] = [
  { id: 'pay_1', accountId: 'acc_amryn', invoiceId: 'inv_141', prepaidId: 'pp_amryn', amount: 24000, kind: 'card', method: 'Visa •••• 4242', at: now - 36 * D, status: 'Succeeded' },
  { id: 'pay_2', accountId: 'acc_lumen', invoiceId: 'inv_137', amount: 9800, kind: 'ach', method: 'Chase checking •••• 6789', at: now - 33 * D, status: 'Succeeded' },
  { id: 'pay_3', accountId: 'acc_lumen', prepaidId: 'pp_lumen', amount: 12000, kind: 'ach', method: 'Chase checking •••• 6789', at: now - 60 * D, status: 'Succeeded' },
];
export const PAYOUTS: Payout[] = [
  { id: 'po_k8_oct', studioId: 'acc_k8games', period: 'October 2026', gross: 15800, share: 0.7, net: 11060, status: 'Paid', payDate: '2026-11-15', lines: [{ item: 'Lumen — September/October radio', impressions: 610000, revenue: 9800 }, { item: 'House ads and backfill', impressions: 420000, revenue: 6000 }] },
  { id: 'po_k8_nov', studioId: 'acc_k8games', period: 'November 2026', gross: 26900, share: 0.7, net: 18830, status: 'Scheduled', payDate: '2026-12-15', lines: [{ item: 'Lumen — Holiday in-game radio & TV', impressions: 940000, revenue: 14900 }, { item: 'Amryn — Bar shelf takeover (21+)', impressions: 610000, revenue: 12000 }] },
  { id: 'po_no_nov', studioId: 'acc_nightowl', period: 'November 2026', gross: 3100, share: 0.65, net: 2015, status: 'Scheduled', payDate: '2026-12-15', lines: [{ item: 'House ads and backfill — Harbor Lights', impressions: 280000, revenue: 3100 }] },
];

export const THREADS: Thread[] = [
  { id: 'th_acc_lumen', workspaceId: 'ws_k8', kind: 'account', refId: 'acc_lumen', title: 'Lumen Audio', accountId: 'acc_lumen' },
  { id: 'th_acc_amryn', workspaceId: 'ws_k8', kind: 'account', refId: 'acc_amryn', title: 'Amryn', accountId: 'acc_amryn' },
  { id: 'th_cmp_LUM01', workspaceId: 'ws_k8', kind: 'campaign', refId: 'cmp_LUM01', title: 'Lumen Pro — Holiday in-game radio & TV', accountId: 'acc_lumen' },
  { id: 'th_cmp_3C07D', workspaceId: 'ws_k8', kind: 'campaign', refId: 'cmp_3C07D', title: 'Brand Search — Core' },
  { id: 'th_deal_amryn', workspaceId: 'ws_k8', kind: 'deal', refId: 'deal_amryn', title: 'Amryn — Holiday bar shelf takeover', accountId: 'acc_amryn' },
  { id: 'th_deal_lumen_q1', workspaceId: 'ws_k8', kind: 'deal', refId: 'deal_lumen_q1', title: 'Lumen Pro — Q1 launch in Blind Sight', accountId: 'acc_lumen' },
  { id: 'th_tk_101', workspaceId: 'ws_k8', kind: 'ticket', refId: 'tk_101', title: 'Ticket #101', accountId: 'acc_lumen' },
  { id: 'th_tk_102', workspaceId: 'ws_k8', kind: 'ticket', refId: 'tk_102', title: 'Ticket #102', accountId: 'acc_amryn' },
  { id: 'th_tk_103', workspaceId: 'ws_k8', kind: 'ticket', refId: 'tk_103', title: 'Ticket #103', accountId: 'acc_nightowl' },
  { id: 'th_tk_104', workspaceId: 'ws_k8', kind: 'ticket', refId: 'tk_104', title: 'Ticket #104', accountId: 'acc_lumen' },
  { id: 'th_tk_100', workspaceId: 'ws_k8', kind: 'ticket', refId: 'tk_100', title: 'Ticket #100', accountId: 'acc_amryn' },
];
const m = (id: string, threadId: string, byId: string, ago: number, text: string, mentions: string[] = []): Message => ({ id, threadId, byId, text, at: now - ago, mentions });
export const MESSAGES: Message[] = [
  m('ms_1', 'th_acc_lumen', 'u_lena', 26 * H, 'Can we get the Q1 SOW by Friday? Our launch date moved to Jan 5.'),
  m('ms_2', 'th_acc_lumen', 'u_terry', 25 * H, '@Lena V. yes — sending it Thursday. @Jordan L. can you price the billboard as a flat fee?', ['u_lena', 'u_jordan']),
  m('ms_3', 'th_acc_lumen', 'u_jordan', 24 * H, 'Done: $3,000 flat for the back-alley billboard, Jan 5 – Feb 28.'),
  m('ms_4', 'th_cmp_LUM01', 'u_lena', 5 * H, '@Terry the radio spot sounds great in the motel. Can we add the diner TVs next week?', ['u_terry']),
  m('ms_5', 'th_cmp_3C07D', 'u_priya', 20 * H, 'OK to go to $750/day if CPA stays under $15.'),
  m('ms_6', 'th_deal_amryn', 'u_omar', 10 * D, 'Funded the prepaid budget. Please confirm the 21+ gate is on before launch.'),
  m('ms_7', 'th_deal_amryn', 'u_mai', 10 * D - 2 * H, '@Omar H. confirmed: the bottle only renders for players with a verified age of 21+. Under-21 players see a soda bottle instead.', ['u_omar']),
  m('ms_8', 'th_deal_lumen_q1', 'u_terry', 2 * D, 'SOW attached for review, @Lena V.. Approving it sets up the IO for signature, your invoice and the campaign.', ['u_lena']),
  m('ms_9', 'th_tk_101', 'u_lena', 3 * H, 'The radio ad clips at high volume in the Motel level. Recording attached.'),
  m('ms_10', 'th_tk_101', 'u_jordan', 2 * H, 'Reproduced on build 1.2.1. Looks like the radio emitter adds +6 dB; fix is in 1.2.2. Will confirm when it ships.'),
  m('ms_11', 'th_tk_102', 'u_omar', 5 * H, 'Finance needs proof-of-play screenshots for November before they close the books.'),
  m('ms_12', 'th_tk_103', 'u_kai', 30 * H, 'Our November statement is missing Harbor Lights week 3.'),
  m('ms_13', 'th_tk_103', 'u_priya', 28 * H, 'Week 3 traffic was flagged as invalid (bot spike, Nov 15–17). Can you confirm the build you shipped that week?'),
  m('ms_14', 'th_tk_104', 'u_lena', 50 * 60e3, 'The billboard looks stretched on ultrawide monitors (3440×1440).'),
  m('ms_15', 'th_tk_100', 'u_omar', 9 * D, 'Can we exclude the school level?'),
  m('ms_16', 'th_tk_100', 'u_mai', 9 * D - 3 * H, 'Done: brand safety rules now exclude the school level for Amryn.'),
];

export const SLA: Record<string, { first: number; resolve: number }> = { Urgent: { first: 1, resolve: 8 }, High: { first: 4, resolve: 24 }, Normal: { first: 8, resolve: 72 }, Low: { first: 24, resolve: 120 } };
export const TICKETS: Ticket[] = [
  { id: 'tk_104', accountId: 'acc_lumen', subject: 'Billboard stretched on ultrawide monitors', category: 'Creative / rendering', status: 'New', priority: 'Urgent', ownerId: 'u_sam', requesterId: 'u_lena', createdAt: now - 50 * 60e3, pausedMs: 0, threadId: 'th_tk_104' },
  { id: 'tk_101', accountId: 'acc_lumen', subject: 'Radio ad clipping at high volume in the Motel level', category: 'Delivery', status: 'Open', priority: 'High', ownerId: 'u_jordan', requesterId: 'u_lena', createdAt: now - 3 * H, firstResponseAt: now - 2 * H, pausedMs: 0, threadId: 'th_tk_101' },
  { id: 'tk_102', accountId: 'acc_amryn', subject: 'Proof-of-play for the November invoice', category: 'Reporting', status: 'New', priority: 'Normal', ownerId: 'u_terry', requesterId: 'u_omar', createdAt: now - 5 * H, pausedMs: 0, threadId: 'th_tk_102' },
  { id: 'tk_103', accountId: 'acc_nightowl', subject: 'Payout statement missing Harbor Lights week 3', category: 'Billing', status: 'Pending customer', priority: 'Normal', ownerId: 'u_priya', requesterId: 'u_kai', createdAt: now - 30 * H, firstResponseAt: now - 28 * H, pausedMs: 0, pausedAt: now - 28 * H, threadId: 'th_tk_103' },
  { id: 'tk_100', accountId: 'acc_amryn', subject: 'Exclude the school level', category: 'Brand safety', status: 'Resolved', priority: 'Normal', ownerId: 'u_mai', requesterId: 'u_omar', createdAt: now - 9 * D, firstResponseAt: now - 9 * D + 3 * H, resolvedAt: now - 9 * D + 3 * H, pausedMs: 0, threadId: 'th_tk_100' },
];

export const PINS: Pin[] = [
  { id: 'pin_1', creativeId: 'cr_lumtv', v: 2, x: 0.22, y: 0.3, text: 'Logo needs a bit more padding from the edge.', byId: 'u_lena', at: now - 6 * H, resolved: false },
  { id: 'pin_2', creativeId: 'cr_lumtv', v: 2, x: 0.62, y: 0.68, text: 'Could the tagline read “Hear everything. Miss nothing.”?', byId: 'u_lena', at: now - 6 * H, resolved: false },
  { id: 'pin_3', creativeId: 'cr_lumtv', v: 1, x: 0.5, y: 0.5, text: 'End card too dark in the motel lighting.', byId: 'u_lena', at: now - 4 * D, resolved: true },
];

export const EVENTS: CalEvent[] = [
  { id: 'ev_1', workspaceId: 'ws_k8', title: 'Lumen Q1 kickoff call', kind: 'meeting', start: '2026-12-03', accountId: 'acc_lumen', byId: 'u_terry', note: 'Video call, 30 min' },
  { id: 'ev_2', workspaceId: 'ws_k8', title: 'Blind Sight 1.3 patch (new diner placements)', kind: 'launch', start: '2026-12-10', byId: 'u_terry' },
  { id: 'ev_3', workspaceId: 'ws_k8', title: 'Holiday creative freeze', kind: 'deadline', start: '2026-12-18', byId: 'u_mai', note: 'No new creatives go live after this until Jan 2.' },
];

export const SCHEDULES: ReportSchedule[] = [
  { id: 'rs_1', accountId: 'acc_lumen', name: 'Lumen weekly delivery', recipients: ['lena@lumen.example', 'jordan@kato8.example'], frequency: 'Weekly', day: 'Monday', nextSend: '2026-12-07', format: 'xlsx', includeProof: false, campaignIds: ['cmp_LUM01'], lastSent: now - 7 * D, active: true },
  { id: 'rs_2', accountId: 'acc_amryn', name: 'Amryn monthly proof of play', recipients: ['omar@amryn.example', 'finance@amryn.example'], frequency: 'Monthly', day: '1st', nextSend: '2027-01-01', format: 'xlsx', includeProof: true, campaignIds: ['cmp_AMR01'], lastSent: now - 1 * D, active: true },
];

const LEVELS = ['Motel lobby', 'Diner', 'Back alley', 'Bar'];
export const PROOF: ProofItem[] = [
  ...['cmp_LUM01', 'cmp_AMR01', 'cmp_K8TV1'].flatMap((cmp, k) => Array.from({ length: 4 }, (_, i): ProofItem => ({
    id: `pf_${k}_${i}`, campaignId: cmp, creativeId: cmp === 'cmp_LUM01' ? (i % 2 ? 'cr_lumtv' : 'cr_lumradio') : cmp === 'cmp_AMR01' ? 'cr_amrbb' : 'cr_slice', accountId: cmp === 'cmp_LUM01' ? 'acc_lumen' : cmp === 'cmp_AMR01' ? 'acc_amryn' : '',
    kind: cmp === 'cmp_K8TV1' && i < 2 ? 'clip' : 'screenshot', at: now - (i * 2 + k + 1) * 9 * H, build: i % 2 ? 'bs-1.2.1-win64-shipping-4907' : 'bs-1.2.0-win64-shipping-4821',
    level: cmp === 'cmp_AMR01' ? 'Bar' : LEVELS[(i + k) % 3], placement: cmp === 'cmp_AMR01' ? 'Bar shelf' : (cmp === 'cmp_LUM01' && i % 2 === 0) ? 'Radio' : 'Lobby TV',
    session: `s_${(91234 + i * 77 + k * 13).toString(16)}`, viewable: 0.62 + ((i * 7 + k * 3) % 30) / 100, seconds: 4 + ((i + k) % 5) * 3, media: cmp === 'cmp_K8TV1' && i < 2 ? './media/kato8-slice-clip.mp4' : undefined,
  }))),
];

export const NOTIFS: Notification[] = [
  { id: 'nt_1', userId: 'u_terry', at: now - 5 * H, kind: 'mention', text: 'Lena V. mentioned you in Lumen Pro — Holiday in-game radio & TV', link: '/messages?t=th_cmp_LUM01', read: false },
  { id: 'nt_2', userId: 'u_terry', at: now - 50 * 60e3, kind: 'ticket', text: 'Urgent ticket #104 from Lumen Audio: first response due within the hour', link: '/support?t=tk_104', read: false },
  { id: 'nt_3', userId: 'u_terry', at: now - 2 * D, kind: 'deal', text: 'SOW for Lumen Pro — Q1 launch sent to Lena V. for approval', link: '/deals/deal_lumen_q1', read: true },
  { id: 'nt_4', userId: 'u_lena', at: now - 2 * D, kind: 'approval', text: 'SOW for Lumen Pro — Q1 launch is ready for your approval', link: '/deals/deal_lumen_q1', read: false },
  { id: 'nt_5', userId: 'u_lena', at: now - 24 * H, kind: 'approval', text: 'Lumen Pro — 15s lobby TV spot (v2) is ready for your approval', link: '/approvals?c=cr_lumtv', read: false },
  { id: 'nt_6', userId: 'u_lena', at: now - 25 * H, kind: 'mention', text: 'Terry mentioned you in Lumen Audio', link: '/messages?t=th_acc_lumen', read: true },
  { id: 'nt_7', userId: 'u_priya', at: now - 3 * D, kind: 'billing', text: 'INV-2026-0149 for Lumen Audio is overdue ($2,600)', link: '/billing?tab=invoices', read: false },
  { id: 'nt_8', userId: 'u_kai', at: now - 28 * H, kind: 'ticket', text: 'Priya N. replied to ticket #103', link: '/support?t=tk_103', read: false },
];
export const EMAILS: Email[] = [
  { id: 'em_1', at: now - 7 * D, to: ['lena@lumen.example', 'jordan@kato8.example'], subject: 'Lumen weekly delivery — Nov 16–22', body: 'Your weekly delivery report is attached.', kind: 'report' },
  { id: 'em_2', at: now - 2 * D, to: ['lena@lumen.example'], subject: 'Action needed: approve the SOW for Lumen Pro — Q1 launch', body: 'Terry sent you a statement of work to approve.', kind: 'approval' },
  { id: 'em_3', at: now - 24 * H, to: ['lena@lumen.example'], subject: 'Creative ready for approval: Lumen Pro — 15s lobby TV spot (v2)', body: 'Open the approval page to approve or request changes.', kind: 'approval' },
];
export const AUDIT: AuditEntry[] = [
  { id: 'au_1', at: now - 41 * D, actorId: 'u_lena', action: 'Signed envelope', target: 'IO-2026-031 (DocuSign env_8812)', accountId: 'acc_lumen', ip: '203.0.113.24' },
  { id: 'au_2', at: now - 36 * D, actorId: 'u_omar', action: 'Paid invoice', target: 'INV-2026-0141 · $24,000 by card', accountId: 'acc_amryn', ip: '198.51.100.7' },
  { id: 'au_3', at: now - 9 * D, actorId: 'u_mai', action: 'Changed brand safety rules', target: 'Amryn: excluded the school level', accountId: 'acc_amryn', ip: '192.0.2.41' },
  { id: 'au_4', at: now - 6 * D, actorId: 'u_sam', action: 'Paused campaign', target: 'Studio Showreel — Awareness', ip: '192.0.2.18' },
  { id: 'au_5', at: now - 2 * D, actorId: 'u_terry', action: 'Sent SOW for approval', target: 'Lumen Pro — Q1 launch', accountId: 'acc_lumen', ip: '192.0.2.10' },
  { id: 'au_6', at: now - 24 * H, actorId: 'u_sam', action: 'Uploaded version', target: 'Lumen Pro — 15s lobby TV spot v2', accountId: 'acc_lumen', ip: '192.0.2.18' },
];
