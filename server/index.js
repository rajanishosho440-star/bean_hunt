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
const TRAPS = [
  { id:'canning', x:-14, z: 14 },
  { id:'crusher', x: 14, z:-14 },
  { id:'popcorn', x: 14, z: 14 },
];

class Player extends Schema {
  constructor() {
    super();
    this.x = 0; this.y = 0; this.z = 19; this.rot = Math.PI;
    this.color = COLORS[0]; this.name = "Bean"; this.score = 0;
    this.trapped = false; this.ghost = false;
    // server-only simulation state (not synced)
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.input = { x:0, z:0, jump:false, sprint:false };
  }
}
defineTypes(Player, {
  x:"number", y:"number", z:"number", rot:"number",
  color:"number", name:"string", score:"number",
  trapped:"boolean", ghost:"boolean",
});

class BeanState extends Schema {
  constructor() {
    super();
    this.players = new MapSchema();
    // Golden Bean spot: synced only in lobby/reveal. During hide/search it
    // is 999 (secret) — pulse distance is sent privately per player.
    this.goldenX = 0; this.goldenY = 1.15; this.goldenZ = 0;
    this.phase = "lobby";        // lobby | hide | search | reveal
    this.phaseTime = 0;          // seconds left in phase
    this.hostId = "";
    this.winner = "";            // seekers | hider | 
  }
}
defineTypes(BeanState, {
  players: { map: Player },
  goldenX:"number", goldenY:"number", goldenZ:"number",
  phase:"string", phaseTime:"number", hostId:"string", winner:"string",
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

const BOT_NAMES = ["Bot Beanie", "Bot Sprout", "Bot Mochi", "Bot Pinto"];

class BeanRoom extends Room {
  onCreate(options = {}) {
    this.wantBots = options.bots !== false;   // fill room with bots by default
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
    this.hiderId = null;
    this.golden = { x:0, y:1.15, z:0 };   // true spot, server-only in round
    this.votes = new Map();
    this.pulseTimer = 0;
    // Puppet Pop (once per round)
    this.grab = null;        // { victimId, stage:'channel'|'control', t }
    this.grabUsed = false;
    this.fakeUsed = false;
    this.fake = null;        // { targetId, trap, t }
    this.trapTimer = 0; this.trappedId = null;
    // Client asks to collect when ITS bean touches the Golden Bean;
    // server validates with lag tolerance (server pos trails prediction).
    this.onMessage("collect", (client) => {
      const p = this.state.players.get(client.sessionId);
      if (!p || this.collectCooldown > 0) return;
      if (this.state.phase === "search" && client.sessionId === this.hiderId) return;
      if (p.trapped || p.ghost) return;
      if (this.state.phase !== "lobby" && this.state.phase !== "search") return;
      const d = Math.hypot(p.x-this.golden.x, p.z-this.golden.z);
      if (d < 4.5) this.collectGolden(p, client.sessionId);
    });
    this.onMessage("start", (client) => {
      if (client.sessionId !== this.state.hostId) return;
      if (this.state.phase !== "lobby" || this.state.players.size < 2) return;
      this.startRound();
    });
    this.onMessage("hide", (client) => {
      if (this.state.phase !== "hide" || client.sessionId !== this.hiderId) return;
      const p = this.state.players.get(client.sessionId);
      const n = this.nearestNook(p);
      if (Math.hypot(p.x-n.x, p.z-n.z) < 4) this.finishHide(n);
    });
    this.onMessage("accuse", (client, msg) => {
      if (this.state.phase !== "search" || client.sessionId === this.hiderId) return;
      if (this.state.players.get(client.sessionId)?.trapped) return;
      if (!msg || !this.state.players.has(msg.targetId)) return;
      if (msg.targetId === client.sessionId) return;
      this.votes.set(client.sessionId, msg.targetId);
      const seekers = [...this.state.players.keys()]
        .filter(id => id !== this.hiderId && !id.startsWith("bot"));
      const tally = {};
      for (const t of this.votes.values()) tally[t] = (tally[t] || 0) + 1;
      const need = Math.floor(seekers.length / 2) + 1;
      for (const [target, count] of Object.entries(tally)) {
        if (count >= need) {
          return this.endRound(target === this.hiderId ? "seekers" : "hider",
            target === this.hiderId ? "accused" : "wrong-accuse");
        }
      }
      this.broadcast("votes", { cast: this.votes.size, need });
    });
    this.onMessage("grab", (client) => {
      if (this.state.phase !== "search" || client.sessionId !== this.hiderId) return;
      if (this.grabUsed || this.grab) return;
      const h = this.state.players.get(client.sessionId);
      let best = null, bd = 2.4;
      for (const [id, p] of this.state.players) {
        if (id === this.hiderId || p.trapped || p.ghost) continue;
        const d = Math.hypot(p.x-h.x, p.z-h.z);
        if (d < bd) { bd = d; best = id; }
      }
      if (!best) return;
      this.grab = { victimId: best, stage: "channel", t: 3 };
      console.log(`[room ${this.roomId}] grab channel on ${this.state.players.get(best).name}`);
    });
    this.onMessage("fakegold", (client) => {
      if (this.state.phase !== "search" || client.sessionId !== this.hiderId) return;
      if (this.fakeUsed) return;
      const h = this.state.players.get(client.sessionId);
      let best = null, bd = 1e9;
      for (const [id, p] of this.state.players) {
        if (id === this.hiderId || p.ghost) continue;
        const d = Math.hypot(p.x-h.x, p.z-h.z);
        if (d < bd) { bd = d; best = id; }
      }
      if (!best) return;
      const v = this.state.players.get(best);
      let trap = TRAPS[0], td = 1e9;
      for (const t of TRAPS) {
        const d = Math.hypot(v.x-t.x, v.z-t.z);
        if (d < td) { td = d; trap = t; }
      }
      this.fakeUsed = true;
      this.fake = { targetId: best, trap, t: 10 };
      console.log(`[room ${this.roomId}] fake gold lure on ${v.name} -> ${trap.id}`);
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
    if (!this.state.hostId) this.state.hostId = client.sessionId;
    this.syncBots();
    console.log(`[room ${this.roomId}] ${p.name} joined (${this.state.players.size}/5)`);
  }

  onLeave(client) {
    const p = this.state.players.get(client.sessionId);
    console.log(`[room ${this.roomId}] ${p?.name ?? client.sessionId} left`);
    this.state.players.delete(client.sessionId);
    if (this.state.hostId === client.sessionId)
      this.state.hostId = [...this.state.players.keys()][0] || "";
    if ((this.state.phase === "hide" || this.state.phase === "search") &&
        (client.sessionId === this.hiderId || this.clients.length < 1))
      this.endRound("seekers", "hider-left");
    this.syncBots();
  }

  collectGolden(p, sessionId) {
    p.score++;
    this.collectCooldown = 1;
    console.log(`[room ${this.roomId}] ${p.name} found the Golden Bean (score ${p.score})`);
    this.broadcast("found", { name: p.name, score: p.score });
    if (this.state.phase === "search") return this.endRound("seekers", "found");
    this.hideGolden();
  }

  nearestNook(p) {
    let best = NOOKS[0], bd = 1e9;
    for (const n of NOOKS) {
      const d = Math.hypot(p.x-n.x, p.z-n.z);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  startRound() {
    const ids = [...this.state.players.keys()];
    this.hiderId = ids[Math.floor(Math.random() * ids.length)];
    this.votes.clear();
    this.grab = null; this.grabUsed = false;
    this.fakeUsed = false; this.fake = null;
    this.trappedId = null; this.trapTimer = 0;
    for (const p of this.state.players.values()) { p.trapped = false; p.ghost = false; }
    this.state.winner = "";
    this.state.phase = "hide";
    this.state.phaseTime = 25;
    this.state.goldenX = this.state.goldenZ = 999;   // secret now
    let slot = 0;
    for (const [id, p] of this.state.players) {
      p.x = SPAWNS[slot % SPAWNS.length].x; p.z = SPAWNS[slot % SPAWNS.length].z;
      p.y = 0; p.vx = p.vz = p.vy = 0; slot++;
      const c = this.clients.find(c => c.sessionId === id);
      if (c) c.send("role", { role: id === this.hiderId ? "hider" : "seeker" });
    }
    console.log(`[room ${this.roomId}] round start, hider=${this.state.players.get(this.hiderId).name}`);
    this.broadcast("phase", { phase:"hide" });
  }

  finishHide(n) {
    this.golden = { x:n.x, y:.55, z:n.z + n.d/2 + 1.1 };
    this.state.phase = "search";
    this.state.phaseTime = 120;
    let slot = 0;
    for (const p of this.state.players.values()) {
      p.x = SPAWNS[slot % SPAWNS.length].x; p.z = SPAWNS[slot % SPAWNS.length].z;
      p.y = 0; p.vx = p.vz = p.vy = 0; slot++;
    }
    console.log(`[room ${this.roomId}] hidden at nook (${n.x},${n.z}), search starts`);
    this.broadcast("phase", { phase:"search" });
  }

  endRound(winner, reason) {
    this.state.phase = "reveal";
    this.state.phaseTime = 8;
    this.state.winner = winner;
    this.state.goldenX = this.golden.x;
    this.state.goldenY = this.golden.y;
    this.state.goldenZ = this.golden.z;
    const hider = this.state.players.get(this.hiderId);
    console.log(`[room ${this.roomId}] round over: ${winner} (${reason})`);
    this.broadcast("reveal", { winner, reason, hiderName: hider ? hider.name : "?" });
  }

  backToLobby() {
    this.state.phase = "lobby";
    this.state.phaseTime = 0;
    this.state.winner = "";
    this.hiderId = null;
    this.golden = { x:0, y:1.15, z:0 };
    this.state.goldenX = 0; this.state.goldenY = 1.15; this.state.goldenZ = 0;
    this.broadcast("phase", { phase:"lobby" });
    this.syncBots();
  }

  hideGolden() {   // lobby warmup re-hide
    const n = NOOKS[Math.floor(Math.random() * NOOKS.length)];
    this.golden = { x:n.x, y:.55, z:n.z + n.d/2 + 1.1 };
    this.state.goldenX = this.golden.x;
    this.state.goldenY = this.golden.y;
    this.state.goldenZ = this.golden.z;
  }

  syncBots() {
    if (!this.wantBots || this.state.phase !== "lobby") return;
    const humans = this.clients.length;
    const want = Math.max(0, 4 - humans);          // fill to 4 beans total
    const bots = [...this.state.players.keys()].filter(id => id.startsWith("bot"));
    for (const id of bots.slice(want)) this.state.players.delete(id);
    for (let i = bots.length; i < want; i++) {
      const id = "bot" + (i + 1) + "-" + Math.random().toString(36).slice(2, 6);
      const p = new Player();
      const slot = this.state.players.size;
      p.x = SPAWNS[slot % SPAWNS.length].x; p.z = SPAWNS[slot % SPAWNS.length].z;
      p.color = COLORS[slot % COLORS.length];
      p.name = BOT_NAMES[i % BOT_NAMES.length];
      p.botTarget = null; p.botTimer = 0;
      this.state.players.set(id, p);
    }
  }

  botInput(id, p, dt) {
    const phase = this.state.phase;
    p.botTimer -= dt;
    const steer = (tx, tz, sprint = true) => {
      const dx = tx - p.x, dz = tz - p.z, l = Math.hypot(dx, dz) || 1;
      p.input = { x: dx / l, z: dz / l, jump: false, sprint };
      return l;
    };
    if (p.trapped || p.ghost) { p.input = { x:0, z:0, jump:false, sprint:false }; return; }
    if (phase === "lobby") { steer(this.golden.x, this.golden.z, false); return; }
    if (phase === "hide") {
      if (id !== this.hiderId) { p.input = { x:0, z:0, jump:false, sprint:false }; return; }
      if (!p.botTarget) {
        const n = NOOKS[Math.floor(Math.random() * NOOKS.length)];
        p.botTarget = { x: n.x, z: n.z + n.d/2 + 1.1, nook: n };
      }
      if (steer(p.botTarget.x, p.botTarget.z) < 1.2) this.finishHide(p.botTarget.nook);
      return;
    }
    if (phase === "search") {
      if (id === this.hiderId) {
        // bot hider: wander, grab a nearby seeker once, fake gold once
        if (!this.fakeUsed && Math.random() < dt * .05) {
          this.fakeUsed = true;
          const seekers = [...this.state.players.keys()].filter(x => x !== id);
          const targetId = seekers[Math.floor(Math.random() * seekers.length)];
          this.fake = { targetId, trap: TRAPS[Math.floor(Math.random() * TRAPS.length)], t: 10 };
        }
        let near = null, nd = 2.2;
        for (const [oid, op] of this.state.players) {
          if (oid === id || op.trapped || op.ghost) continue;
          const d = Math.hypot(op.x-p.x, op.z-p.z);
          if (d < nd) { nd = d; near = oid; }
        }
        if (near && !this.grabUsed && !this.grab) {
          this.grab = { victimId: near, stage: "channel", t: 3 };
        }
        if (this.grab && this.grab.stage === "control") {
          const v = this.state.players.get(this.grab.victimId);
          let trap = TRAPS[0], td = 1e9;
          for (const t of TRAPS) { const d = Math.hypot(v.x-t.x, v.z-t.z); if (d < td) { td = d; trap = t; } }
          steer(trap.x, trap.z);
          return;
        }
      } else {
        // bot seeker: rescue trapped teammate first
        if (this.trappedId && this.trappedId !== id) {
          const v = this.state.players.get(this.trappedId);
          if (v) { steer(v.x, v.z); return; }
        }
        // hunt: pulse-guided — head to nooks, closer pulse = slower, thorough
        const d = Math.hypot(p.x-this.golden.x, p.z-this.golden.z);
        if (d < 6) { steer(this.golden.x, this.golden.z, false); return; }
      }
      if (!p.botTarget || p.botTimer <= 0) {
        const n = NOOKS[Math.floor(Math.random() * NOOKS.length)];
        p.botTarget = { x: n.x + (Math.random()*4-2), z: n.z + n.d/2 + 1.6 };
        p.botTimer = 6;
      }
      if (steer(p.botTarget.x, p.botTarget.z) < 1) p.botTimer = 0;
      return;
    }
    p.input = { x:0, z:0, jump:false, sprint:false };
  }

  sendTo(sessionId, type, msg) {
    const c = this.clients.find(c => c.sessionId === sessionId);
    if (c) c.send(type, msg);
  }

  updatePuppet(dt) {
    if (this.fake) { this.fake.t -= dt; if (this.fake.t <= 0) this.fake = null; }
    // trapped rescue / pop
    if (this.trappedId) {
      const v = this.state.players.get(this.trappedId);
      this.trapTimer -= dt;
      let rescued = false;
      if (v) for (const [id, p] of this.state.players) {
        if (id === this.trappedId || id === this.hiderId || p.ghost) continue;
        if (Math.hypot(p.x-v.x, p.z-v.z) < 1.7) { rescued = true; break; }
      }
      if (rescued && v) {
        v.trapped = false;
        this.broadcast("rescued", { name: v.name });
        console.log(`[room ${this.roomId}] ${v.name} rescued`);
        this.trappedId = null;
      } else if (this.trapTimer <= 0 && v) {
        v.trapped = false; v.ghost = true;
        this.broadcast("popped", { name: v.name });
        console.log(`[room ${this.roomId}] ${v.name} POPPED (ghost)`);
        this.trappedId = null;
      }
    }
    if (!this.grab) return;
    const h = this.state.players.get(this.hiderId);
    const v = this.state.players.get(this.grab.victimId);
    if (!h || !v) { this.grab = null; return; }
    const dHV = Math.hypot(h.x-v.x, h.z-v.z);
    // counterplay: another seeker touches victim -> grab breaks
    for (const [id, p] of this.state.players) {
      if (id === this.hiderId || id === this.grab.victimId || p.ghost) continue;
      if (Math.hypot(p.x-v.x, p.z-v.z) < 1.5) {
        this.grabUsed = true;
        this.broadcast("grabBroken", { name: v.name });
        console.log(`[room ${this.roomId}] grab broken by touch`);
        this.grab = null;
        return;
      }
    }
    this.grab.t -= dt;
    if (this.grab.stage === "channel") {
      if (dHV > 3.2) {   // victim escaped the channel, grab NOT consumed
        this.sendTo(this.hiderId, "grabFailed", {});
        this.grab = null;
        return;
      }
      if (this.grab.t <= 0) {
        this.grab.stage = "control"; this.grab.t = 4.5; this.grabUsed = true;
        this.sendTo(this.grab.victimId, "grabbed", {});
        this.sendTo(this.hiderId, "controlling", { name: v.name });
        console.log(`[room ${this.roomId}] puppet control: ${v.name}`);
      }
    } else {  // control
      for (const trap of TRAPS) {
        if (Math.hypot(v.x-trap.x, v.z-trap.z) < 1.9) {
          v.trapped = true; v.x = trap.x; v.z = trap.z;
          this.trappedId = this.grab.victimId; this.trapTimer = 15;
          this.broadcast("trapped", { name: v.name, trap: trap.id });
          console.log(`[room ${this.roomId}] ${v.name} trapped in ${trap.id}`);
          this.grab = null;
          return;
        }
      }
      if (this.grab.t <= 0) {
        this.sendTo(this.grab.victimId, "released", {});
        this.grab = null;
      }
    }
  }

  update(dt) {
    this.collectCooldown = Math.max(0, this.collectCooldown - dt);
    const phase = this.state.phase;
    if (phase !== "lobby") {
      this.state.phaseTime = Math.max(0, this.state.phaseTime - dt);
      if (this.state.phaseTime <= 0) {
        if (phase === "hide") {
          const h = this.state.players.get(this.hiderId);
          this.finishHide(h ? this.nearestNook(h) : NOOKS[0]);
        } else if (phase === "search") this.endRound("hider", "time");
        else if (phase === "reveal") this.backToLobby();
      }
    }
    // private pulse during search: distance level only, never the spot
    if (phase === "search") {
      this.pulseTimer -= dt;
      if (this.pulseTimer <= 0) {
        this.pulseTimer = .5;
        for (const c of this.clients) {
          const p = this.state.players.get(c.sessionId);
          if (!p) continue;
          let d = Math.hypot(p.x-this.golden.x, p.z-this.golden.z);
          if (this.fake && this.fake.targetId === c.sessionId)
            d = Math.hypot(p.x-this.fake.trap.x, p.z-this.fake.trap.z);
          c.send("pulse", { d: Math.round(d * 2) / 2 });
          // evidence: squeak when a seeker is near the hider
          if (c.sessionId !== this.hiderId) {
            const h = this.state.players.get(this.hiderId);
            if (h && Math.hypot(p.x-h.x, p.z-h.z) < 6 && Math.random() < .5)
              c.send("squeak", {});
          }
        }
      }
    }
    if (phase === "search") this.updatePuppet(dt);
    for (const [id, p] of this.state.players) {
      if (id.startsWith("bot")) this.botInput(id, p, dt);
      const frozen = (phase === "hide" && id !== this.hiderId) || p.trapped ||
        (this.grab && this.grab.stage === "channel" && id === this.grab.victimId);
      let input = frozen ? { x:0, z:0, jump:false, sprint:false } : p.input;
      if (this.grab && this.grab.stage === "control" && id === this.grab.victimId) {
        const h = this.state.players.get(this.hiderId);
        if (h) input = h.input;
      }
      const speed = SPEED * (input.sprint ? 1.45 : 1);
      const damp = 1 - Math.exp(-12*dt);
      p.vx += (input.x*speed - p.vx) * damp;
      p.vz += (input.z*speed - p.vz) * damp;
      if (input.jump && p.y <= 0) p.vy = JUMP;
      p.vy += GRAV*dt;
      p.x += p.vx*dt; p.z += p.vz*dt; p.y += p.vy*dt;
      if (p.y <= 0) { p.y = 0; p.vy = 0; }
      collide(p);
      if (Math.hypot(p.vx,p.vz) > .4) p.rot = Math.atan2(p.vx,p.vz);
      // Golden Bean collect (server decides, everyone sees the same bean)
      if (this.collectCooldown <= 0 &&
          (phase === "lobby" || (phase === "search" && id !== this.hiderId && !p.trapped && !p.ghost)) &&
          Math.hypot(p.x-this.golden.x, p.z-this.golden.z) < 1.6) {
        this.collectGolden(p, id);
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
