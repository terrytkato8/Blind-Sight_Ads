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

Audiences, Insights & reports, Goals and Billing are not designed yet and show a placeholder.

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

## Code

```
src/data/seed.ts      sample workspaces, team, assets, campaigns, ad sets, ads, creatives and daily metrics (Nov 1–24 vs Oct 1–24)
src/data/metrics.ts   totals, daily series, CTR / CPA / ROAS, date ranges
src/store.tsx         app state (localStorage), selectors, sharing rules, budget updates
src/lib/report.ts     rows for every level and the spreadsheet workbook, shared by tables and exports
src/lib/export.ts     .xlsx / .csv / clipboard export
src/components/       shell pieces: tables, share dialog and export menu, charts, dialogs, editable text
src/pages/            one file per screen
```

To connect it to a real backend, replace the seed and the `set(...)` updates in `store.tsx` with API calls; `report.ts` and the
pages only read `State`.
