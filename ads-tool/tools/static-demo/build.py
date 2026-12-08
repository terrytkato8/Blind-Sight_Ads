# Builds the static demo: the dashboard bundle inlined into one page, plus recorded sample data and media files.
import json, re, sys, os, shutil, base64
src, out = sys.argv[1], sys.argv[2]
app = os.path.join(src, 'app')
d = json.load(open(os.path.join(src, 'recorded.json')))
rec = d['rec']
# Keep player details only for players the lists show near the top, so the data file stays small.
keep = set()
for k, v in rec.items():
    if ' GET /v1/players?' in k:
        try:
            for r in json.loads(v['body']).get('players', [])[:60]: keep.add(r['player_id'])
        except Exception: pass
for k in list(rec):
    m = re.match(r'\S* GET /v1/(?:journeys/)?players/([^/?\s]+) ', k)
    if m and m.group(1) not in keep: del rec[k]
    elif '/logo' in k: del rec[k]
blob = json.dumps({'t0': d['t0'], 'tokens': d['tokens'], 'rec': rec}, separators=(',', ':'))
blob = blob.replace('/cdn/c/', 'media/').replace('/v1/accounts/acct_demo_advertiser/logo?', 'media/lumen-logo.svg?')
shutil.rmtree(out, ignore_errors=True); os.makedirs(os.path.join(out, 'data')); os.makedirs(os.path.join(out, 'media'))
open(os.path.join(out, 'data', 'recorded.json'), 'w').write(blob)
# Media the asset library shows.
store = os.path.join(app, 'backend', 'data', 'assets')
for sha in set(re.findall(r'media/([0-9a-f]{64}\.\w+)', blob)):
    p = os.path.join(store, sha)
    if not os.path.exists(p):
        for root, _, files in os.walk(store):
            if sha in files: p = os.path.join(root, sha)
    if sha.endswith('.mp4'): p = sys.argv[3]  # a short clip stands in for the full video
    if os.path.exists(p) and os.path.getsize(p) < 3_000_000: shutil.copy(p, os.path.join(out, 'media', sha))
    else: print('skipped media', sha)
import urllib.request
svg = urllib.request.urlopen('http://127.0.0.1:8799/v1/accounts/acct_demo_advertiser/logo').read()
open(os.path.join(out, 'media', 'lumen-logo.svg'), 'wb').write(svg)
dist = os.path.join(app, 'dashboard', 'dist')
png = 'data:image/png;base64,' + base64.b64encode(open(os.path.join(dist, 'kato8-octopus.png'), 'rb').read()).decode()
js = open(next(os.path.join(dist, 'assets', f) for f in os.listdir(os.path.join(dist, 'assets')) if f.endswith('.js'))).read().replace('"/kato8-octopus.png"', json.dumps(png))
css = open(next(os.path.join(dist, 'assets', f) for f in os.listdir(os.path.join(dist, 'assets')) if f.endswith('.css'))).read()
mock = open(os.path.join(os.path.dirname(__file__), 'mock.js')).read().replace('__T0__', str(d['t0']))
html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Kato.8 Ads demo</title>
<meta name="claude:search" content="A clickable demo of the Kato.8 in-game ads dashboard with simulated Blind Sight sample data. Explore as the studio or as an advertiser to browse overview metrics, audience, player journeys, spend, schedules and assets, and try on colour themes built from a company logo in Settings, Branding. An ad analytics console, like a campaign reporting dashboard." />
<link rel="icon" type="image/png" href="{png}" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500&family=Pixelify+Sans:wght@600&display=swap" rel="stylesheet" />
<style>{css}
.pv-banner {{ background: var(--accent-soft, var(--surface-2)); color: var(--text-primary); font-size: 13px; padding: 8px 16px; border-bottom: 1px solid var(--border); }}
#pv-toast {{ position: fixed; right: 16px; bottom: 16px; background: var(--text-primary); color: var(--surface-1, #fff); padding: 10px 14px; border-radius: 8px; font-size: 13px; z-index: 50; }}
</style>
</head>
<body>
<div class="pv-banner"><b>Demo with sample data.</b> 14 days of simulated Blind Sight traffic. Pick "Explore as the studio" or "Explore as an advertiser". Pages, filters and player details work; changes are not saved. Players and numbers are fictional.</div>
<div id="root"></div>
<div id="pv-toast" role="status" hidden></div>
<script>{mock}</script>
<script type="module">{js}</script>
</body>
</html>
'''
open(os.path.join(out, 'index.html'), 'w').write(html)
for root, _, files in os.walk(out):
    for f in files: print(os.path.getsize(os.path.join(root, f)), os.path.join(root, f)[len(out):])
