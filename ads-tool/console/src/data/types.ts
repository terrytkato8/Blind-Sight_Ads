// Data model for the Kato.8 Ads console. All of it is sample data until the console is wired to the ads backend.

export type ChannelId = 'google' | 'meta' | 'tiktok' | 'amazon' | 'youtube' | 'linkedin' | 'snap' | 'pin';
export interface Channel { id: ChannelId; name: string; sub: string; color: string; connected: boolean; cpa: number }

export type GoalId = 'sales' | 'leads' | 'installs' | 'awareness' | 'traffic';
export interface Goal { id: GoalId; label: string; desc: string; metric: string; rec: ChannelId[] }

export interface Workspace { id: string; name: string; kind: 'company' | 'personal'; ownerId: string; monthlyBudget: number }
export interface Member { id: string; name: string; email: string; role: string; teams: string[]; workspaces: string[]; color: string }
export interface Team { id: string; name: string }

export type AssetKind = 'Product' | 'Digital product' | 'Game' | 'Brand' | 'Licensing';
/** An asset is what a campaign promotes: a product, a game, the brand. Its creatives (ad files) and campaigns hang off it. */
export interface Asset { id: string; workspaceId: string; name: string; kind: AssetKind; desc: string; color: string; ownerId: string; url: string }

export type Status = 'Active' | 'Limited by budget' | 'Learning' | 'Paused' | 'Scheduled' | 'Draft';
export interface Campaign {
  id: string; workspaceId: string; assetId: string; name: string; goal: GoalId; status: Status; on: boolean;
  bid: string; start: string; end?: string; ownerId: string; pace: number;
  audience: { locations: string[]; ageFrom: number; ageTo: number; interests: string[]; lookalike: boolean };
  totalBudget?: number;
}
export interface AdSet { id: string; campaignId: string; channel: ChannelId; name: string; dailyBudget: number; on: boolean }
export interface Ad { id: string; adSetId: string; creativeId: string; name: string; on: boolean; weight: number }

export type CheckTone = 'pass' | 'warn' | 'fail';
export type ReviewState = 'In review' | 'Changes requested' | 'Approved' | 'Rejected';
export interface Creative {
  id: string; workspaceId: string; assetId: string; name: string; format: string; placement: 'Feed' | 'Story' | 'Search';
  art: string; artInk: string; headline: string; body: string; cta: string; channels: ChannelId[];
  byId: string; submitted: string; review: ReviewState; checks: [CheckTone, string, string][]; ctrTrend?: number[];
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
