// Bean Hunt — multiplayer room server (Colyseus, authoritative)
// Hide. Hunt. Betray.
//
// Day 3 scope: rooms by code, up to 5 beans, server-simulated movement.
// Roles / lights-out / Puppet Pop come next, on top of this.
//
// Run:  npm install && npm start        (ws://localhost:2567)
// Host: any Node host with websockets (Render/Railway/Fly free tiers).
//       Client picks the server via ?server=wss://your-host

import { Server, Room } from "colyseus";
import { Schema, MapSchema, defineTypes } from "@colyseus/schema";

// ---- shared config: keep in sync with index.html ----
const MAP_SIZE = 44;
const NOOKS = [
  [-16,-16],[-8,-17],[2,-16],[11,-17],[17,-11],[16,-2],[17,8],
  [11,16],[2,17],[-8,16],[-16,11],[-17,1],[-11,-8],[9,6],
].map(([x,z]) => ({ x, z, w:2.6, d:2.6, h:2.2 }));
const SPAWNS = [-4.8,-2.4,0,2.4,4.8].map(x => ({ x, z:19 }));
const COLORS = [0x2fd4c4, 0xff8fb3, 0xffb35c, 0x8f7bff, 0x7ee08a];
const SPEED = 7.2, GRAV = -24, JUMP = 9.2, R = .48;

class Player extends Schema {
  constructor() {
    super();
    this.x = 0; this.y = 0; this.z = 19; this.rot = Math.PI;
    this.color = COLORS[0]; this.name = "Bean"; this.score = 0;
    // server-only simulation state (not synced)
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.input = { x:0, z:0, jump:false, sprint:false };
  }
}
defineTypes(Player, {
  x:"number", y:"number", z:"number", rot:"number",
  color:"number", name:"string", score:"number",
});

class BeanState extends Schema {
  constructor() {
    super();
    this.players = new MapSchema();
    // Golden Bean spot (server-decided; Week 2 the Hider will choose it)
    this.goldenX = 0; this.goldenY = 1.15; this.goldenZ = 0;
  }
}
defineTypes(BeanState, {
  players: { map: Player },
  goldenX:"number", goldenY:"number", goldenZ:"number",
});

function collide(p) {
  const H = MAP_SIZE/2 - .9;
  p.x = Math.max(-H, Math.min(H, p.x));
  p.z = Math.max(-H, Math.min(H, p.z));
  for (const n of NOOKS) {
    if (p.y > n.h) continue;
    const cx = Math.max(n.x-n.w/2, Math.min(n.x+n.w/2, p.x));
    const cz = Math.max(n.z-n.d/2, Math.min(n.z+n.d/2, p.z));
    const dx = p.x-cx, dz = p.z-cz, d2 = dx*dx + dz*dz;
    if (d2 < R*R && d2 > 1e-6) {
      const d = Math.sqrt(d2);
      p.x += dx/d*(R-d); p.z += dz/d*(R-d);
    } else if (d2 <= 1e-6) {
      p.z = n.z + n.d/2 + R;
    }
  }
}

class BeanRoom extends Room {
  onCreate() {
    this.maxClients = 5;
    this.setState(new BeanState());
    this.onMessage("input", (client, msg) => {
      const p = this.state.players.get(client.sessionId);
      if (!p || !msg) return;
      // clamp input: clients send a wish direction, server decides movement
      const len = Math.hypot(msg.x||0, msg.z||0);
      const s = len > 1 ? 1/len : 1;
      p.input = {
        x: (msg.x||0)*s, z: (msg.z||0)*s,
        jump: !!msg.jump, sprint: !!msg.sprint,
      };
    });
    this.collectCooldown = 0;
    // Client asks to collect when ITS bean touches the Golden Bean;
    // server validates with lag tolerance (server pos trails prediction).
    this.onMessage("collect", (client) => {
      const p = this.state.players.get(client.sessionId);
      if (!p || this.collectCooldown > 0) return;
      const d = Math.hypot(p.x-this.state.goldenX, p.z-this.state.goldenZ);
      if (d < 4.5) this.collectGolden(p);
    });
    this.setSimulationInterval(dtMs => this.update(dtMs/1000), 1000/30);
    console.log(`[room ${this.roomId}] created`);
  }

  onJoin(client, options = {}) {
    const slot = this.state.players.size;
    const p = new Player();
    p.x = SPAWNS[slot % SPAWNS.length].x;
    p.z = SPAWNS[slot % SPAWNS.length].z;
    p.color = COLORS[slot % COLORS.length];
    p.name = String(options.name || `Bean ${slot+1}`).slice(0, 16);
    this.state.players.set(client.sessionId, p);
    console.log(`[room ${this.roomId}] ${p.name} joined (${this.state.players.size}/5)`);
  }

  onLeave(client) {
    const p = this.state.players.get(client.sessionId);
    console.log(`[room ${this.roomId}] ${p?.name ?? client.sessionId} left`);
    this.state.players.delete(client.sessionId);
  }

  collectGolden(p) {
    p.score++;
    this.collectCooldown = 1;
    console.log(`[room ${this.roomId}] ${p.name} found the Golden Bean (score ${p.score})`);
    this.broadcast("found", { name: p.name, score: p.score });
    this.hideGolden();
  }

  hideGolden() {
    const n = NOOKS[Math.floor(Math.random() * NOOKS.length)];
    this.state.goldenX = n.x;
    this.state.goldenY = .55;
    this.state.goldenZ = n.z + n.d/2 + 1.1;   // tucked in front of a nook
  }

  update(dt) {
    this.collectCooldown = Math.max(0, this.collectCooldown - dt);
    for (const p of this.state.players.values()) {
      const speed = SPEED * (p.input.sprint ? 1.45 : 1);
      const damp = 1 - Math.exp(-12*dt);
      p.vx += (p.input.x*speed - p.vx) * damp;
      p.vz += (p.input.z*speed - p.vz) * damp;
      if (p.input.jump && p.y <= 0) p.vy = JUMP;
      p.vy += GRAV*dt;
      p.x += p.vx*dt; p.z += p.vz*dt; p.y += p.vy*dt;
      if (p.y <= 0) { p.y = 0; p.vy = 0; }
      collide(p);
      if (Math.hypot(p.vx,p.vz) > .4) p.rot = Math.atan2(p.vx,p.vz);
      // Golden Bean collect (server decides, everyone sees the same bean)
      if (this.collectCooldown <= 0 &&
          Math.hypot(p.x-this.state.goldenX, p.z-this.state.goldenZ) < 1.6) {
        this.collectGolden(p);
      }
    }
  }
}

const port = Number(process.env.PORT || 2567);
const gameServer = new Server();
gameServer.define("bean_hunt", BeanRoom);
gameServer.listen(port).then(() => {
  console.log(`Bean Hunt server listening on ws://localhost:${port}`);
});
