# Bean Hunt — Hide. Hunt. Betray.

**Play Day 1 graybox:** https://bean-hunt.vercel.app
(WASD/arrows move, Space jump, Shift sprint, drag camera; phone: joystick + JUMP)

Online party deduction game in the making: 5 bouncy beans, 1 secret Hider
hides the Golden Bean, 4 Seekers search with warm/cold pulses — and the
Hider can Puppet Pop a Seeker into a trap. See `AGENTS.md` for the full
design, architecture rules and build order. Movement feel approved by the
owner on Day 1; multiplayer/roles/Puppet Pop are next. Free-platform
release (itch.io / CrazyGames / Poki) comes after the full game is made.

## Engine decision: Three.js + Colyseus, not Godot (for the prototype)

Why, for *this* game:
- **Playtest link is everything.** Browser = friends click a link and play.
  Godot web export is heavy, needs special hosting headers, and multiplayer
  on top of it is the hard path. Desktop Godot = install friction = fewer testers.
- **Authoritative rooms are easy** with Colyseus (Node): join codes, secret
  roles, server-decided grab/trap/rescue — exactly what Puppet Pop needs.
- **Agents write JS fast.** Movement/camera/collision here is simple
  (capsule + boxes, no ragdoll), so we don't need a full engine's physics.
- **Clips + sharing:** a link travels on Discord/TikTok; an .exe doesn't.

Switch to Godot later only if: prototype proves fun AND you want Steam/desktop
or much richer 3D physics. The game design, map layout and numbers carry over.

## Run Day 1 graybox

```bash
cd prototype
python3 -m http.server 8000
# open http://localhost:8000
```
WASD move, Space jump, drag mouse = camera, wheel = zoom.
Check: bean feel (bounce/squash), map scale (44m), 14 numbered nooks,
3 red trap spots, start gate, Golden Bean centre.

## Start sequence (Week 1)

1. **Day 1 (done):** graybox — movement, camera, map, nooks, traps. Judge feel + scale only.
2. **Day 2:** tune movement numbers (speed/jump/squash) until running around is fun alone.
   If it's not fun alone, multiplayer won't save it.
3. **Day 3:** Colyseus server skeleton — room by code, 2 browsers see each other move.
   Agree client↔server messages in writing before coding rules.
4. **Day 4–5:** player sync smoothing (interpolation), names/colours, join/leave handling.
5. **Day 6–7:** deploy server + client link, test with one friend on a real network.
   Week 1 done = two people run around the same map online.

Then Week 2 core round (roles/hide/find/timer), Week 3 Puppet Pop + vote + reveal
+ A/B playtest, Week 4 polish/clips. Full plan in the PDF.

## Multiplayer (Day 3 — built + tested locally)

Server-authoritative Colyseus rooms: create a room, share the code, up to
5 beans, names/colours, movement + jump simulated on the server, remote
beans interpolated on the client. Verified by `server/test-two-clients.js`
(create, join by code, movement sync, jump, leave — all passing).

```bash
cd server && npm install && npm start     # ws://localhost:2567
cd ..   && python3 -m http.server 8000    # client at localhost:8000
```
Open the client in two tabs/browsers: Create Room in one, Join with the
code in the other. On the public Vercel link multiplayer needs a hosted
server: deploy `server/` to a free Node host (Render/Railway/Fly), then open
the game with `?server=wss://your-server-host`. Until then the public link
runs the solo demo and says so in the menu.

## Rules while building

- Server decides everything that matters (roles, bean spot, pulses, grab,
  trap, rescue, pop, vote). Client only shows it. Never trust the client.
- `NOOKS` / `TRAPS` / `MAP` constants in `index.html` become the shared
  config both sides import — one source of truth for positions.
- One mechanic at a time. Puppet Pop is Week 3, after the core round works.
