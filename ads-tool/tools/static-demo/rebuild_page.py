# Rebuilds only demo/index.html from a fresh dashboard build, keeping the recorded data and media already in demo/.
# Use it after UI-only changes:  (cd dashboard && npm run build) && python3 tools/static-demo/rebuild_page.py
import json, os, re, sys
here = os.path.dirname(os.path.abspath(__file__))
root = os.path.abspath(os.path.join(here, '..', '..'))
demo = os.path.join(root, 'demo')
dist = os.path.join(root, 'dashboard', 'dist')
t0 = json.load(open(os.path.join(demo, 'data', 'recorded.json')))['t0']
old = open(os.path.join(demo, 'index.html')).read()
# Reuse build.py's page template by running its last section with this build's files.
src = open(os.path.join(here, 'build.py')).read()
template = src[src.index("dist = os.path.join(app, 'dashboard', 'dist')"):]
template = template.replace("dist = os.path.join(app, 'dashboard', 'dist')", '')
scope = {'os': os, 'json': json, 'base64': __import__('base64'), 'dist': dist, 'out': demo, 'd': {'t0': t0}, '__file__': os.path.join(here, 'build.py')}
exec(template, scope)
print('rebuilt', os.path.join(demo, 'index.html'), os.path.getsize(os.path.join(demo, 'index.html')), 'bytes (was', len(old), ')')
