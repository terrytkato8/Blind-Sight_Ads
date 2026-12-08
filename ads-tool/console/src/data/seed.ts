import type {
  Activity, Ad, AdSet, Asset, Campaign, Channel, Comment, Creative, Goal, InkNote, Member, Metrics, Series, Share, Team, View, Widget, Workspace,
} from './types.js';

// Sample data, shaped after the design canvas. Names, numbers and creatives are made up.

export const DAYS = 24; // the sample month runs Nov 1–24, 2026; the comparison period is Oct 1–24
export const MONTH_DAYS = 30;
export const dayLabel = (i: number, prev = false) => `${prev ? 'Oct' : 'Nov'} ${i + 1}`;
export const dayIso = (i: number, prev = false) => `2026-${prev ? '10' : '11'}-${String(i + 1).padStart(2, '0')}`;

export const CHANNELS: Channel[] = [
  { id: 'ingame', name: 'Kato.8 In-game', sub: 'Blind Sight TV, radio, billboards, props', color: '#6D4FC2', connected: true, cpa: 18 },
  { id: 'google', name: 'Google Ads', sub: 'Search, Shopping', color: '#A83A52', connected: true, cpa: 14 },
  { id: 'meta', name: 'Meta', sub: 'Facebook, Instagram', color: '#E57890', connected: true, cpa: 22 },
  { id: 'tiktok', name: 'TikTok', sub: 'In-feed video', color: '#17121A', connected: true, cpa: 25 },
  { id: 'amazon', name: 'Amazon', sub: 'Sponsored Products', color: '#0E7C86', connected: true, cpa: 15 },
  { id: 'youtube', name: 'YouTube', sub: 'In-stream video', color: '#B45309', connected: true, cpa: 30 },
  { id: 'linkedin', name: 'LinkedIn', sub: 'Sponsored content', color: '#9C8F96', connected: true, cpa: 80 },
  { id: 'snap', name: 'Snapchat', sub: 'Not connected', color: '#000000', connected: false, cpa: 0 },
];

export const GOALS: Goal[] = [
  { id: 'sales', label: 'Sales', desc: 'Purchases in your store. Measured by conversions and ROAS.', metric: 'Purchases', rec: ['google', 'meta', 'amazon', 'tiktok'] },
  { id: 'leads', label: 'Leads', desc: 'Sign-ups and contact forms.', metric: 'Leads', rec: ['linkedin', 'google', 'meta'] },
  { id: 'installs', label: 'App installs', desc: 'Downloads of your game or app.', metric: 'Installs', rec: ['tiktok', 'meta', 'google'] },
  { id: 'awareness', label: 'Awareness', desc: 'Reach as many people as possible.', metric: 'People reached', rec: ['youtube', 'tiktok', 'meta'] },
  { id: 'traffic', label: 'Traffic', desc: 'Visits to a page.', metric: 'Visits', rec: ['google', 'meta'] },
];

export const TEAMS: Team[] = [
  { id: 't_marketing', name: 'Marketing' }, { id: 't_creative', name: 'Creative' },
  { id: 't_finance', name: 'Finance' }, { id: 't_partners', name: 'Partnerships' },
];

export const MEMBERS: Member[] = [
  { id: 'u_terry', name: 'Terry', email: 'terry@kato8.example', role: 'Account admin', teams: ['t_marketing'], workspaces: ['ws_k8', 'ws_terry'], color: '#FCE8ED' },
  { id: 'u_mai', name: 'Mai R.', email: 'mai@kato8.example', role: 'Marketing lead', teams: ['t_marketing', 't_creative'], workspaces: ['ws_k8'], color: '#DDF1F2' },
  { id: 'u_jordan', name: 'Jordan L.', email: 'jordan@kato8.example', role: 'Growth', teams: ['t_marketing'], workspaces: ['ws_k8'], color: '#FDF0E1' },
  { id: 'u_sam', name: 'Sam K.', email: 'sam@kato8.example', role: 'Creative', teams: ['t_creative'], workspaces: ['ws_k8'], color: '#F1ECEE' },
  { id: 'u_alex', name: 'Alex P.', email: 'alex@kato8.example', role: 'Partnerships', teams: ['t_partners'], workspaces: ['ws_k8'], color: '#E8F3EC' },
  { id: 'u_priya', name: 'Priya N.', email: 'priya@kato8.example', role: 'Finance', teams: ['t_finance'], workspaces: ['ws_k8'], color: '#EFE9F7' },
  // Client contacts: they sign in to the client portal for their own account.
  { id: 'u_lena', name: 'Lena V.', email: 'lena@lumen.example', role: 'Brand lead, Lumen Audio', teams: [], workspaces: ['ws_k8'], color: '#E7F0FB', accountId: 'acc_lumen' },
  { id: 'u_omar', name: 'Omar H.', email: 'omar@amryn.example', role: 'Marketing director, Amryn', teams: [], workspaces: ['ws_k8'], color: '#EEF5E6', accountId: 'acc_amryn' },
  { id: 'u_kai', name: 'Kai M.', email: 'kai@nightowl.example', role: 'Producer, Night Owl Games', teams: [], workspaces: ['ws_k8'], color: '#FFF4D6', accountId: 'acc_nightowl' },
];

export const WORKSPACES: Workspace[] = [
  { id: 'ws_k8', name: 'Kato.8 Studios', kind: 'company', ownerId: 'u_terry', monthlyBudget: 180000 },
  { id: 'ws_terry', name: 'Terry', kind: 'personal', ownerId: 'u_terry', monthlyBudget: 1500 },
];

export const ASSETS: Asset[] = [
  { id: 'as_plush', workspaceId: 'ws_k8', name: 'Octo Plush', kind: 'Product', desc: 'The Kato.8 octopus plush, 30 cm.', color: '#E57890', ownerId: 'u_mai', url: 'kato8studios.com/plush' },
  { id: 'as_pixel', workspaceId: 'ws_k8', name: 'Pixel Pack', kind: 'Digital product', desc: 'Eight pixel-art wallpapers and a sticker sheet.', color: '#17121A', ownerId: 'u_jordan', url: 'kato8studios.com/pixel-pack' },
  { id: 'as_bs', workspaceId: 'ws_k8', name: 'Blind Sight', kind: 'Game', desc: 'Kato.8’s first-person horror game on Steam.', color: '#0E7C86', ownerId: 'u_terry', url: 'store.steampowered.com/app/blind-sight' },
  { id: 'as_studio', workspaceId: 'ws_k8', name: 'Kato.8 Studios', kind: 'Brand', desc: 'The studio brand and official store.', color: '#A83A52', ownerId: 'u_terry', url: 'kato8studios.com' },
  { id: 'as_lic', workspaceId: 'ws_k8', name: 'Character licensing', kind: 'Licensing', desc: 'License Kato.8 characters for toys and apparel.', color: '#DDF1F2', ownerId: 'u_alex', url: 'kato8studios.com/licensing' },
  { id: 'as_lumen', workspaceId: 'ws_k8', accountId: 'acc_lumen', name: 'Lumen Pro headphones', kind: 'Product', desc: 'Lumen Audio’s noise-cancelling headphones.', color: '#1F3A5F', ownerId: 'u_lena', url: 'lumen.example/pro' },
  { id: 'as_amryn', workspaceId: 'ws_k8', accountId: 'acc_amryn', name: 'Amryn Gin', kind: 'Product', desc: 'Small-batch gin. Shown to players 21+ only.', color: '#EEF1EA', ownerId: 'u_omar', url: 'amryn.example' },
  { id: 'as_prints', workspaceId: 'ws_terry', name: 'Pixel art prints', kind: 'Product', desc: 'Terry’s signed pixel-art prints.', color: '#FCE8ED', ownerId: 'u_terry', url: 'terry-prints.example' },
];

const aud = (locations = ['United States', 'Canada', 'United Kingdom'], interests = ['Pixel art', 'Indie games']) =>
  ({ locations, ageFrom: 18, ageTo: 44, interests, lookalike: true });

export const CAMPAIGNS: Campaign[] = [
  { id: 'cmp_8F21A', workspaceId: 'ws_k8', assetId: 'as_pixel', name: 'Winter Drop — Prospecting', goal: 'sales', status: 'Active', on: true, bid: 'Lowest cost', start: '2026-10-01', ownerId: 'u_jordan', pace: 72, audience: aud() },
  { id: 'cmp_3C07D', workspaceId: 'ws_k8', assetId: 'as_studio', name: 'Brand Search — Core', goal: 'sales', status: 'Limited by budget', on: true, bid: 'Maximize conversions', start: '2026-09-02', ownerId: 'u_mai', pace: 100, audience: aud(['United States', 'Canada'], []) },
  { id: 'cmp_51E9B', workspaceId: 'ws_k8', assetId: 'as_plush', name: 'Octo Plush — Retargeting', goal: 'sales', status: 'Active', on: true, bid: 'Cost cap $28', start: '2026-10-12', ownerId: 'u_mai', pace: 81, audience: aud(undefined, ['Plush toys', 'Gift shopping']) },
  { id: 'cmp_77A10', workspaceId: 'ws_k8', assetId: 'as_studio', name: 'Studio Showreel — Awareness', goal: 'awareness', status: 'Active', on: false, bid: 'Target CPM', start: '2026-09-20', ownerId: 'u_sam', pace: 0, audience: aud() },
  { id: 'cmp_9D4F2', workspaceId: 'ws_k8', assetId: 'as_lic', name: 'B2B Licensing — Leads', goal: 'leads', status: 'Learning', on: true, bid: 'Maximize leads', start: '2026-11-03', ownerId: 'u_alex', pace: 64, audience: aud(['United States', 'United Kingdom', 'Japan'], ['Toy industry', 'Licensing']) },
  { id: 'cmp_2B8C6', workspaceId: 'ws_k8', assetId: 'as_pixel', name: 'Pixel Pack — Sponsored Products', goal: 'sales', status: 'Active', on: true, bid: 'Dynamic bids', start: '2026-10-05', ownerId: 'u_jordan', pace: 88, audience: aud(['United States']) },
  { id: 'cmp_B51A0', workspaceId: 'ws_k8', assetId: 'as_bs', name: 'Blind Sight — Launch installs', goal: 'installs', status: 'Active', on: true, bid: 'Lowest cost', start: '2026-09-15', ownerId: 'u_terry', pace: 79, audience: aud(undefined, ['Horror games', 'Indie games', 'Steam']) },
  { id: 'cmp_0C7E3', workspaceId: 'ws_k8', assetId: 'as_plush', name: 'Octo Plush — Shopping', goal: 'sales', status: 'Active', on: true, bid: 'Target ROAS 500%', start: '2026-10-15', ownerId: 'u_mai', pace: 76, audience: aud() },
  { id: 'cmp_W15H1', workspaceId: 'ws_k8', assetId: 'as_bs', name: 'Blind Sight — Wishlist trailer', goal: 'awareness', status: 'Active', on: true, bid: 'Target CPV', start: '2026-10-20', ownerId: 'u_sam', pace: 70, audience: aud(undefined, ['Horror games']) },
  { id: 'cmp_T0001', workspaceId: 'ws_terry', assetId: 'as_prints', name: 'Pixel prints — Holiday', goal: 'sales', status: 'Active', on: true, bid: 'Lowest cost', start: '2026-11-01', ownerId: 'u_terry', pace: 66, audience: aud(['United States'], ['Pixel art', 'Wall art']) },
  { id: 'cmp_LUM01', workspaceId: 'ws_k8', accountId: 'acc_lumen', dealId: 'deal_lumen_q4', assetId: 'as_lumen', name: 'Lumen Pro — Holiday in-game radio & TV', goal: 'awareness', status: 'Active', on: true, bid: 'Fixed CPM $18', start: '2026-11-01', end: '2026-12-31', ownerId: 'u_jordan', pace: 84, audience: aud(['United States', 'Canada'], ['Horror games']) },
  { id: 'cmp_AMR01', workspaceId: 'ws_k8', accountId: 'acc_amryn', dealId: 'deal_amryn', assetId: 'as_amryn', name: 'Amryn — Bar shelf takeover (21+)', goal: 'awareness', status: 'Active', on: true, bid: 'Flat sponsorship', start: '2026-11-01', end: '2026-12-31', ownerId: 'u_mai', pace: 91, audience: { locations: ['United States'], ageFrom: 21, ageTo: 65, interests: [], lookalike: false } },
  { id: 'cmp_K8TV1', workspaceId: 'ws_k8', assetId: 'as_studio', name: 'Kato.8 SLICE — In-game TV', goal: 'awareness', status: 'Active', on: true, bid: 'House ad', start: '2026-11-01', ownerId: 'u_sam', pace: 60, audience: aud() },
];

// [id, campaign, channel, name, daily budget, Nov totals: spend, impressions, clicks, conversions, revenue]
type Row = [string, string, AdSet['channel'], string, number, number, number, number, number, number];
const ADSET_ROWS: Row[] = [
  ['ads_wd1', 'cmp_8F21A', 'meta', 'Lookalike 1% — past buyers', 700, 17240, 1240000, 36200, 812, 82570],
  ['ads_wd2', 'cmp_8F21A', 'meta', 'Interest — indie games', 500, 11170, 860000, 23440, 472, 48120],
  ['ads_bs1', 'cmp_3C07D', 'google', 'Kato.8 brand terms', 360, 8940, 206860, 24410, 712, 74300],
  ['ads_bs2', 'cmp_3C07D', 'google', 'Octopus merch', 150, 3610, 108380, 8020, 268, 25400],
  ['ads_bs3', 'cmp_3C07D', 'google', 'Studio + games', 90, 1850, 82940, 4230, 126, 14060],
  ['ads_op1', 'cmp_51E9B', 'tiktok', 'Site visitors 30 days', 600, 11620, 2210000, 27400, 471, 39600],
  ['ads_op2', 'cmp_51E9B', 'tiktok', 'Cart abandoners', 300, 5910, 1190000, 13740, 231, 20000],
  ['ads_sr1', 'cmp_77A10', 'youtube', 'Gaming channels', 500, 6020, 1900000, 12160, 407, 12640],
  ['ads_li1', 'cmp_9D4F2', 'linkedin', 'Toy & apparel buyers', 450, 7880, 220000, 2002, 96, 0],
  ['ads_pp1', 'cmp_2B8C6', 'amazon', 'Auto targeting', 400, 8650, 760000, 3520, 590, 45900],
  ['ads_pp2', 'cmp_2B8C6', 'amazon', 'Manual — pixel art keywords', 300, 6540, 540000, 2590, 428, 33090],
  ['ads_bl1', 'cmp_B51A0', 'google', 'App campaign — Android', 400, 9200, 610000, 18300, 1420, 9800],
  ['ads_bl2', 'cmp_B51A0', 'meta', 'Advantage+ app', 550, 12400, 1600000, 28800, 1150, 11200],
  ['ads_bl3', 'cmp_B51A0', 'tiktok', 'Horror fans', 500, 10800, 2900000, 31900, 1610, 9100],
  ['ads_sh1', 'cmp_0C7E3', 'google', 'Shopping — plush', 500, 11300, 890000, 16020, 905, 62150],
  ['ads_wl1', 'cmp_W15H1', 'youtube', 'Horror & thriller viewers', 250, 5600, 1400000, 7980, 1240, 0],
  ['ads_tp1', 'cmp_T0001', 'meta', 'Pixel art fans', 25, 520, 48000, 890, 31, 1480],
  ['ads_tp2', 'cmp_T0001', 'google', 'Prints — search', 20, 410, 12000, 640, 22, 1210],
  ['ads_lu1', 'cmp_LUM01', 'ingame', 'Blind Sight — radio & lobby TVs', 300, 6800, 940000, 7100, 520, 0],
  ['ads_lu2', 'cmp_LUM01', 'youtube', 'Horror gamers 18–34', 200, 4300, 1100000, 6100, 380, 15200],
  ['ads_am1', 'cmp_AMR01', 'ingame', 'Blind Sight — bar shelf (21+ players)', 250, 5200, 610000, 4100, 0, 0],
  ['ads_kt1', 'cmp_K8TV1', 'ingame', 'Blind Sight — lobby TVs', 150, 2900, 520000, 3300, 210, 0],
];
export const ADSETS: AdSet[] = ADSET_ROWS.map(([id, campaignId, channel, name, dailyBudget]) => ({ id, campaignId, channel, name, dailyBudget, on: true }));

const tone = (t: 'pass' | 'warn' | 'fail', a: string, b: string): [typeof t, string, string] => [t, a, b];
const passAll = (spec: string) => [tone('pass', 'Specs', spec), tone('pass', 'Brand', 'Octopus mark visible, colours match Kato.8 pink.'), tone('pass', 'Policy', 'No restricted claims found.')];

export const CREATIVES: Creative[] = [
  // In review (the queue on the review page)
  { id: 'cr_hug', workspaceId: 'ws_k8', assetId: 'as_plush', name: 'Octo Plush — Holiday drop', format: 'Image 1:1', placement: 'Feed', art: '#E57890', artInk: '#17121A', headline: 'Hug season is here', body: 'The Kato.8 octopus plush, back for the holidays. Ships by Dec 18.', cta: 'Shop now', channels: ['meta', 'tiktok', 'amazon'], byId: 'u_mai', submitted: '2h', review: 'In review',
    checks: [tone('pass', 'Specs', '1080 × 1080 PNG, 412 KB. Fits Meta, TikTok and Amazon.'), tone('pass', 'Text on image', 'Headline covers 11% of the image.'), tone('warn', 'TikTok safe zone', 'In 9:16 the CTA sits inside the bottom 96 px caption area. Move it up 40 px.'), tone('pass', 'Brand', 'Octopus mark visible, colours match Kato.8 pink.'), tone('pass', 'Policy', 'No restricted claims found.'), tone('pass', 'Landing page', 'kato8studios.com/plush loads in 1.2 s.')] },
  { id: 'cr_pp30', workspaceId: 'ws_k8', assetId: 'as_pixel', name: 'Pixel Pack bundle — 30% off', format: 'Story 9:16', placement: 'Story', art: '#17121A', artInk: '#FFFFFF', headline: '30% off the Pixel Pack', body: 'Eight pixel-art wallpapers and a sticker sheet. This week only.', cta: 'Get the pack', channels: ['meta', 'tiktok'], byId: 'u_jordan', submitted: '5h', review: 'In review',
    checks: [tone('pass', 'Specs', '1080 × 1920 MP4, 9 s.'), tone('fail', 'Offer terms', 'Says “30% off” with no end date. Meta requires the offer period on screen.'), tone('pass', 'Safe zones', 'Text clear of top and bottom UI areas.'), tone('pass', 'Brand', 'Logo in first 2 seconds.'), tone('pass', 'Audio', 'Captioned; plays fine muted.')] },
  { id: 'cr_reel', workspaceId: 'ws_k8', assetId: 'as_studio', name: 'Studio Showreel 2026 — 15s', format: 'Video 16:9', placement: 'Feed', art: '#A83A52', artInk: '#FFFFFF', headline: 'Made by Kato.8', body: 'Fifteen seconds of the games and worlds we built this year.', cta: 'Watch', channels: ['youtube'], byId: 'u_sam', submitted: '1d', review: 'In review',
    checks: [tone('pass', 'Specs', '1920 × 1080, 15 s, skippable after 5 s.'), tone('pass', 'Brand', 'Octopus in first and last frame.'), tone('pass', 'Policy', 'Music licensed (track ID on file).')] },
  { id: 'cr_bsw', workspaceId: 'ws_k8', assetId: 'as_studio', name: 'Brand search — winter copy', format: 'Search text', placement: 'Search', art: '#FCE8ED', artInk: '#17121A', headline: 'Kato.8 Studios — Official Store', body: 'Plush, prints and pixel packs from the studio behind the octopus. Free shipping over $40.', cta: 'Visit', channels: ['google'], byId: 'u_mai', submitted: '1d', review: 'In review',
    checks: [tone('pass', 'Length', 'Headline 30/30, description 84/90 characters.'), tone('warn', 'Claim', '“Free shipping over $40” must match the store’s current policy.'), tone('pass', 'Trademark', 'Kato.8 is your own mark.')] },
  { id: 'cr_b2b', workspaceId: 'ws_k8', assetId: 'as_lic', name: 'B2B licensing case study', format: 'Image 1.91:1', placement: 'Feed', art: '#DDF1F2', artInk: '#17121A', headline: 'License the octopus', body: 'How a toy brand sold 40K units with Kato.8 characters.', cta: 'Read case study', channels: ['linkedin'], byId: 'u_alex', submitted: '2d', review: 'In review',
    checks: [tone('pass', 'Specs', '1200 × 627 JPG.'), tone('pass', 'Text on image', 'Under 20%.'), tone('warn', 'Claim', '“40K units” needs a source the partner has approved.')] },
  // Changes requested
  { id: 'cr_gg2', workspaceId: 'ws_k8', assetId: 'as_plush', name: 'Gift guide carousel v2', format: 'Carousel', placement: 'Feed', art: '#A83A52', artInk: '#FFFFFF', headline: 'The octopus gift guide', body: 'Five gifts for the pixel-art fan in your life.', cta: 'Shop gifts', channels: ['meta'], byId: 'u_sam', submitted: '3d', review: 'Changes requested',
    checks: [tone('pass', 'Specs', '5 cards, 1080 × 1080.'), tone('fail', 'Pricing', 'Card 3 shows last year’s price.')] },
  { id: 'cr_bst', workspaceId: 'ws_k8', assetId: 'as_bs', name: 'Blind Sight — jump scare cut', format: 'Video 9:16', placement: 'Story', art: '#17121A', artInk: '#FFFFFF', headline: 'Don’t look away', body: 'Blind Sight. Out now on Steam.', cta: 'Install', channels: ['tiktok'], byId: 'u_sam', submitted: '4d', review: 'Changes requested',
    checks: [tone('pass', 'Specs', '1080 × 1920, 12 s.'), tone('fail', 'Policy', 'TikTok limits shocking content in the first 3 seconds.')] },
  // Approved (live or ready to use)
  { id: 'cr_hero2', workspaceId: 'ws_k8', assetId: 'as_plush', name: 'Plush hero v2', format: 'Image 4:5', placement: 'Feed', art: '#E57890', artInk: '#17121A', headline: 'Meet the octopus', body: 'Soft, squishy, pixel-perfect.', cta: 'Shop now', channels: ['meta', 'tiktok'], byId: 'u_sam', submitted: '6w', review: 'Approved', checks: passAll('1080 × 1350 JPG.'),
    ctrTrend: [1.5, 1.48, 1.45, 1.44, 1.4, 1.36, 1.3, 1.24, 1.18, 1.1, 1.05, 1.0, 0.97, 0.94] },
  { id: 'cr_unbox', workspaceId: 'ws_k8', assetId: 'as_plush', name: 'Plush unboxing — 6s', format: 'Video 9:16', placement: 'Story', art: '#17121A', artInk: '#FFFFFF', headline: 'Unbox a hug', body: 'Six seconds of pure squish.', cta: 'Shop now', channels: ['tiktok', 'meta'], byId: 'u_sam', submitted: '3w', review: 'Approved', checks: passAll('1080 × 1920 MP4, 6 s.'),
    ctrTrend: [1.5, 1.6, 1.55, 1.63, 1.58, 1.6, 1.66, 1.59, 1.61, 1.64, 1.6, 1.63, 1.6, 1.62] },
  { id: 'cr_gift', workspaceId: 'ws_k8', assetId: 'as_plush', name: 'Gift guide carousel', format: 'Carousel', placement: 'Feed', art: '#A83A52', artInk: '#FFFFFF', headline: 'Gifts with arms', body: 'The octopus gift guide.', cta: 'Shop gifts', channels: ['meta', 'google', 'amazon'], byId: 'u_sam', submitted: '4d', review: 'Approved', checks: passAll('4 cards, 1080 × 1080.'),
    ctrTrend: [0.8, 1.3, 0.9, 1.2, 1.05, 1.22, 1.1, 1.18, 1.15, 1.2, 1.16, 1.19, 1.17, 1.18] },
  { id: 'cr_store', workspaceId: 'ws_k8', assetId: 'as_studio', name: 'Official Store — search', format: 'Search text', placement: 'Search', art: '#FCE8ED', artInk: '#17121A', headline: 'Kato.8 Studios — Official Store', body: 'Plush, prints and pixel packs from the studio behind the octopus.', cta: 'Visit', channels: ['google'], byId: 'u_mai', submitted: '8w', review: 'Approved', checks: passAll('Headline 30/30.') },
  { id: 'cr_loop', workspaceId: 'ws_k8', assetId: 'as_pixel', name: 'Pixel octopus loop', format: 'Video 1:1', placement: 'Feed', art: '#DDF1F2', artInk: '#17121A', headline: 'Eight arms, eight wallpapers', body: 'The Pixel Pack. Instant download.', cta: 'Get the pack', channels: ['meta', 'tiktok', 'amazon'], byId: 'u_jordan', submitted: '5w', review: 'Approved', checks: passAll('1080 × 1080 MP4, 8 s.') },
  { id: 'cr_ppstill', workspaceId: 'ws_k8', assetId: 'as_pixel', name: 'Pixel Pack — product tile', format: 'Image 1:1', placement: 'Feed', art: '#17121A', artInk: '#FFFFFF', headline: 'The Pixel Pack', body: 'Wallpapers and stickers for pixel-art fans.', cta: 'Buy now', channels: ['amazon', 'google'], byId: 'u_jordan', submitted: '5w', review: 'Approved', checks: passAll('1000 × 1000 PNG.') },
  { id: 'cr_bstrailer', workspaceId: 'ws_k8', assetId: 'as_bs', name: 'Blind Sight — launch trailer 30s', format: 'Video 16:9', placement: 'Feed', art: '#0E7C86', artInk: '#FFFFFF', headline: 'Blind Sight is out now', body: 'Trust your ears. Out now on Steam.', cta: 'Install', channels: ['youtube', 'meta', 'google', 'tiktok'], byId: 'u_sam', submitted: '5w', review: 'Approved', checks: passAll('1920 × 1080, 30 s.') },
  { id: 'cr_bsstill', workspaceId: 'ws_k8', assetId: 'as_bs', name: 'Blind Sight — key art', format: 'Image 1:1', placement: 'Feed', art: '#17121A', artInk: '#FFFFFF', headline: 'Wishlist Blind Sight', body: 'A horror game you play with your ears.', cta: 'Wishlist', channels: ['meta', 'tiktok', 'google'], byId: 'u_sam', submitted: '6w', review: 'Approved', checks: passAll('1080 × 1080 PNG.') },
  { id: 'cr_reel25', workspaceId: 'ws_k8', assetId: 'as_studio', name: 'Studio Showreel 2025', format: 'Video 16:9', placement: 'Feed', art: '#A83A52', artInk: '#FFFFFF', headline: 'Made by Kato.8', body: 'A year of games and worlds.', cta: 'Watch', channels: ['youtube'], byId: 'u_sam', submitted: '9w', review: 'Approved', checks: passAll('1920 × 1080, 20 s.') },
  { id: 'cr_lic1', workspaceId: 'ws_k8', assetId: 'as_lic', name: 'Licensing one-pager', format: 'Image 1.91:1', placement: 'Feed', art: '#DDF1F2', artInk: '#17121A', headline: 'Put the octopus on your shelf', body: 'License Kato.8 characters for toys and apparel.', cta: 'Get the deck', channels: ['linkedin'], byId: 'u_alex', submitted: '3w', review: 'Approved', checks: passAll('1200 × 627 JPG.') },
  { id: 'cr_print', workspaceId: 'ws_terry', assetId: 'as_prints', name: 'Signed print — gift', format: 'Image 4:5', placement: 'Feed', art: '#FCE8ED', artInk: '#17121A', headline: 'A pixel print they’ll keep', body: 'Signed, numbered, ships in a tube.', cta: 'Shop prints', channels: ['meta', 'google'], byId: 'u_terry', submitted: '4w', review: 'Approved', checks: passAll('1080 × 1350 JPG.') },
  // Client creatives for in-game placements
  { id: 'cr_lumtv', workspaceId: 'ws_k8', accountId: 'acc_lumen', assetId: 'as_lumen', name: 'Lumen Pro — 15s lobby TV spot', format: 'Video 16:9', placement: 'Feed', art: '#1F3A5F', artInk: '#FFFFFF', headline: 'Hear everything', body: 'Lumen Pro. Noise-cancelling for the moments that matter.', cta: 'Learn more', channels: ['ingame', 'youtube'], byId: 'u_sam', submitted: '1d', review: 'Advertiser review', ageGate: 'All ages', checks: passAll('1920 × 1080 MP4, 15 s, 18 MB.'),
    versions: [{ v: 1, at: Date.now() - 5 * 864e5, byId: 'u_sam', note: 'First cut', file: { name: 'lumen-pro-15s-v1.mp4', type: 'video/mp4', size: 19800000, w: 1920, h: 1080, duration: 15 } }, { v: 2, at: Date.now() - 864e5, byId: 'u_sam', note: 'Brighter end card, logo 10% larger', file: { name: 'lumen-pro-15s-v2.mp4', type: 'video/mp4', size: 18100000, w: 1920, h: 1080, duration: 15 } }] },
  { id: 'cr_lumradio', workspaceId: 'ws_k8', accountId: 'acc_lumen', assetId: 'as_lumen', name: 'Lumen Pro — 20s radio spot', format: 'Audio 20s', placement: 'Feed', art: '#2B4C7E', artInk: '#FFFFFF', headline: 'Lumen Pro', body: 'Heard on Blind Sight’s in-game radio.', cta: 'Listen', channels: ['ingame'], byId: 'u_jordan', submitted: '5w', review: 'Approved', ageGate: 'All ages', checks: passAll('MP3, 20 s, −16 LUFS.') },
  { id: 'cr_amrbb', workspaceId: 'ws_k8', accountId: 'acc_amryn', assetId: 'as_amryn', name: 'Amryn — bottle label (bar shelf)', format: 'Image 2048×640', placement: 'Feed', art: '#EEF1EA', artInk: '#17121A', headline: 'Amryn', body: 'Small-batch gin. Please drink responsibly.', cta: 'Find a bar', channels: ['ingame'], byId: 'u_sam', submitted: '4w', review: 'Approved', ageGate: 'Alcohol 21+', thumb: './media/amryn-label.jpg', media: './media/amryn-label.jpg', checks: [tone('pass', 'Specs', '2048 × 640 JPG, 241 KB. Fits the bottle label UVs.'), tone('pass', 'Age gate', 'Alcohol 21+: served only to verified 21+ players.'), tone('pass', 'Brand safety', 'Not shown near minors or in the school level.')] },
  { id: 'cr_amrpost', workspaceId: 'ws_k8', accountId: 'acc_amryn', assetId: 'as_amryn', name: 'Amryn — winter bar poster', format: 'Image 2:3', placement: 'Feed', art: '#DDE6D8', artInk: '#17121A', headline: 'Winter, distilled', body: 'Amryn Gin.', cta: 'Find a bar', channels: ['ingame'], byId: 'u_sam', submitted: 'now', review: 'Draft', ageGate: 'Alcohol 21+', checks: [tone('warn', 'Specs', 'Poster is 1000 × 1400; the bar wall frame wants 1024 × 1536.')] },
  { id: 'cr_slice', workspaceId: 'ws_k8', assetId: 'as_studio', name: 'Kato.8 SLICE — TV spot', format: 'Video 9:16', placement: 'Story', art: '#17121A', artInk: '#FFFFFF', headline: 'Kato.8 SLICE', body: 'Now on every TV in Blind Sight.', cta: 'Watch', channels: ['ingame'], byId: 'u_sam', submitted: '3w', review: 'Approved', ageGate: 'All ages', thumb: './media/clip-poster.jpg', media: './media/kato8-slice-clip.mp4', checks: passAll('360 × 640 MP4 (web encode).') },
];

// Which creatives each ad set runs: [ad set, creative, weight]
const AD_ROWS: [string, string, number][] = [
  ['ads_wd1', 'cr_loop', 3], ['ads_wd1', 'cr_ppstill', 2], ['ads_wd2', 'cr_loop', 1],
  ['ads_bs1', 'cr_store', 1], ['ads_bs2', 'cr_store', 1], ['ads_bs3', 'cr_store', 1],
  ['ads_op1', 'cr_hero2', 2], ['ads_op1', 'cr_unbox', 3], ['ads_op2', 'cr_hero2', 1], ['ads_op2', 'cr_gift', 1],
  ['ads_sr1', 'cr_reel25', 1], ['ads_li1', 'cr_lic1', 1],
  ['ads_pp1', 'cr_ppstill', 1], ['ads_pp2', 'cr_ppstill', 2], ['ads_pp2', 'cr_loop', 1],
  ['ads_bl1', 'cr_bstrailer', 1], ['ads_bl2', 'cr_bstrailer', 2], ['ads_bl2', 'cr_bsstill', 1], ['ads_bl3', 'cr_bstrailer', 1],
  ['ads_sh1', 'cr_gift', 1], ['ads_wl1', 'cr_bstrailer', 1], ['ads_tp1', 'cr_print', 1], ['ads_tp2', 'cr_print', 1],
  ['ads_lu1', 'cr_lumradio', 2], ['ads_lu1', 'cr_lumtv', 1], ['ads_lu2', 'cr_lumtv', 1], ['ads_am1', 'cr_amrbb', 1], ['ads_kt1', 'cr_slice', 1],
];
export const ADS: Ad[] = AD_ROWS.map(([adSetId, creativeId, weight], i) => ({
  id: `ad_${String(i + 1).padStart(3, '0')}`, adSetId, creativeId, weight, on: true,
  name: CREATIVES.find((c) => c.id === creativeId)!.name,
}));

// ── daily metrics: deterministic shapes scaled to each ad set's totals ──

function rng(seed: number) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function shape(seed: number, trend: number, zeroFrom = DAYS) {
  const r = rng(seed), out: number[] = [];
  for (let i = 0; i < DAYS; i++) out.push(i >= zeroFrom ? 0 : Math.max(0.2, 1 + 0.22 * Math.sin(i * 0.55 + seed) + 0.12 * Math.sin(i * 1.7 + seed * 2) + trend * (i - DAYS / 2) + (r() - 0.5) * 0.18));
  return out;
}
const scale = (s: number[], total: number, round = true) => { const sum = s.reduce((a, b) => a + b, 0) || 1; return s.map((v) => (round ? Math.round((v / sum) * total) : (v / sum) * total)); };

function buildMetrics(): Metrics {
  const cur: Record<string, Series> = {}, prev: Record<string, Series> = {};
  ADSET_ROWS.forEach(([id, cmp, , , daily, spend, impr, clicks, conv, rev], k) => {
    const paused = cmp === 'cmp_77A10' ? DAYS - 6 : DAYS; // the showreel has been paused for 6 days
    const late = cmp === 'cmp_9D4F2' ? 2 : 0; // licensing started Nov 3
    const s = shape(k * 7 + 3, 0.012, paused).map((v, i) => (i < late ? 0 : v));
    const limited = cmp === 'cmp_3C07D';
    let sp = scale(s, spend);
    if (limited) sp = sp.map((v) => Math.min(v, daily)); // Brand Search hits its cap
    const conShape = s.map((v, i) => v * (1 + 0.08 * Math.sin(i * 0.9 + k)));
    cur[id] = { spend: sp, impr: scale(s, impr), clicks: scale(s, clicks), conv: scale(conShape, conv), rev: scale(conShape, rev) };
    const p = shape(k * 11 + 5, 0.004).map((v) => (cmp === 'cmp_9D4F2' || cmp === 'cmp_T0001' ? 0 : v));
    const f = [0.92, 0.95, 0.91, 0.86, 0.89];
    prev[id] = {
      spend: scale(p, spend * f[0]), impr: scale(p, impr * f[1]), clicks: scale(p, clicks * f[2]), conv: scale(p, conv * f[3]), rev: scale(p, rev * f[4]),
    };
  });
  return { cur, prev };
}
export const METRICS: Metrics = buildMetrics();

export const NOTES: InkNote[] = [
  { id: 'n1', workspaceId: 'ws_k8', title: 'Brand Search — Core is limited by budget', impact: '+110 conv.', body: 'Raising its main ad group from $360 to $510 a day (campaign $600 → $750) could add about 110 conversions this month at a similar CPA.', action: { kind: 'budget', adSetId: 'ads_bs1', value: 510, label: 'Apply $750/day' } },
  { id: 'n2', workspaceId: 'ws_k8', title: 'Octo Plush ads are fatiguing', impact: 'CTR −31%', body: 'Click-through on Plush hero v2 fell 31% over 7 days. Rotate in fresh creatives.', action: { kind: 'route', to: '/creatives', label: 'Review creatives' } },
  { id: 'n3', workspaceId: 'ws_k8', title: 'Studio Showreel has been paused 6 days', impact: '$14.79 CPA', body: 'It had your lowest YouTube CPA in October. Resume it for the holiday push?', action: { kind: 'resume', campaignId: 'cmp_77A10', label: 'Resume' } },
  { id: 'n4', workspaceId: 'ws_terry', title: 'Prints convert best on Meta', impact: '+8 sales', body: 'Moving $10/day from search to Meta could add about 8 sales before Christmas.', action: { kind: 'budget', adSetId: 'ads_tp1', value: 35, label: 'Apply $35/day on Meta' } },
];

let wid = 0;
export const newId = (p: string) => `${p}_${Date.now().toString(36)}${(wid++).toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
// Fixed ids: the default overview is rebuilt on each render until someone edits it, so its ids must not change.
const w = (type: Widget['type'], title: string, span: number, config?: Record<string, any>): Widget => ({ id: `w_${type}`, type, title, span, config });

export const defaultWidgets = (): Widget[] => [
  w('kpis', 'Key metrics', 12, { metrics: ['spend', 'impr', 'clicks', 'ctr', 'conv', 'cpa', 'roas'], plotted: ['spend', 'conv'] }),
  w('chart', 'Daily performance', 8),
  w('notes', 'Ink notes', 4),
  w('channels', 'Channel mix', 6),
  w('budget', 'November budget', 6),
  w('table', 'Campaigns', 12, { level: 'Campaigns' }),
];

export const VIEWS: View[] = [
  { id: 'v_holiday', name: 'Holiday push — team board', ownerId: 'u_mai', workspaceId: 'ws_k8', updatedAt: Date.now() - 3 * 3600e3, widgets: [
    { id: 'w_h1', type: 'note', title: 'This week', span: 4, config: { text: 'Plush ships by Dec 18. Push Octo Plush on TikTok and Meta; keep Brand Search uncapped through Dec 20.' } },
    { id: 'w_h2', type: 'kpis', title: 'Holiday KPIs', span: 8, config: { metrics: ['spend', 'conv', 'cpa', 'roas'], plotted: ['conv'] } },
    { id: 'w_h3', type: 'assets', title: 'By asset', span: 6 },
    { id: 'w_h4', type: 'budget', title: 'November budget', span: 6 },
    { id: 'w_h5', type: 'table', title: 'Plush campaigns', span: 12, config: { level: 'Campaigns', asset: 'as_plush' } },
  ] },
];

const H = 3600e3;
export const SHARES: Share[] = [
  { id: 'sh_1', kind: 'view', itemId: 'v_holiday', title: 'Holiday push — team board', link: '/overview?view=v_holiday', fromId: 'u_mai', to: { members: [], teams: ['t_marketing'], everyone: false }, role: 'edit', message: 'Board for the holiday push. Add your notes here.', at: Date.now() - 3 * H, workspaceId: 'ws_k8' },
  { id: 'sh_2', kind: 'campaign', itemId: 'cmp_3C07D', title: 'Brand Search — Core', link: '/campaigns/cmp_3C07D', fromId: 'u_priya', to: { members: ['u_terry'], teams: [], everyone: false }, role: 'comment', message: 'Budget increase is fine by finance if CPA stays under $15.', at: Date.now() - 20 * H, workspaceId: 'ws_k8' },
  { id: 'sh_3', kind: 'asset', itemId: 'as_bs', title: 'Blind Sight', link: '/assets/as_bs', fromId: 'u_terry', to: { members: [], teams: [], everyone: true }, role: 'view', message: 'Launch results by channel, for everyone.', at: Date.now() - 40 * H, workspaceId: 'ws_k8' },
];
export const COMMENTS: Comment[] = [
  { id: 'cm_1', key: 'creative:cr_hug', byId: 'u_mai', text: 'Plush photo is final. Can we run this on Meta and TikTok from Monday?', at: Date.now() - 2 * H },
  { id: 'cm_2', key: 'campaign:cmp_3C07D', byId: 'u_priya', text: 'OK to go to $750/day if CPA stays under $15.', at: Date.now() - 20 * H },
];
export const ACTIVITY: Activity[] = [
  { id: 'ac_1', at: Date.now() - 2 * H, byId: 'u_mai', text: 'submitted “Octo Plush — Holiday drop” for review', link: '/creatives', workspaceId: 'ws_k8' },
  { id: 'ac_2', at: Date.now() - 3 * H, byId: 'u_mai', text: 'shared “Holiday push — team board” with Marketing', link: '/overview?view=v_holiday', workspaceId: 'ws_k8' },
  { id: 'ac_3', at: Date.now() - 20 * H, byId: 'u_priya', text: 'commented on Brand Search — Core', link: '/campaigns/cmp_3C07D', workspaceId: 'ws_k8' },
  { id: 'ac_4', at: Date.now() - 40 * H, byId: 'u_terry', text: 'shared Blind Sight results with everyone at Kato.8 Studios', link: '/assets/as_bs', workspaceId: 'ws_k8' },
  { id: 'ac_5', at: Date.now() - 6 * 24 * H, byId: 'u_sam', text: 'paused Studio Showreel — Awareness', link: '/campaigns/cmp_77A10', workspaceId: 'ws_k8' },
];
