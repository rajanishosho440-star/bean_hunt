// Two-client multiplayer test: create room, join by code, move, jump.
// Run server first (npm start), then: npm test
import { Client } from "@colyseus/sdk";

const URL = process.env.SERVER_URL || "ws://localhost:2567";
const sleep = ms => new Promise(r => setTimeout(r, ms));
function assert(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); process.exit(1); }
  console.log("ok -", msg);
}

const a = new Client(URL);
const roomA = await a.create("bean_hunt", { name: "Light" });
console.log("room code:", roomA.roomId);
assert(roomA.roomId, "player A created a room with a code");

const b = new Client(URL);
const roomB = await b.joinById(roomA.roomId, { name: "Friend" });
assert(roomB.roomId === roomA.roomId, "player B joined by code");

await sleep(400);
assert(roomA.state.players.size === 2, `A sees 2 players (got ${roomA.state.players.size})`);
assert(roomB.state.players.size === 2, `B sees 2 players (got ${roomB.state.players.size})`);

const names = [...roomA.state.players.values()].map(p => p.name).sort();
assert(names.join() === "Friend,Light", `names synced: ${names.join(", ")}`);

const meA = () => roomA.state.players.get(roomA.sessionId);
const seenByB = () => roomB.state.players.get(roomA.sessionId);
const startZ = meA().z;

// A runs north (-z) for ~1.2s
for (let i = 0; i < 24; i++) { roomA.send("input", { x:0, z:-1, jump:false, sprint:false }); await sleep(50); }
roomA.send("input", { x:0, z:0, jump:false, sprint:false });
await sleep(300);
assert(meA().z < startZ - 4, `A moved north on server (${startZ} -> ${meA().z.toFixed(1)})`);
assert(Math.abs(seenByB().z - meA().z) < 0.6, `B sees A at same place (z=${seenByB().z.toFixed(1)})`);

// A jumps; sample y while airborne
roomA.send("input", { x:0, z:0, jump:true, sprint:false });
let maxY = 0;
for (let i = 0; i < 20; i++) { await sleep(40); maxY = Math.max(maxY, meA().y); }
assert(maxY > 0.8, `A jumped on server (max y=${maxY.toFixed(2)})`);

// B leaves; A should see 1 player
await roomB.leave();
await sleep(400);
assert(roomA.state.players.size === 1, "A sees B leave");

await roomA.leave();
console.log("\nALL MULTIPLAYER TESTS PASSED");
process.exit(0);
