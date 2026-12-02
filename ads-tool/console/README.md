# Kato.8 Ads console

The cross-channel ads console (Google Ads, Meta, TikTok, Amazon, YouTube, LinkedIn) built from the Kato.8 Ads design handoff
(design canvas: Main, Campaign, Creatives, Builder and the six mobile screens). It runs entirely in the browser on **sample data**:
nothing is sent anywhere, and changes are saved in the browser's localStorage. "Reset demo" in the top bar restores the sample data.

```bash
npm install
npm run dev      # http://localhost:5174
npm run build    # static site in dist/, deployable to any static host (Vercel config in vercel.json)
```

## Screens

| Route | From the design | What it adds |
|---|---|---|
| `#/overview` | Main, MobileOverview | Editable in place (below), saved views, sharing, spreadsheet export |
| `#/campaigns` | Main's campaign table, MobileCampaigns | Campaigns / Ad sets / Ads / **Assets** / Channels tabs, group by asset or channel, filters in the URL, click-to-edit daily budgets, delivery switches with undo |
| `#/campaigns/:id` | Campaign, MobileCampaign | Breakdown by ad set, ad or channel; team comments; Edit budget panel (bottom sheet on mobile) with Kato's forecast |
| `#/creatives` | Creatives, MobileCreatives | Changes requested / Approved / Live performance tabs; upload a creative for an asset (Kato's checks run on it) |
| `#/create` | Builder, MobileBuilder, MobileLaunch | A first step, **What are you promoting?** (pick or add an asset, run as company or personal); fixed or Kato-rebalanced split; launches real campaigns into the store |
| `#/assets`, `#/assets/:id` | — | Everything a campaign promotes (product, game, brand…), with its campaigns, creatives, KPIs and an asset × channel grid |
| `#/shared` | — | Shared with you / by you / company-wide, attached spreadsheets, team activity |
| `#/admin` | — | Team membership (who receives "share with Marketing"), invite, company or personal workspaces |

Audiences and Goals are not designed yet and show a placeholder.

## Overview: edit on the page

* Hover a widget for its toolbar: drag **⋮⋮** to move it (or use ← →), pick a width, duplicate, remove (with Undo).
* Drag a widget's right edge to resize it; it snaps to the 12-column grid.
* Click any title, the view name, a note, or the monthly budget to edit it in place.
* Click a KPI card to plot it on the chart; drag cards to reorder; **+ Metric** adds one, ✕ removes one.
* **+ Add widget** opens the gallery (KPIs, chart, Ink notes, channel mix, budget, by asset, campaign table, note, team activity).
* **+ View** makes another named dashboard; **Share view** sends it to people, teams or the whole company with view, comment
  or edit access. People with edit access change the shared board for everyone; others can make their own copy.
* On mobile, **Customize** shows the same tools stacked (move up/down, remove).

## Export and sharing

* **Export** (overview, campaign tables, a campaign, an asset): a real `.xlsx` workbook written in the browser
  (`src/lib/export.ts`, no dependencies) with Summary, Daily, Campaigns, Ad sets, Ads, Assets, Channels and Asset by channel
  sheets; or CSV of the main table; or **Copy for Google Sheets** (tab-separated, pastes into columns).
* **Share** on a view, campaign, asset, creative or export: people, teams, or everyone in the company workspace, with a message
  and optionally a spreadsheet snapshot the recipient can download from **Shared**. Every change and share goes to team activity.
* Demo only: switch person from the account menu (top right) to see what each teammate receives.

## Deals, money, communication, planning, admin

| Route | What it does |
|---|---|
| `#/deals`, `#/deals/:id` | Pipeline RFP → Proposal → SOW review → Approved → Signed → Live. Build the proposal from line items (CPM or flat), send the SOW; the advertiser approves it or requests changes. **Approving the SOW generates everything downstream** (`approveSow` in `src/ops.ts`): the IO envelope for e-signature, the invoice, a prepaid budget (prepaid accounts), one payout statement per flight month for the studio at its revenue share, a draft campaign on the in-game arm, a deal thread, and calendar dates. When every signer has signed, the campaign is scheduled and the IO is filed under the account’s contracts. |
| `#/billing` | Payment portal: invoices (pay by card or ACH), prepaid budgets (fund / top up), saved payment methods, payment history, studio payout statements (download as .xlsx, release). |
| `#/messages` | Threads tied to each campaign, account, deal and creative. `@` autocompletes people; mentioned people get a notification and an email (per their settings). The same thread shows on the campaign, deal and account pages. |
| `#/support` | Tickets with status, priority, owner, category, and live SLA timers for first response and resolution (paused while waiting on the client). Staff replies stop the first-response clock. |
| `#/approvals` | Advertiser approval of creatives: comments pinned to exact spots on a specific version, in-game preview, spec checks, conversation; Approve or Request changes. Creatives for accounts that require approval go here after Kato.8’s internal review. |
| `#/gallery` | Team asset gallery: who made each version, version history with file details, status (Draft, In review, Changes requested, Approved, Live), upload new versions. |
| Upload portal | Reads the actual file in the browser (type, size, pixel size, length) and checks it against the placement spec (in-game TV, radio, billboard, poster, bottle label, 3D prop, social formats), the age-gate category, and the account’s brand safety rules. Failing files can only be saved as drafts. |
| In-game preview | The creative on the Blind Sight lobby TV, alley billboard, bar-shelf bottle or radio, with lighting, distance and player age; shows screen coverage, estimated viewability, and the age gate swapping in a house ad. |
| `#/calendar` | Shared month calendar. Flights, launches, RFP and creative deadlines, invoice due dates, payouts and report sends come from the data; people add meetings and deadlines. Export as `.ics`. |
| `#/insights` | Scheduled reports per advertiser (recipients, weekly/monthly, .xlsx/.csv, optional proof of play) with Send now; proof-of-play screenshots and clips with build, level, session and viewability; sent history. |
| `#/accounts/:id` | Per account: people and roles (Owner, Admin, Buyer, Approver, Finance, Viewer) with a permissions matrix, contracts (MSA, SOW, IO, NDA), editable brand safety rules, messages. |
| `#/admin` | Adds the audit log (every change, who, when, IP; filter and export), the email outbox, and roles across accounts. |
| `#/rates` | Rate card: the base price list per placement (CPM or flat), volume tiers for bigger budgets, a price check for any advertiser and budget, every advertiser’s effective rates, and each studio’s revenue share. An advertiser pays their negotiated price for a placement if they have one, otherwise the card rate less the bigger of their account discount and the volume tier. Proposals price their lines from this. Only Finance and account admins can change prices; every change is audited and the advertiser is notified. |
| `#/accounts/:id?tab=rates` / `tab=share` | One advertiser’s negotiated rates, or one studio’s revenue share (optionally re-applied to payouts still scheduled; paid ones never change). Clients see theirs read-only. |
| `#/forecast` | Spend forecast for the next 30, 60 or 90 days, by channel, campaign or asset, for all advertisers or one (clients see their own). Seven models (last value, same day last week, 7-day average, linear trend, exponential smoothing, Holt, Holt-Winters weekly) are each trained on Nov 1–17 and scored on Nov 18–24; each group uses its most accurate model (`src/core/forecast.ts`). Forecasts stop at today’s daily budgets, paused campaigns spend nothing, and signed IOs that haven’t started are added from their flight dates. Shows an 80% range, a model scoreboard you can overlay on the chart, and exports to .xlsx. |
| Bell, `#/notifications` | Notification center with unread count; per-person in-app and email settings for each kind. |

**Client portal.** Advertiser and studio contacts (Lena V. at Lumen Audio, Omar H. at Amryn, Kai M. at Night Owl Games) see only
their account: approvals, messages, deals and IOs, billing or payouts, reports and proof, calendar, support. Switch to them from
the account menu to try the client side of each flow.

**Two ways to run.** On its own (the Vercel site, `npm run dev`) the console is a demo: sample data in this browser, and you
can switch people from the account menu. Served by the Kato.8 Ads server (`/console/`), or pointed at one with
`?api=https://server`, it signs people in and the server holds the data:

* Every action that touches deals, money, messages, tickets, approvals, contracts or roles is a named action
  (`src/core/actions.ts`). The browser shows the result at once; the server checks the person may do it, runs the same
  code (`src/core/`, `src/ops.ts` are imported by `backend/src/console/`), and its result is kept.
* Everyday edits (campaigns, views, assets) go up as record changes; the server checks and audits each one.
* Clients see only their own account, enforced by the server. Changes reach every open browser at once (server push).
* Payments go through Stripe (or test mode), e-signature through DocuSign (or in-app), email through Resend (or the
  outbox). Uploads are stored on the server, which reads each file’s real type, size and length for the spec checks.

Setting it up: `../DEPLOY.md`. Server code: `../backend/src/console/`, tests: `../backend/test/console.test.ts`.

## Code

```
src/data/seed.ts      sample workspaces, team, assets, campaigns, ad sets, ads, creatives and daily metrics (Nov 1–24 vs Oct 1–24)
src/data/metrics.ts   totals, daily series, CTR / CPA / ROAS, date ranges
src/core/             React-free rules shared with the server: state, actions, creative specs, spreadsheet files
src/store.tsx         demo store (this browser) and server store (sign-in, sync, server push)
src/ops.ts            deals pipeline, billing, messaging, support, permissions, notifications, email, audit
src/lib/api.ts        talking to the backend
src/data/seed2.ts     sample accounts, deals, invoices, payouts, threads, tickets, pins, calendar, reports, proof of play
src/lib/report.ts     rows for every level and the spreadsheet workbook, shared by tables and exports
src/lib/export.ts     .xlsx / .csv / clipboard export
src/components/       shell pieces: tables, share dialog and export menu, charts, dialogs, editable text
src/pages/            one file per screen
```

To connect it to a real backend, replace the seed and the `set(...)` updates in `store.tsx` with API calls; `report.ts` and the
pages only read `State`.
