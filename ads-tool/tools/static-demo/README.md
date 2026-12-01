# Static demo

`ads-tool/demo/` is the dashboard as a static site: the built app, a fetch stand-in that answers from
`data/recorded.json`, and the media the asset library shows. It needs no server, so any static host can serve it
(for example `npx vercel ads-tool/demo --prod`, or GitHub Pages). The clock is held at the recording time so the date
ranges line up. Writes show "changes are not saved"; email sign-in is turned off; "Explore as the studio" and
"Explore as an advertiser" open the recorded demo sessions.

Rebuild after dashboard or data changes (run from a scratch folder that holds a copy of ads-tool as `app/`):

```bash
cd app/backend && npm install && npm run seed && PORT=8799 npm start   # in one terminal
cd app/dashboard && npm install && npm run build                     # before starting the server
node tools/static-demo/record.cjs recorded.json                       # signs in to the demo, visits every page
python3 tools/static-demo/build.py <scratch folder> <out folder> <short mp4 clip>
```

Player details are kept only for the players near the top of each list, to keep the data file small; other ids say
"Not in the demo sample". The demo data is the simulated personas only; no real player data is in it.
