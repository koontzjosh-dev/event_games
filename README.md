# Event Games

Live at https://koontzjosh-dev.github.io/event_games/

- `pisgah-vs-tuscola/` — slingshot game (single-file build from the Slingshot engine)
- `pastors-vs-vices/` — Pastor Appreciation Sunday slingshot game
- `knight-tournament/` — Pisgah Band at the 17th Knight Tournament (10.24.26) slingshot game (6 levels)
- `great-fork-heist/` — The Great Fork Heist, a private-event slingshot game for the Shaver family (not linked from the home page; share the direct link). Built from `variants/shaver-family` (`shaver-family.html` is copied here as `index.html`); leaderboard game id `shaver-fork-heist`
- `stickfight/` — StickFight stick-figure fighting template (work in progress, not linked from the home page; source in `Event Games/StickFight` on the Mac)
- `critter-kart/` — Critter Kart voxel kart racer, four tracks (Blocky Ridge, Canyon Crossover, Firefly Hollow, Frosty Peaks) (work in progress, not linked from the home page; source in `Event Games/Critter-Kart` on the Mac, `npm run build` makes `game.js`). Racer names and race times go to the same Google Sheet as the slingshot games (game id `critter-kart`); `critter-kart/leaderboard.html` is its big-screen board (top 5 times per track and speed).
- `sandline/` — Sandline, a one-button sandboarding runner: Endless plus three time trials (Golden Dunes 90 s, Ember Ridge 120 s, Moonlit Drift 90 s) with ghost racing, ElevenLabs music/SFX, landscape on phones (work in progress, not linked from the home page; source in `~/dev/runner/sandline` on the Mac, plain ES modules, no build: copy `index.html`, `leaderboard.html`, `manifest.webmanifest`, `css/`, `src/`, `assets/`). Rider names and run scores go to the same Google Sheet as the slingshot games (game id `sandline`; level 1 = Endless, 2–4 = the trials); `sandline/leaderboard.html` is its big-screen board (top 10 per course).
- `wedding-grand-prix/` — Sarah & Alex's Wedding Grand Prix kart racer, one self-contained `index.html` copied from `Event Games/Karting/index.html` on the Mac (not linked from the home page; share the direct link)
- `little-family-grand-prix/` — Little Family Grand Prix, a private-event variant of Critter Kart, one self-contained `index.html` copied from `Event Games/Little-Family-Kart/little-family-grand-prix.html` (not linked from the home page; share the direct link). Racer names and race times go to the same Google Sheet as the other games (game id `little-family-kart`); `little-family-grand-prix/leaderboard.html` is its big-screen board (top 5 times per map and speed).
- `all-games/` — every published game with its Play and Leaderboard links, including the unlisted ones (not linked from the home page; add new games here when they are published)
- `leaderboard/` — big-screen play counts and top scores (`?game=pastors-vs-vices&title=Pastors%20vs%20Vices` for the Pastors board)

Each slingshot game folder holds one self-contained `index.html` built from the Slingshot project on the Mac (`Event Games/Slingshot`): `python3 base/build.py variants/<game>` makes `variants/<game>/<game>.html`, which is copied here as `<game>/index.html`. Source lives there, not here. `leaderboard/index.html` is that project's `base/leaderboard.html`. Each game's level picker links to its leaderboard (`leaderboard: true` in the theme).
