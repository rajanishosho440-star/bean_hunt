# Bean Hunt — instructions for coding agents (OpenCode etc.)

## What this is
Online party deduction game. 5 bouncy beans in a carnival; 1 secret Hider
hides the Golden Bean in 1 of ~14 nooks during 25s lights-out; 4 Seekers
search 2 min with warm/cold pulses and accuse the Hider. Signature mechanic
**Puppet Pop**: once per round the Hider can grab a Seeker (3s channel behind
them), control their bean 4–5s while their screen is dizzy/dark, drag them
to 1 of 3 trap spots; touch from another Seeker breaks the grab; victim is
trapped 15s, rescuable, then popped but still votes as a ghost. Plus once
per round a Fake Gold lure (fake warm pulse to one Seeker).
Full 1-page plan: `bean-hunt-revised-1-page-plan.pdf` (ask the owner).

## Stack decision (do not relitigate without owner approval)
Three.js client + Colyseus (Node) authoritative server. NOT Godot for the
prototype: browser playtest link beats install friction; Godot only later
for Steam/desktop if the prototype proves fun.

## Current state — Day 1 graybox + Day 3 multiplayer rooms (local-tested)
- `index.html` — whole client: movement (WASD/arrows, Space jump with coyote
  time + buffer, Shift sprint), drag camera, touch joystick + JUMP button,
  44m carnival, 14 numbered nooks, 3 trap spots, start gate, wandering dummy
  beans, Golden Bean find/re-hide loop, warm/cold pulse meter + ring, score/timer.
- `vendor/three.module.min.js` — Three.js 0.160 bundled locally; index.html
  tries it first, then CDN fallbacks (deployed single-file build uses CDN).
- `server/index.js` — Colyseus authoritative room server (5 max, room codes,
  server-simulated movement/jump/collision). `server/test-two-clients.js`
  passes: create, join by code, sync, jump, leave. Client menu has
  Create Room / Join by code / Play Solo; remote beans interpolated with
  name tags. Server LIVE on Render free tier: https://bean-hunt-server.onrender.com
  (Singapore, sleeps ~15 min idle, ~1 min wake), set as client default;
  browser-verified room create + movement Dec 30. Repo:
  https://github.com/rajanishosho440-star/bean_hunt (push updates there;
  Render auto-deploys server changes, client redeploys to Vercel).
- Live: https://bean-hunt.vercel.app (Vercel project `bean-hunt`, public).
- Run local: `python3 -m http.server 8000` in this folder → localhost:8000.
  Opening index.html as a file:// can block ES modules — always serve http.

## Architecture rules
1. **Server decides everything that matters**: roles, bean nook, pulses,
   grab/trap/rescue/pop, vote, win/lose. Client only renders + sends input.
   Never trust the client; never send the Hider's identity or bean spot to
   Seeker clients.
2. `MAP` / `NOOKS` / `TRAPS` constants in index.html become shared config
   imported by both client and server — one source of truth.
3. One mechanic at a time. Core round (Week 2) before Puppet Pop (Week 3).
   No cosmetics/shop/matchmaking/bots/decoys until playtest verdict.
4. Keep rounds 2 min, rooms 3–5 players by join code, no accounts.
5. Verify in a real browser before claiming done: page loads public, PLAY
   starts, bean moves/jumps, pulse changes. "Syntax OK" is not done.

## 1-week sprint (owner Dec 31: complete within a week)
- Day 1 (Dec 31): CORE ROUND built+sim-tested (server/test-round.cjs PASS):
  lobby warmup collect, host START (2-5 players), secret Hider (private role
  msg), 25s lights-out (seekers dark+frozen, hider carries bean, HIDE IT
  HERE near nook or auto nearest), 120s search (golden secret in state=999,
  private pulse distance 2/s, seeker collect = seekers win), accuse buttons
  (majority of seekers; wrong majority = hider wins), timer = hider wins,
  8s reveal (hider name + spot) -> lobby. Client phase HUD/dark overlay/
  accuse UI. Live verify pending Render deploy of latest commit.
- Day 2 (Dec 31): PUPPET POP built+sim-tested (server/test-puppet.cjs PASS):
  hider once/round GRAB near seeker (<2.4m), 3s channel (escape >3.2m =
  fail not consumed, touch by other seeker breaks+consumes), 4.5s control
  (victim dizzy overlay, hider input drives victim), trap spots <1.9m ->
  trapped 15s, touch rescue, else POPPED ghost (transparent, still votes,
  cannot collect). FAKE GOLD once: nearest seeker's pulse lures to nearest
  trap 10s. Client hider buttons + dizzy overlay + trapped shake/ghost fade.
- Bots (Dec 31): rooms auto-fill to 4 beans with server bots (lobby hunt,
  bot hider hides/grabs/fake-gold, bot seekers pulse-hunt + rescue), so
  owner can test full rounds solo. Sim test PASS (bot hider hid, bot seeker
  found, reveal). Live browser Dec 31: LOBBY phase line visible = Render
  auto-deploy works; START hidden at 1 player pre-bots (expected).
- Then: polish/sound/reveal, evidence crumbs/squeak,
  polish/sound, playtest with friend, balance numbers. Mobile phone verdict
  + MP collect live verdict still pending owner.

## Next tasks in order
- Day 2: tune movement feel from owner playtest (speed/jump/squash/camera).
- Day 3: Colyseus server skeleton — room by code; write client↔server
  message list in README first; 2 browsers see each other move.
- Day 4–5: interpolation smoothing, names/colours, join/leave/disconnect.
- Day 6–7: deploy server, test with a friend on a real network.
- Week 2: roles, lights-out hide, find, timer, win/lose, accusation vote.
- Week 3: Puppet Pop + Fake Gold + rescue + reveal replay; A/B playtest.
- Week 4: sound, clip polish, public link, post clips.

## Known issues / later-version fixes
- **Mobile lag** (owner playtest Dec 30: lagged on his phone; deadshot.io
  runs smooth on same phone, so fixable). Likely causes in index.html:
  pixelRatio capped at 2 (phones DPR 3 -> rendering 4x pixels), shadowMap
  on, antialias on, no quality scaling. Fix plan: mobile detect -> DPR cap
  1.25-1.5, shadows off or 512px, antialias off on low-end, dynamic
  resolution (drop DPR if fps < 30), reuse geometries/materials, cap
  remote-bean update rate. Fix applied Dec 30 evening: mobile detect, DPR cap 1.5, antialias off on
  mobile, 1024 shadows, Lambert materials, dynamic resolution (fps-based
  DPR 1.0-1.5). Awaiting owner's phone verdict before claiming fixed.

## Balance targets
Hider win rate 40–60% in playtests. Puppet Pop once/round, grab channel 3s,
control 4–5s, trap rescue window 15s. Tune numbers, don't add features,
when balance is off.
