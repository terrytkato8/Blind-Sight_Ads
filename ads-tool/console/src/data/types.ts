// Data model for the Kato.8 Ads console. All of it is sample data until the console is wired to the ads backend.

export type ChannelId = 'ingame' | 'google' | 'meta' | 'tiktok' | 'amazon' | 'youtube' | 'linkedin' | 'snap' | 'pin';
export interface Channel { id: ChannelId; name: string; sub: string; color: string; connected: boolean; cpa: number }

export type GoalId = 'sales' | 'leads' | 'installs' | 'awareness' | 'traffic';
export interface Goal { id: GoalId; label: string; desc: string; metric: string; rec: ChannelId[] }

export interface Workspace { id: string; name: string; kind: 'company' | 'personal'; ownerId: string; monthlyBudget: number }
/** accountId set = an advertiser or studio contact (outside Kato.8); they see the client portal. */
export interface Member { id: string; name: string; email: string; role: string; teams: string[]; workspaces: string[]; color: string; accountId?: string }
export interface Team { id: string; name: string }

export type AssetKind = 'Product' | 'Digital product' | 'Game' | 'Brand' | 'Licensing';
/** An asset is what a campaign promotes: a product, a game, the brand. Its creatives (ad files) and campaigns hang off it. */
export interface Asset { id: string; workspaceId: string; accountId?: string; name: string; kind: AssetKind; desc: string; color: string; ownerId: string; url: string }

export type Status = 'Active' | 'Limited by budget' | 'Learning' | 'Paused' | 'Scheduled' | 'Draft';
export interface Campaign {
  id: string; workspaceId: string; assetId: string; name: string; goal: GoalId; status: Status; on: boolean;
  bid: string; start: string; end?: string; ownerId: string; pace: number; accountId?: string; dealId?: string;
  audience: { locations: string[]; ageFrom: number; ageTo: number; interests: string[]; lookalike: boolean };
  totalBudget?: number;
}
export interface AdSet { id: string; campaignId: string; channel: ChannelId; name: string; dailyBudget: number; on: boolean }
export interface Ad { id: string; adSetId: string; creativeId: string; name: string; on: boolean; weight: number }

export type CheckTone = 'pass' | 'warn' | 'fail';
export type ReviewState = 'Draft' | 'In review' | 'Advertiser review' | 'Changes requested' | 'Approved' | 'Rejected';
export type AgeGate = 'All ages' | 'Teen 13+' | 'Mature 17+' | 'Alcohol 21+' | 'Gambling';
export interface FileMeta { name: string; type: string; size: number; w?: number; h?: number; duration?: number }
export interface Version { v: number; at: number; byId: string; note: string; file?: FileMeta; thumb?: string }
export interface Pin { id: string; creativeId: string; v: number; x: number; y: number; text: string; byId: string; at: number; resolved: boolean }
export interface Creative {
  id: string; workspaceId: string; assetId: string; name: string; format: string; placement: 'Feed' | 'Story' | 'Search';
  art: string; artInk: string; headline: string; body: string; cta: string; channels: ChannelId[];
  byId: string; submitted: string; review: ReviewState; checks: [CheckTone, string, string][]; ctrTrend?: number[];
  accountId?: string; ageGate?: AgeGate; versions?: Version[]; thumb?: string; media?: string; updatedAt?: number;
}

/** Daily totals for one ad set: index 0 is the first day of the period. */
export interface Series { spend: number[]; impr: number[]; clicks: number[]; conv: number[]; rev: number[] }
export interface Metrics { cur: Record<string, Series>; prev: Record<string, Series> }

export type WidgetType = 'kpis' | 'chart' | 'notes' | 'channels' | 'budget' | 'table' | 'assets' | 'note' | 'activity' | 'arms';
export interface Widget { id: string; type: WidgetType; title: string; span: number; config?: Record<string, any> }
export interface View { id: string; name: string; ownerId: string; workspaceId: string; widgets: Widget[]; updatedAt: number }

export type NoteAction =
  | { kind: 'budget'; adSetId: string; value: number; label: string }
  | { kind: 'route'; to: string; label: string }
  | { kind: 'resume'; campaignId: string; label: string };
export interface InkNote { id: string; workspaceId: string; title: string; impact: string; body: string; action: NoteAction }

export type ShareRole = 'view' | 'comment' | 'edit';
export interface ShareTarget { members: string[]; teams: string[]; everyone: boolean }
export type CellFormat = 'text' | 'int' | 'money' | 'dec' | 'pct';
export interface SheetData { name: string; rows: (string | number | null)[][]; formats?: CellFormat[] }
export interface Share {
  id: string; kind: 'view' | 'campaign' | 'asset' | 'creative' | 'export' | 'report';
  itemId: string; title: string; link: string; fromId: string; to: ShareTarget; role: ShareRole; message: string; at: number;
  workspaceId: string; file?: { name: string; sheets: SheetData[] };
}
export interface Comment { id: string; key: string; byId: string; text: string; at: number }
export interface Activity { id: string; at: number; byId: string; text: string; link?: string; workspaceId: string }

// ── deals, money, communication, planning, admin ──

export type AccountRole = 'Owner' | 'Admin' | 'Buyer' | 'Approver' | 'Finance' | 'Viewer';
export interface BrandSafety { minAge: 0 | 13 | 17 | 18 | 21; blockedCategories: string[]; blockedKeywords: string[]; excludedGames: string[]; competitorSeparation: string[]; requireApproval: boolean; notes: string }
export interface ContractDoc { id: string; kind: 'MSA' | 'SOW' | 'IO' | 'Amendment' | 'NDA'; title: string; status: 'Draft' | 'Out for signature' | 'Signed' | 'Expired'; signedAt?: string; expires?: string; dealId?: string; value?: number }
export interface Account {
  id: string; workspaceId: string; name: string; kind: 'advertiser' | 'studio'; color: string; billingEmail: string; logo?: string;
  paymentTerms: 'Prepaid' | 'Net 30'; revShare?: number; games?: string[]; rating?: string;
  /** Negotiated pricing for an advertiser: a discount off the rate card and/or a price per placement (rate card item id). */
  rates?: { discount: number; overrides: Record<string, number>; minSpend?: number; notes?: string };
  brandSafety: BrandSafety; roles: Record<string, AccountRole>; contracts: ContractDoc[];
}
export interface DealLine { id: string; placement: string; format: string; pricing: 'CPM' | 'Flat'; units: number; rate: number }
export interface Signer { name: string; email: string; role: string; memberId?: string; status: 'waiting' | 'sent' | 'viewed' | 'signed' | 'declined'; signedAt?: number; signature?: string }
export interface Envelope { id: string; providerId?: string; provider: 'DocuSign'; status: 'created' | 'sent' | 'delivered' | 'completed' | 'declined' | 'voided'; subject: string; signers: Signer[]; sentAt?: number; completedAt?: number; docs: string[] }
export type DealStage = 'RFP' | 'Proposal' | 'SOW review' | 'Approved' | 'Signed' | 'Live' | 'Lost';
export interface Deal {
  id: string; workspaceId: string; accountId: string; studioId: string; name: string; stage: DealStage; ownerId: string; createdAt: number;
  rfp: { received: string; due: string; brief: string; budget: number; flightStart: string; flightEnd: string; objectives: string[] };
  lines: DealLine[]; terms: string; envelope?: Envelope; generated?: { campaignId: string; invoiceId: string; prepaidId: string; payoutIds: string[]; threadId: string };
  history: { at: number; byId: string; text: string }[];
}
export interface Invoice { id: string; accountId: string; dealId?: string; number: string; issued: string; due: string; amount: number; status: 'Draft' | 'Open' | 'Processing' | 'Paid' | 'Overdue' | 'Void'; lines: { desc: string; amount: number }[]; paidAt?: number; method?: string }
export interface Prepaid { id: string; accountId: string; dealId?: string; funded: number; committed: number; spent: number; status: 'Awaiting funds' | 'Funded' | 'Low balance' | 'Closed' }
export interface PaymentMethod { id: string; accountId: string; kind: 'card' | 'ach'; label: string; detail: string; isDefault: boolean }
export interface Payment { id: string; accountId: string; invoiceId?: string; prepaidId?: string; amount: number; kind: 'card' | 'ach'; method: string; at: number; status: 'Succeeded' | 'Processing' | 'Failed'; ref?: string }
export interface Payout { id: string; studioId: string; dealId?: string; period: string; gross: number; share: number; net: number; status: 'Scheduled' | 'Processing' | 'Paid'; payDate: string; lines: { item: string; impressions: number; revenue: number }[] }
export interface Thread { id: string; workspaceId: string; kind: 'campaign' | 'account' | 'deal' | 'ticket' | 'creative'; refId: string; title: string; accountId?: string }
export interface Message { id: string; threadId: string; byId: string; text: string; at: number; mentions: string[] }
export type TicketStatus = 'New' | 'Open' | 'Pending customer' | 'Resolved' | 'Closed';
export type Priority = 'Urgent' | 'High' | 'Normal' | 'Low';
export interface Ticket { id: string; accountId: string; subject: string; category: string; status: TicketStatus; priority: Priority; ownerId: string; requesterId: string; createdAt: number; firstResponseAt?: number; resolvedAt?: number; pausedMs: number; pausedAt?: number; threadId: string; slaWarned?: boolean }
export interface CalEvent { id: string; workspaceId: string; title: string; kind: 'flight' | 'launch' | 'deadline' | 'report' | 'billing' | 'meeting'; start: string; end?: string; link?: string; accountId?: string; byId: string; note?: string }
export interface ReportSchedule { id: string; accountId: string; name: string; recipients: string[]; frequency: 'Weekly' | 'Monthly'; day: string; nextSend: string; format: 'xlsx' | 'csv'; includeProof: boolean; campaignIds: string[]; lastSent?: number; active: boolean }
export interface Email { id: string; at: number; to: string[]; subject: string; body: string; kind: string; attachment?: { name: string; sheets: SheetData[] }; status?: 'queued' | 'logged' | 'sent' | 'failed'; providerId?: string; error?: string }
export interface Notification { id: string; userId: string; at: number; kind: NotifKind; text: string; link?: string; read: boolean }
export type NotifKind = 'mention' | 'approval' | 'signature' | 'billing' | 'ticket' | 'report' | 'deal' | 'system';
export interface AuditEntry { id: string; at: number; actorId: string; action: string; target: string; accountId?: string; ip: string; detail?: string }
export interface ProofItem { id: string; campaignId: string; creativeId: string; accountId: string; kind: 'screenshot' | 'clip'; at: number; build: string; level: string; placement: string; session: string; viewable: number; seconds: number; media?: string }
