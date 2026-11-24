# Ad test room (browser)

A small 3D room that exercises the whole pipeline with two real test ads:

* **Amryn wine bottle** on a side table: a baked-in product placement (`bs_adtest_wine_bottle_01`). Press **E** to pick it up and look at the label.
* **Lounge TV** (`bs_adtest_tv_01`): a programmatic slot that the ad server fills with the Kato.8 Studios SLICE video (`media/kato8_slice.mp4`).
  The video plays only while the TV is on (**E**). **N** skips to the next video, **[ ]** change volume.

`ingame-ads-web.js` is a port of the Unreal plugin's measurement (same events, thresholds, exposure rules and request signing),
so what you do here shows up in the dashboard exactly as it would from the game. **V** applies Blind Sight's Hunter vision
(sight radius about 3 m): ads beyond it are not counted as seen. **Esc** opens the pause menu, which stops time from counting.

Run the backend (`cd backend && npm start`), then open http://127.0.0.1:8787/demo/ and the dashboard at http://127.0.0.1:8787 with Level = Ad test room.

* `npm install` here vendors three.js into `vendor/` (already committed, so this is only needed to upgrade).
* `test/demo-test.cjs` drives the room in headless Chromium and checks what the backend recorded. It replaces YouTube with a stub player, because the test machine cannot reach YouTube.
* `tv-player.html` is the YouTube page the Unreal TV loads in its web browser widget.
* `tools/export-bottle.html` writes the bottle as glTF (`assets/amryn/Amryn_WineBottle.glb`) for Unreal.

The page holds the staging test build's signing secret. That is fine for a local test build; a shipped web game must sign on its own server.

## Preview mode (no backend)

Open `index.html?preview` from any static server, or set `window.ADS_PREVIEW = true`, and `preview-server.js` answers the game API
inside the page (same ads as the seed, events kept in memory). Hosts that block YouTube embeds can also set `window.ADS_TV_STANDIN = true`
to draw a Kato.8 Studios stand-in on the TV instead of the real player; the published HTML preview uses both.
Test a static copy with `ADS_DEMO_URL="http://127.0.0.1:8790/index.html?preview" node test/demo-test.cjs out`.

## Blind Sight web slice (`game.html`)

A playable Blackout round in an apartment, built from the rules in the Blind Sight Unreal project (sound radii and intensities,
falloff and occlusion, stride lengths, move speeds, the Hunter's 250 cm sight radius, Pulse, ammo and pot scoring). Play as a Hider
against a bot Hunter, or as the Hunter against bot Hiders. The Amryn bottle (kitchen island) and the Kato.8 TV (lounge) are the same
measured placements as the test room; the TV is also a gameplay tool, because the bot Hunter hears it and goes to switch it off.
Open http://127.0.0.1:8787/demo/game.html, or `game.html?preview` from a static server. Playtest: `node test/game-test.cjs out`.
Web-slice changes from the game: a 3:00 round clock (the game uses 4:30) and a Hunter with no ammo ends the round early.

## Media

`media/kato8_slice.mp4` is Terry's "8.13.26 SLICE" clip (portrait 1080x1920 HEVC, 5:20) re-encoded to 360x640 H.264 + AAC at about
355 kbit/s (14.6 MB) so it fits the HTML preview's 15 MB file limit:
`ffmpeg -i 8.13.26_SLICE.mov -map 0:v:0 -map 0:a:0 -vf "scale=360:640,fps=30,format=yuv420p" -c:v libx264 -preset slow -b:v 290k -pass 1|2 -c:a aac -b:a 64k -movflags +faststart`.
For a real campaign, encode a higher-quality rendition and serve it from a CDN.
