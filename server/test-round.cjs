// Full-round test: 3 simulated clients play lobby -> hide -> search -> reveal,
// then a second round decided by accusation vote.
// Run server first (PORT=2567 node index.js), then: node test-round.js
const { Client } = require('@colyseus/sdk');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function steer(room, tx, tz, ms) {
  const iv = setInterval(() => {
    const me = room.state.players.get(room.sessionId);
    if (!me) return;
    const dx = tx - me.x, dz = tz - me.z, l = Math.hypot(dx, dz) || 1;
    room.send('input', { x: dx / l, z: dz / l, jump: false, sprint: true });
  }, 33);
  await sleep(ms);
  clearInterval(iv);
  room.send('input', { x: 0, z: 0, jump: false, sprint: false });
}

(async () => {
  const mk = async (name, roomId) => {
    const c = new Client('ws://localhost:2567');
    const room = roomId ? await c.joinById(roomId, { name }) : await c.create('bean_hunt', { name });
    room._role = null; room._reveal = null; room._pulses = 0;
    room.onMessage('role', m => room._role = m.role);
    room.onMessage('reveal', m => room._reveal = m);
    room.onMessage('pulse', () => room._pulses++);
    room.onMessage('found', () => {});
    room.onMessage('phase', () => {});
    room.onMessage('votes', () => {});
    return room;
  };
  const host = await mk('Host');
  const p2 = await mk('P2', host.roomId);
  const p3 = await mk('P3', host.roomId);
  await sleep(600);
  console.log('lobby players:', host.state.players.size, 'phase:', host.state.phase);

  // ---- Round 1: seeker finds the bean ----
  host.send('start');
  await sleep(600);
  const all = [host, p2, p3];
  const hider = all.find(r => r._role === 'hider');
  const seekers = all.filter(r => r._role === 'seeker');
  console.log('roles: hider =', hider && hider.sessionId === host.sessionId ? 'Host' : 'other',
              'seekers:', seekers.length, 'phase:', host.state.phase,
              'golden secret (999):', host.state.goldenX === 999);
  // hider runs to nook (9,6) area and hides
  await steer(hider, 9, 8.6, 4500);
  hider.send('hide');
  await sleep(600);
  console.log('after hide phase:', host.state.phase);
  // seeker runs to the hiding spot front (9, 8.4) and collects
  await steer(seekers[0], 9, 8.4, 5000);
  seekers[0].send('collect');
  await sleep(800);
  console.log('pulses received by seeker:', seekers[0]._pulses > 0,
              'reveal:', JSON.stringify(host._reveal), 'phase:', host.state.phase);
  const round1 = host._reveal && host._reveal.winner === 'seekers' && host._reveal.reason === 'found';
  console.log(round1 ? 'ROUND 1 (find) PASSED' : 'ROUND 1 FAILED');

  // wait reveal -> lobby (8s)
  await sleep(8500);
  console.log('back to phase:', host.state.phase);

  // ---- Round 2: accusation vote ----
  all.forEach(r => { r._role = null; r._reveal = null; });
  host.send('start');
  await sleep(600);
  const hider2 = all.find(r => r._role === 'hider');
  const seekers2 = all.filter(r => r._role === 'seeker');
  await steer(hider2, -11, -5.4, 5000);
  hider2.send('hide');
  await sleep(600);
  console.log('round2 search phase:', host.state.phase);
  seekers2.forEach(r => r.send('accuse', { targetId: hider2.sessionId }));
  await sleep(800);
  console.log('reveal:', JSON.stringify(host._reveal));
  const round2 = host._reveal && host._reveal.winner === 'seekers' && host._reveal.reason === 'accused';
  console.log(round2 ? 'ROUND 2 (vote) PASSED' : 'ROUND 2 FAILED');

  for (const r of all) await r.leave();
  process.exit(round1 && round2 ? 0 : 1);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
