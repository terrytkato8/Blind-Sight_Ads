import { Empty } from '../components/ui';

const COPY: Record<string, [string, string, string, string]> = {
  audiences: ['Audiences', 'Saved audiences and lookalikes are not designed yet. For now, set an audience per campaign in the builder.', '#/create', 'Create a campaign'],
  insights: ['Insights & reports', 'Scheduled reports are not designed yet. Every table can already be exported to a spreadsheet and shared with your team.', '#/campaigns', 'Open campaigns to export'],
  goals: ['Goals', 'Account goals are not designed yet. Each campaign has its own goal, chosen first in the builder.', '#/create', 'Create a campaign'],
  billing: ['Billing', 'Invoices and payment methods are not designed yet. The monthly budget lives on the Overview’s budget widget; click it to change it.', '#/overview', 'Go to Overview'],
};
export function NotDesigned({ which }: { which: string }) {
  const [title, body, href, cta] = COPY[which] ?? ['Page not found', 'There is nothing at this address.', '#/overview', 'Go to Overview'];
  return (
    <div className="page">
      <div className="page-head"><div><p className="eyebrow">Not designed yet</p><h1 className="h1">{title}</h1></div></div>
      <Empty title="Coming soon" action={<a className="btn primary" href={href}>{cta}</a>}>{body}</Empty>
    </div>
  );
}
