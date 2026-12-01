# Blind Sight browser playtest

A Blackout round of Blind Sight in the browser, played as Hider or Hunter against bots, with the two ads from the
Unreal ads branch: the Amryn wine bottle and the Kato.8 Studios TV. Rules and numbers come from the Unreal project
(sound radii, falloff and occlusion, speeds and strides, Hunter sight radius, Pulse, head start, ammo, pot); the
apartment is a stand-in, because the real maps are Unreal levels.

* With the backend: `cd backend && npm run seed && npm start`, then open http://127.0.0.1:8787/playtest/.
  The TV asks the ad server for ads, so it follows the run schedules on the dashboard's Schedule page: each time
  the TV is switched on it plays the next served ad (SLICE video or the Kato.8 YouTube channel). Events show up in
  the dashboard under the build `bs-playtest-web-staging-1`.
* Without a backend: open `index.html?preview` from any static server. An in-page stand-in serves the same two ads.
  Set `window.ADS_TV_STANDIN = true` where YouTube can't be embedded; the TV then draws a Kato.8 card instead.
* Headless playtest: `node playtest/test/game-test.cjs out-dir` (backend running, or `ADS_GAME_URL` for a static copy).
