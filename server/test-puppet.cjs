// Puppet Pop test: grab channel -> dizzy control -> trap -> rescue.
// Run server first (PORT=2567 node index.js), then: node test-puppet.cjs
const { Client } = require('@colyseus/sdk');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function steer(room, tx, tz, ms) {
  const iv = setInterval(() => {
    const me = room.state.players.get(room.sessionId);
    if (!me) return;
    const dx = tx - me.x, dz = tz - me.z, l = Math.hypot(dx, dz) || 1;
    room.send('input', { x: dx / l, z: dz / l, jump: false, sprint: true });
  }, 33);
  await sleep(ms); clearInterval(iv);
  room.send('input', { x: 0, z: 0, jump: false, sprint: false });
}
(async () => {
  const mk = async (name, roomId) => {
    const c = new Client('ws://localhost:2567');
    const room = roomId ? await c.joinById(roomId, { name }) : await c.create('bean_hunt', { name });
    room._ev = [];
    for (const t of ['role','grabbed','controlling','trapped','rescued','popped','grabBroken','found','phase','votes','reveal','pulse','grabFailed','released'])
      room.onMessage(t, m => { room._ev.push(t); if (t === 'role') room._role = m.role; });
    return room;
  };
  const host = await mk('Host');
  const all = [host, await mk('P2', host.roomId), await mk('P3', host.roomId), await mk('P4', host.roomId)];
  await sleep(600);
  host.send('start');
  await sleep(600);
  const hider = all.find(r => r._role === 'hider');
  const seekers = all.filter(r => r._role === 'seeker');
  const [victim, rescuer] = seekers;
  await steer(hider, 9, 8.6, 4500);
  hider.send('hide');
  await sleep(600);
  console.log('search phase:', host.state.phase);

  hider.send('fakegold');
  await sleep(300);
  // position victim near popcorn trap (14,14), hider beside victim, rescuer far
  await Promise.all([steer(victim, 11, 14, 4500), steer(rescuer, -16, -16, 4500)]);
  await steer(hider, 10.2, 14, 5000);
  const hv = hider.state.players.get(hider.sessionId);
  const vv = hider.state.players.get(victim.sessionId);
  console.log('hider-victim dist:', Math.hypot(hv.x - vv.x, hv.z - vv.z).toFixed(2));
  hider.send('grab');
  await sleep(3600);   // 3s channel
  console.log('victim grabbed event:', victim._ev.includes('grabbed'),
              'hider controlling:', hider._ev.includes('controlling'));
  // control: hider inputs east -> victim driven east into popcorn trap
  const iv = setInterval(() => hider.send('input', { x: 1, z: 0, jump: false, sprint: true }), 33);
  await sleep(3000); clearInterval(iv);
  hider.send('input', { x: 0, z: 0, jump: false, sprint: false });
  const vState = host.state.players.get(victim.sessionId);
  console.log('victim trapped:', vState.trapped, 'trapped event:', host._ev.includes('trapped'));
  // rescue: rescuer runs to trap and touches victim
  await steer(rescuer, -18, 14, 6000);
  await steer(rescuer, 14, 13, 7000);
  await sleep(600);
  const rp = host.state.players.get(rescuer.sessionId);
  const vp = host.state.players.get(victim.sessionId);
  console.log('victim pos:', vp.x.toFixed(1), vp.z.toFixed(1), 'phase:', host.state.phase, 'phaseTime:', host.state.phaseTime.toFixed(0));
  console.log('rescuer pos:', rp.x.toFixed(1), rp.z.toFixed(1), 'ghost:', rp.ghost);
  console.log('rescued event:', host._ev.includes('rescued'),
              'victim trapped now:', host.state.players.get(victim.sessionId).trapped);
  const pass = victim._ev.includes('grabbed') && host._ev.includes('trapped') && host._ev.includes('rescued');
  console.log(pass ? 'PUPPET POP TEST PASSED' : 'PUPPET POP TEST FAILED');
  for (const r of all) await r.leave();
  process.exit(pass ? 0 : 1);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
