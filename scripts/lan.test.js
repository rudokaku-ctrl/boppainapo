import assert from 'node:assert/strict';
import R from '@dimforge/rapier3d-compat';
import test from 'node:test';
import { WebSocket } from 'ws';
import { Vector3 } from 'three';
import { startLanServer } from './lan-server.mjs';
import { newMatch, armTip, GUARD_BREAK, preparePhysics, RING, shoulderPosition, STEP } from '../src/physics.js';
import { readControls } from '../src/input.js';
import { localServerOrigin } from '../src/lan-client.js';
import { createReplica, decodeReplay, findCharacter, idleInput, LAN_HOST, LAN_PUBLIC_ORIGIN, LAN_VERSION, snapshot, validRoomCode } from '../src/lan-state.js';
import { addressAnswer } from './lan-discovery.mjs';
import { createVictory } from '../src/victory.js';
import { SET_CELEBRATION_DURATION } from '../src/set-celebration.js';
import { chargeForContact, STRONG_CHARGE } from '../src/techniques.js';

test('LAN room codes preserve leading zeroes and optional endpoints stay local', () => {
  assert.equal(localServerOrigin('192.168.1.20'), 'http://192.168.1.20:4173');
  assert.equal(localServerOrigin('http://192.168.1.20:5100/'), 'http://192.168.1.20:5100');
  for (const value of ['999.11.11.11', '192.168.1.20:65536', 'https://192.168.1.20', 'example.com', '8.8.8.8']) {
    assert.throws(() => localServerOrigin(value));
  }
  assert.equal(validRoomCode('0123'), true);
  for (const code of ['123', '12345', 'ABCD', 1234, '１２３４']) assert.equal(validRoomCode(code), false);
});

test('mDNS discovers the game server address on the requester’s subnet', () => {
  const query = { id: 23, questions: [{ name: LAN_HOST.toUpperCase(), type: 'A' }] };
  const interfaces = [{ address: '192.168.1.10', netmask: '255.255.255.0' }, { address: '192.168.2.10', netmask: '255.255.255.0' }];
  const response = addressAnswer(query, { address: '192.168.1.20', port: 49000 }, interfaces);
  assert.deepEqual(response, { ...query, answers: [{ name: LAN_HOST, type: 'A', data: '192.168.1.10', ttl: 10 }] });
  assert.equal(addressAnswer(query, { address: '192.168.3.20', port: 5353 }, interfaces), undefined);
  assert.equal(addressAnswer({ questions: [{ name: 'other.local', type: 'A' }] }, { address: '192.168.1.20', port: 5353 }, interfaces), undefined);
});

function client(origin, pageOrigin) {
  const socket = new WebSocket(origin.replace('http', 'ws') + '/lan', { origin: pageOrigin });
  const events = [];
  socket.on('message', data => events.push(JSON.parse(data)));
  const open = new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  return { socket, open, events, send: (type, data) => socket.send(JSON.stringify({ type, ...data })),
    async get(type, predicate = () => true) {
      for (let i = 0; i < 1600; i++) {
        const found = events.find(event => event.type === type && predicate(event));
        if (found) return found;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.fail(`Missing ${type}: ${events.slice(-8).map(event => event.type).join(', ')}`);
    } };
}

function contact(match, speed, { guard = false, lethal = false, offset = 0, separation = 2 } = {}) {
  const [player, cpu] = match.fighters;
  for (const [i, fighter] of match.fighters.entries()) {
    fighter.phase = 'ready';
    fighter.immuneUntil = 0;
    fighter.body.setRotation({ x: 0, y: i, z: 0, w: 1 - i }, true);
    fighter.body.setAngvel(new Vector3(), true);
    fighter.body.setTranslation({ x: 0, y: 0.86, z: 5 + offset - i * separation }, true);
    fighter.body.setLinvel(new Vector3(), true);
    for (const arm of fighter.arms) {
      arm.extension = 0;
      arm.grip = null;
      arm.attackAttempt = null;
      arm.guardContacts.clear();
      const shoulder = shoulderPosition(fighter, arm);
      for (const [i, part] of arm.links.entries()) {
        const t = i + 1;
        part.link.setLinvel(new Vector3(), true);
        part.link.setTranslation(shoulder.clone().add(new Vector3(arm.side * t * (guard ? -0.035 : 0.09), -0.11,
          (fighter.id === 0 ? -1 : 1) * t * 0.17)), true);
      }
    }
  }
  const arm = cpu.arms[0];
  arm.extension = 0.75;
  const shoulder = shoulderPosition(cpu, arm);
  for (const [i, part] of arm.links.entries()) {
    part.link.setTranslation(shoulder.clone().lerp(new Vector3(0, 1.50, 4.26 + offset), (i + 1) / arm.links.length), true);
  }
  armTip(arm).link.setLinvel({ x: 0, y: 0, z: speed }, true);
  if (lethal) player.hp = 1;
}

test('three distinct guards break once, fling both arms, and resume only inputs still held', async () => {
  await preparePhysics();
  const idle = idleInput(0);
  for (const held of [[true, false], [false, true], [true, true], [false, false]]) {
    const match = newMatch(() => 0.25);
    const [fighter, rival] = match.fighters;
    try {
      function punch(speed = 8) {
        contact(match, speed, { guard: true, offset: -4 });
        return match.step(idle, false);
      }
      assert.ok(punch().some(report => report.type === 'guard'));
      assert.equal(fighter.guardHits, 1);
      const attack = rival.arms[0].attackAttempt;
      contact(match, 8, { guard: true, offset: -4 });
      rival.arms[0].attackAttempt = attack;
      assert.ok(!match.step(idle, false).some(report => report.type === 'guard'));
      assert.equal(fighter.guardHits, 1);
      for (let i = 0; i < 19; i++) match.step(idle, false);
      assert.ok(punch().some(report => report.type === 'guard'));
      assert.equal(fighter.guardHits, 2);
      for (let i = 0; i < 19; i++) match.step(idle, false);
      const reports = punch();
      const events = reports.filter(report => report.type === 'guard-break');
      assert.equal(events.length, 1);
      assert.equal(events[0].attackId, reports.find(report => report.type === 'guard').attackId);
      assert.equal(fighter.guardHits, 0);
      assert.equal(match.techniques.charge, 3);
      assert.ok(Math.abs(fighter.guardBreak.until - match.time - GUARD_BREAK.duration) < 1e-8);
      const yaw = fighter.guardBreak.yaw;
      const offsets = () => fighter.arms.map(arm => armTip(arm).link.translation().x - shoulderPosition(fighter, arm).x);
      const resting = offsets();
      const controls = { ...idle, held, yaw: 0.26, special: true };
      match.techniques.fill();
      for (let i = 1; i < Math.round(GUARD_BREAK.duration / STEP); i++) {
        const report = match.step({ ...controls, held: i < 5 ? [true, true] : held }, false);
        assert.ok(!report.some(r => r.type === 'guard-break' || r.type === 'dash-start'));
        assert.ok(fighter.guardBreak && !match.specialIntro);
        assert.ok(fighter.arms.every(arm => !arm.holding && !arm.floorContactEnabled));
        assert.equal(fighter.guardBreak.yaw, yaw);
        if (i === 15) {
          const spread = offsets();
          assert.ok(spread[0] < resting[0] - 0.16 && spread[1] > resting[1] + 0.16, String(spread));
          assert.equal(fighter.yaw, controls.yaw);
        }
      }
      match.step({ ...controls, special: false }, false);
      assert.equal(fighter.guardBreak, null);
      assert.deepEqual(fighter.arms.map(arm => arm.holding), held);
      assert.deepEqual(fighter.arms.map(arm => arm.extension > 0), held);
      assert.equal(match.techniques.charge, match.techniques.max);
    } finally { match.free(); }
  }
});

test('guard streak clears after releasing both guards or going one window without contact', async () => {
  await preparePhysics();
  for (const reset of ['input', 'timeout']) {
    const match = newMatch(() => 0.25);
    const [fighter] = match.fighters;
    try {
      contact(match, 8, { guard: true, offset: -4 });
      match.step(idleInput(0), false);
      assert.equal(fighter.guardHits, 1);
      const controls = { ...idleInput(Math.PI / 2), cancelDash: true, held: [reset === 'input', reset === 'input'] };
      for (let i = 0; i < (reset === 'input' ? 55 : GUARD_BREAK.window / STEP + 1); i++) match.step(controls, false);
      assert.equal(fighter.guardHits, 0);
      contact(match, 8, { guard: true, offset: -4 });
      match.step(idleInput(0), false);
      assert.equal(fighter.guardHits, 1);
    } finally { match.free(); }
  }
});

test('LAN peers receive identical guard counts and one break, then the held input resumes', { timeout: 15_000 }, async () => {
  const server = await startLanServer({ port: 0, host: '127.0.0.1', makeMatch(random, options) {
    const match = newMatch(random, options);
    const step = match.step;
    let strikes = 0;
    match.step = (input, ...rest) => {
      if (strikes < 3 && match.time >= 0.08 + strikes * 0.21) {
        contact(match, strikes === 2 ? 10 : 8, { guard: true, offset: -4 });
        if (strikes === 2) {
          const arm = match.fighters[1].arms[0];
          arm.dashAttack = 'strike';
          arm.holding = true;
          arm.attackAttempt = { dash: true, attackId: 5201, shieldUntil: -Infinity, nextTrail: Infinity };
          rest[1] = { ...idleInput(Math.PI), held: [true, false] };
        }
        strikes++;
      }
      return step(input, ...rest);
    };
    return match;
  } });
  const origin = `http://127.0.0.1:${server.port}`;
  const host = client(origin, LAN_PUBLIC_ORIGIN), guest = client(origin, LAN_PUBLIC_ORIGIN);
  try {
    await Promise.all([host.open, guest.open]);
    host.send('create', { version: LAN_VERSION, id: '9023' });
    await host.get('connected');
    guest.send('join', { version: LAN_VERSION, id: '9023' });
    await guest.get('connected');
    host.send('ready', { character: 'yellow-piner' });
    guest.send('ready', { character: 'yellow-piner' });
    for (const count of [1, 2]) {
      const update = await host.get('state', e => e.state.fighters[0].guardHits === count);
      assert.deepEqual(await guest.get('state', e => e.state.time === update.state.time), update);
    }
    const broken = await host.get('combat', e => e.report.type === 'guard-break');
    assert.deepEqual(await guest.get('combat', e => e.eventId === broken.eventId), broken);
    const thirdGuard = await host.get('combat', e => e.report.type === 'guard' && e.report.attackId === broken.report.attackId);
    assert.ok(thirdGuard.report.dashAttack && thirdGuard.report.strong);
    const start = broken.state.fighters[0];
    assert.equal(start.guardHits, 0);
    assert.equal(start.charge, 4);
    host.send('input', { ...idleInput(0.26), sequence: 1, held: [false, true], special: true });
    const opening = await host.get('state', e => e.state.fighters[0].guardBreak && e.state.time > start.guardBreak.since + 0.14);
    assert.deepEqual(await guest.get('state', e => e.state.time === opening.state.time), opening);
    const offset = (arm, index) => arm.links.at(-1)[0] - start.arms[index].links.at(-1)[0];
    assert.ok(offset(opening.state.fighters[0].arms[0], 0) < -0.15);
    assert.ok(offset(opening.state.fighters[0].arms[1], 1) > 0.15);
    const recovered = await host.get('state', e => e.state.time >= start.guardBreak.until
      && !e.state.fighters[0].guardBreak && e.state.fighters[0].arms[1].extension > 0);
    assert.deepEqual(await guest.get('state', e => e.state.time === recovered.state.time), recovered);
    assert.equal(recovered.state.fighters[0].arms[0].extension, 0);
    assert.ok(!host.events.some(e => e.type === 'intro'));
    assert.equal(guest.events.filter(e => e.type === 'combat' && e.report.type === 'guard-break').length, 1);
  } finally { await server.close(); }
});

test('guard reactions scale from a grounded push to a brief launch and recover at the wall', async () => {
  await preparePhysics();
  let lightPush;
  for (const [speed, strong, launched] of [[7, false, false], [19, true, false], [22, true, true]]) {
    const match = newMatch(() => 0.25);
    const player = match.fighters[0];
    const idle = idleInput(0);
    const held = { ...idle, held: [true, false] };
    try {
      const origin = launched ? RING - 1.05 : 5;
      contact(match, speed, { guard: true, offset: origin - 5 });
      const reports = match.step(idle, false);
      const guard = reports.find(report => report.type === 'guard');
      assert.ok(guard);
      assert.equal(guard.strong, strong);
      assert.equal(guard.launched, launched);
      assert.equal(match.techniques.charge, strong ? 4 : 1);
      assert.equal(player.guardStunned, true);
      assert.equal(player.phase, launched ? 'launch' : 'ready');
      assert.equal(player.grounded, !launched);
      const velocity = player.body.linvel();
      assert.ok(velocity.z > 0.5);
      if (!strong) lightPush = velocity.z;
      else assert.ok(velocity.z > lightPush);
      assert.ok(launched ? velocity.y > 1 : velocity.y === 0);
      const hit = reports.find(report => report.type === 'hit');
      assert.ok(launched ? !hit && player.hp === 100 : hit.blocked && !hit.launched && player.hp > 100 - 13);

      for (let i = 0; i < 100 && (player.guardStunned || player.phase !== 'ready'); i++) {
        const following = match.step(held, false);
        assert.ok(!following.some(report => report.type === 'guard' && report.attackId === guard.attackId));
        if (player.guardStunned && player.phase === 'ready') assert.equal(player.arms[0].holding, false);
        assert.ok(player.body.translation().z < RING);
        if (!launched) assert.ok(Math.abs(player.body.translation().y - 0.858) < 0.001);
      }
      assert.equal(player.guardStunned, false);
      assert.equal(player.phase, 'ready');
      assert.equal(player.grounded, true);
      match.step(held, false);
      assert.equal(player.arms[0].holding, true);
    } finally { match.free(); }
  }
});

test('closer guarded punches push or launch farther without changing damage or charge', async () => {
  await preparePhysics();
  for (const speed of [12, 27]) {
    const results = [2, 1.55, 1.15].map(separation => {
      const match = newMatch(() => 0.25);
      const [defender] = match.fighters;
      try {
        contact(match, speed, { guard: true, offset: -4, separation });
        const reports = match.step(idleInput(0), false);
        const event = reports.find(report => report.type === 'guard');
        assert.ok(event, `guard should register at ${separation}`);
        assert.ok(reports.filter(report => report.type === 'hit').every(report => report.blocked));
        const velocity = defender.body.linvel();
        const hp = defender.hp;
        const origin = defender.body.translation().z;
        for (let frame = 0; frame < 18; frame++) match.step(idleInput(0), false);
        return { speed: velocity.z, lift: velocity.y, distance: defender.body.translation().z - origin,
          launched: event.launched, hp, charge: match.techniques.charge };
      } finally { match.free(); }
    });
    const [far, mid, close] = results;
    assert.ok(far.speed < mid.speed && mid.speed < close.speed, JSON.stringify(results));
    assert.ok(close.speed > far.speed * 1.24);
    assert.ok(results.every(result => result.charge === far.charge && result.launched === (speed === 27)));
    assert.ok(far.distance < mid.distance && mid.distance < close.distance, JSON.stringify(results));
    if (speed === 27) {
      assert.ok(far.lift < mid.lift && mid.lift < close.lift);
      assert.ok(results.every(result => result.hp === 100));
    } else assert.ok(results.every(result => result.lift === 0 && result.hp > 87));
  }
});

test('compact guards double horizontal impulse without changing charge, lift, or the launch threshold', async () => {
  await preparePhysics();
  for (const speed of [12, 27]) {
    const results = [2.8, 1.08].map(separation => {
      const match = newMatch(() => 0.25);
      const [defender] = match.fighters;
      try {
        contact(match, speed, { guard: true, offset: -4, separation });
        const event = match.step(idleInput(0), false).find(report => report.type === 'guard');
        assert.ok(event, `guard should register at ${separation}`);
        assert.equal(event.clinch, separation < 2);
        const { x, y, z } = defender.body.linvel();
        return { speed: Math.hypot(x, z), lift: y, charge: match.techniques.charge,
          hp: defender.hp, force: event.force, launched: event.launched };
      } finally { match.free(); }
    });
    const [normal, compact] = results;
    assert.equal(compact.launched, normal.launched);
    assert.ok(Math.abs(compact.hp - normal.hp) < 0.5, JSON.stringify(results));
    assert.equal(compact.charge, normal.charge);
    const power = force => Math.max(0.25, Math.min(1, (force - 16) / 11));
    const base = force => normal.launched ? 2.8 + 2 * power(force) : Math.min(2.75, 0.22 + 0.135 * force);
    assert.ok(Math.abs(compact.lift - (compact.launched ? 1.35 + 0.65 * power(compact.force) : 0)) < 0.05, JSON.stringify(results));
    assert.ok(Math.abs((compact.speed / base(compact.force)) / (normal.speed / base(normal.force)) - 2) < 0.12,
      JSON.stringify(results));
  }
});

test('prediction moves only the local glove before confirmation and converges to the server pose', async () => {
  await preparePhysics();
  const character = findCharacter('yellow-piner');
  const match = newMatch(Math.random, { character, opponent: character });
  try {
    const replica = createReplica([character, character]);
    const authoritative = snapshot(match);
    const controls = [idleInput(), idleInput(Math.PI)];
    replica.push(authoritative, 0, true, controls);
    const input = { ...controls[0], held: [true, false] };
    const unconfirmed = replica.render(10, 0, input);
    assert.ok(unconfirmed.fighters[0].arms[0].extension > 0.3);
    assert.equal(unconfirmed.fighters[1].arms[0].extension, 0);
    assert.deepEqual(unconfirmed.fighters.map(fighter => fighter.hp), [100, 100]);
    const confirmed = structuredClone(authoritative);
    confirmed.time = 0.032;
    replica.push(confirmed, 40, false, [input, controls[1]]);
    const first = replica.render(44, 0, input).fighters[0].arms[0].extension;
    assert.ok(first > 0 && first < 0.42);
    for (let now = 60; now < 300; now += 16) replica.render(now, 0, input);
    assert.ok(replica.match.fighters[0].arms[0].extension < 0.01);
    const tip = () => replica.match.fighters[0].arms[0].links.at(-1).link.translation().toArray();
    replica.push(confirmed, 300, true, [input, controls[1]]);
    replica.render(301, 0, input);
    const aligned = tip();
    replica.render(318, 0, { ...input, yaw: Math.PI, pitch: -1.2 });
    assert.deepEqual(tip(), aligned, 'a local camera flick cannot pivot the already launched glove before host confirmation');
  } finally { match.free(); }
});

test('LAN sends the same shortened arms at close range and near a wall, and restores reach for both seats', { timeout: 15_000 }, async () => {
  const server = await startLanServer({ port: 0, host: '127.0.0.1', makeMatch(random, options) {
    const match = newMatch(random, options);
    const step = match.step;
    const reposition = (distance, at, playerX = 0) => {
      if (match.time < at || match.time - at >= 1 / 120) return;
      for (const fighter of match.fighters) {
        const z = (fighter.id === 0 ? distance : -distance) / 2;
        const x = fighter.id === 0 ? playerX : 0;
        const delta = new Vector3(x - fighter.body.translation().x, 0, z - fighter.body.translation().z);
        for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]) {
          body.setTranslation(new Vector3().copy(body.translation()).add(delta), true);
          body.setLinvel(new Vector3(), true);
        }
      }
    };
    match.step = (input, ...args) => {
      reposition(1.28, 0.45);
      reposition(4.6, 1.09);
      reposition(1.08, 1.83);
      reposition(4.6, 2.59);
      reposition(4.6, 3.20, RING - 0.68);
      reposition(4.6, 4.05);
      return step(input, ...args);
    };
    return match;
  } });
  const origin = `http://127.0.0.1:${server.port}`;
  const host = client(origin, LAN_PUBLIC_ORIGIN), guest = client(origin, LAN_PUBLIC_ORIGIN);
  try {
    await Promise.all([host.open, guest.open]);
    host.send('create', { version: LAN_VERSION, id: '4059' });
    await host.get('connected');
    guest.send('join', { version: LAN_VERSION, id: '4059' });
    await guest.get('connected');
    host.send('ready', { character: 'yellow-piner' });
    guest.send('ready', { character: 'yellow-piner' });
    const far = await host.get('state', e => e.state.time > 0.08);
    assert.equal(far.state.fighters[0].arms[0].reachScale, 1);
    host.send('input', { ...idleInput(0), sequence: 1, held: [true, false] });
    guest.send('input', { ...idleInput(Math.PI), sequence: 1, held: [true, false] });
    const close = await host.get('state', e => e.state.fighters.every(fighter => fighter.arms[0].reachScale < 0.77)
      && e.state.fighters.some(fighter => fighter.arms[0].untangling));
    assert.deepEqual(await guest.get('state', e => e.state.time === close.state.time), close);
    const character = findCharacter('yellow-piner');
    const replica = createReplica([character, character]);
    replica.push(close.state, 100, true);
    for (const [i, fighter] of replica.render(100, 1).fighters.entries()) {
      const confirmed = close.state.fighters[i].arms[0];
      assert.equal(fighter.arms[0].untangling, confirmed.untangling);
      assert.deepEqual(armTip(fighter.arms[0]).link.translation().toArray(), confirmed.links.at(-1));
    }
    const recovered = await host.get('state', e => e.state.time > 1.6 && e.state.fighters.every(fighter =>
      fighter.arms.every(arm => !arm.untangling && arm.reachScale > 0.99)));
    assert.deepEqual(await guest.get('state', e => e.state.time === recovered.state.time), recovered);
    const compact = await host.get('state', e => e.state.time > 1.83 && e.state.fighters.every(fighter =>
      fighter.clinch && fighter.clinchBlend > 0.95 && fighter.arms.every(arm => !arm.floorContactEnabled)));
    assert.deepEqual(await guest.get('state', e => e.state.time === compact.state.time), compact);
    replica.push(compact.state, 200, true);
    for (const [i, fighter] of replica.render(200, 1).fighters.entries()) {
      const confirmed = compact.state.fighters[i];
      assert.ok(fighter.clinch && fighter.clinchBlend === confirmed.clinchBlend);
      assert.deepEqual(armTip(fighter.arms[0]).link.translation().toArray(), confirmed.arms[0].links.at(-1));
    }
    const separated = await host.get('state', e => e.state.time > 2.59 && e.state.fighters.every(fighter =>
      !fighter.clinch && fighter.clinchBlend === 0 && fighter.arms.every(arm => arm.reachScale === 1)));
    assert.deepEqual(await guest.get('state', e => e.state.time === separated.state.time), separated);
    const wall = await host.get('state', e => e.state.fighters[0].wallArmBlend > 0.95);
    assert.equal(wall.state.fighters[1].wallArmBlend, 0);
    assert.equal(wall.state.fighters[0].clinch, false);
    assert.deepEqual(await guest.get('state', e => e.state.time === wall.state.time), wall);
    replica.push(wall.state, 300, true);
    const wallFighter = replica.render(300, 0).fighters[0];
    assert.equal(wallFighter.wallArmBlend, wall.state.fighters[0].wallArmBlend);
    assert.deepEqual(armTip(wallFighter.arms[0]).link.translation().toArray(), wall.state.fighters[0].arms[0].links.at(-1));
    const away = await host.get('state', e => e.state.time > wall.state.time && e.state.fighters[0].wallArmBlend === 0);
    assert.deepEqual(await guest.get('state', e => e.state.time === away.state.time), away);
  } finally { await server.close(); }
});

test('LAN peers receive the same Super Fly arm pose and authoritative hit', { timeout: 15_000 }, async () => {
  const server = await startLanServer({ port: 0, host: '127.0.0.1', makeMatch(random, options) {
    const match = newMatch(random, options);
    match.techniques.fill();
    const rival = match.fighters[1];
    for (const body of [rival.body, ...rival.arms.flatMap(arm => arm.links.map(part => part.link))]) {
      body.setTranslation(new Vector3().copy(body.translation()).add(new Vector3(0, 0, 0.4)), true);
    }
    return match;
  } });
  const origin = `http://127.0.0.1:${server.port}`;
  const host = client(origin, LAN_PUBLIC_ORIGIN), guest = client(origin, LAN_PUBLIC_ORIGIN);
  try {
    await Promise.all([host.open, guest.open]);
    host.send('create', { version: LAN_VERSION, id: '1027' });
    await host.get('connected');
    guest.send('join', { version: LAN_VERSION, id: '1027' });
    await guest.get('connected');
    host.send('ready', { character: 'green-pple' });
    guest.send('ready', { character: 'yellow-piner' });
    const start = await host.get('start');
    assert.deepEqual(await guest.get('start'), start);
    assert.equal(start.state.fighters[0].hp, findCharacter('green-pple').stats.maxHp);
    assert.equal(start.state.fighters[0].invulnerable, false);
    await guest.get('state', e => e.state.time > 0.05);
    guest.send('input', { ...idleInput(0), sequence: 1 });
    await host.get('state', e => e.state.time > 0.75 && e.state.fighters[1].yaw === 0);
    host.send('input', { ...idleInput(0), sequence: 1, special: true });
    const intro = await host.get('intro');
    assert.deepEqual(await guest.get('intro'), intro);
    const hit = await host.get('combat', e => e.report.type === 'hit' && e.report.attack === 'fly');
    assert.deepEqual(await guest.get('combat', e => e.eventId === hit.eventId), hit);
    assert.equal(hit.report.damage, findCharacter('green-pple').special.damage);
    const flight = await host.get('state', e => e.state.time >= hit.report.at && e.state.fighters[0].special?.phase === 'rise');
    assert.deepEqual(await guest.get('state', e => e.state.time === flight.state.time), flight);
    assert.equal(flight.state.fighters[0].invulnerable, true);
    assert.ok(flight.state.fighters[0].arms.every(arm => arm.extension === 1));
    assert.equal(flight.state.fighters[1].hp, 100 - hit.report.damage);
    for (const phase of ['fall', 'land']) {
      const frame = await host.get('state', e => e.state.fighters[0].special?.phase === phase);
      assert.deepEqual(await guest.get('state', e => e.state.time === frame.state.time), frame);
      assert.equal(frame.state.fighters[0].invulnerable, true);
    }
    const ended = await host.get('state', e => e.state.time > flight.state.time && !e.state.fighters[0].special);
    assert.deepEqual(await guest.get('state', e => e.state.time === ended.state.time), ended);
    assert.equal(ended.state.fighters[0].invulnerable, false);
    assert.equal(host.events.filter(e => e.type === 'combat' && e.report.type === 'hit'
      && e.report.attackId === hit.report.attackId).length, 1);
  } finally { await server.close(); }
});

test('both LAN seats see Ultra Tackle blocked by two arms and trigger the third guard break once', { timeout: 15_000 }, async () => {
  const server = await startLanServer({ port: 0, host: '127.0.0.1', makeMatch(random, options) {
    const match = newMatch(random, options);
    const [attacker, defender] = match.fighters;
    for (const [fighter, z] of [[attacker, 0], [defender, -2.72]]) {
      const shift = new Vector3(0, 0, z - fighter.body.translation().z);
      for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]) {
        body.setTranslation(new Vector3().copy(body.translation()).add(shift), true);
      }
    }
    match.gauges[0].fill();
    const step = match.step;
    match.step = (input, ...rest) => {
      if (attacker.special?.phase === 'windup') {
        defender.guardHits = 2;
        defender.lastGuardAt = match.time;
      }
      return step(input, ...rest);
    };
    return match;
  } });
  const origin = `http://127.0.0.1:${server.port}`;
  const host = client(origin, LAN_PUBLIC_ORIGIN), guest = client(origin, LAN_PUBLIC_ORIGIN);
  try {
    await Promise.all([host.open, guest.open]);
    host.send('create', { version: LAN_VERSION, id: '2071' });
    await host.get('connected');
    guest.send('join', { version: LAN_VERSION, id: '2071' });
    await guest.get('connected');
    host.send('ready', { character: 'red-palun' });
    guest.send('ready', { character: 'yellow-piner' });
    await host.get('state', event => event.state.time > 0.35);
    host.send('input', { ...idleInput(), sequence: 1, special: true });
    const guard = await host.get('combat', event => event.report.attack === 'tackle' && event.report.type === 'guard');
    assert.deepEqual(await guest.get('combat', event => event.eventId === guard.eventId), guard);
    const broken = await host.get('combat', event => event.report.type === 'guard-break');
    assert.deepEqual(await guest.get('combat', event => event.eventId === broken.eventId), broken);
    assert.equal(guard.report.attackId, broken.report.attackId);
    assert.equal(broken.state.fighters[1].hp, 100);
    assert.equal(broken.state.fighters[1].charge, 4);
    assert.ok(broken.state.fighters[1].guardBreak);
    await host.get('state', event => event.state.time > broken.state.time + 0.38);
    assert.equal(host.events.filter(event => event.type === 'combat' && event.report.type === 'guard-break').length, 1);
    assert.ok(!host.events.some(event => event.type === 'combat' && event.report.attack === 'tackle' && event.report.type === 'hit'));
  } finally { await server.close(); }
});

test('LAN publishes dash motion and both players’ rainbow punch events without changing their gauges', { timeout: 15_000 }, async () => {
  const server = await startLanServer({ port: 0, host: '127.0.0.1' });
  const origin = `http://127.0.0.1:${server.port}`;
  const host = client(origin, LAN_PUBLIC_ORIGIN), guest = client(origin, LAN_PUBLIC_ORIGIN);
  try {
    await Promise.all([host.open, guest.open]);
    host.send('create', { version: LAN_VERSION, id: '4071' });
    await host.get('connected');
    guest.send('join', { version: LAN_VERSION, id: '4071' });
    await guest.get('connected');
    host.send('ready', { character: 'yellow-piner' });
    guest.send('ready', { character: 'black-papo' });
    await host.get('state', e => e.state.time > 0.12);
    for (const [id, peer] of [host, guest].entries()) {
      const aim = { ...idleInput(Math.PI / 2 * (id ? 1 : -1)), pitch: Math.PI / 6 };
      peer.send('input', { ...aim, sequence: 1, held: [true, true] });
      await host.get('state', e => e.state.fighters[id].arms.every(arm => arm.extension > 0.9));
      peer.send('input', { ...aim, sequence: 2 });
      const start = await host.get('combat', e => e.report.type === 'dash-start' && e.report.fighterId === id);
      assert.deepEqual(await guest.get('combat', e => e.eventId === start.eventId), start);
      const flight = await host.get('state', e => e.state.fighters[id].dash?.phase === 'flight'
        && e.effects.some(report => report.type === 'dash-trail' && report.fighterId === id));
      assert.deepEqual(await guest.get('state', e => e.state.time === flight.state.time), flight);
      const pose = flight.state.fighters[id];
      assert.ok(pose.dash.direction[0] * (id ? -1 : 1) > 0.8);
      assert.ok(pose.dash.strength >= 0.75);
      peer.send('input', { ...aim, yaw: aim.yaw + 0.75, sequence: 3, held: [true, false] });
      const punch = await host.get('combat', e => e.report.type === 'dash-punch-start' && e.report.fighterId === id);
      assert.deepEqual(await guest.get('combat', e => e.eventId === punch.eventId), punch);
      const steered = await host.get('state', e => {
        const fighter = e.state.fighters[id];
        return fighter.dash && Math.abs(fighter.velocity[2]) > 0.6 && fighter.arms[0].extension > 0.70
          && fighter.arms[1].extension < 0.30 && fighter.arms[0].dashAttack === 'strike'
          && e.effects.some(report => report.type === 'dash-punch-trail' && report.attackId === punch.report.attackId);
      });
      assert.deepEqual(await guest.get('state', e => e.state.time === steered.state.time), steered);
      peer.send('input', { ...aim, sequence: 4 });
      const recovered = await host.get('state', e => e.state.time > flight.state.time && !e.state.fighters[id].dash);
      assert.deepEqual(await guest.get('state', e => e.state.time === recovered.state.time), recovered);
      assert.equal(recovered.state.fighters[id].grounded, true);
      assert.deepEqual(recovered.state.fighters.map(fighter => [fighter.hp, fighter.charge]), [[100, 0], [100, 0]]);
      assert.ok(Math.abs(recovered.state.fighters[id].torso[0] - pose.torso[0]) > 1);
    }
  } finally { await server.close(); }
});

test('dash punches hit harder, launch a successful guard without damage, and resolve once per fist', async () => {
  await preparePhysics();
  function strike(dash, guard, speed, side = 0) {
    const match = newMatch(() => 0.25);
    const [defender, attacker] = match.fighters;
    const rival = { ...idleInput(Math.PI), held: [side === 0, side === 1] };
    const arm = attacker.arms[side];
    try {
      function place() {
        contact(match, speed, { guard, offset: -4 });
        if (side === 1) {
          attacker.arms[0].extension = 0;
          arm.extension = 0.75;
          const shoulder = shoulderPosition(attacker, arm);
          for (const [i, part] of arm.links.entries()) {
            part.link.setTranslation(shoulder.clone().lerp(new Vector3(0, 1.50, 0.26), (i + 1) / arm.links.length), true);
          }
          armTip(arm).link.setLinvel({ x: 0, y: 0, z: speed }, true);
        }
      }
      place();
      if (dash) {
        arm.dashAttack = 'strike';
        arm.holding = true;
        arm.attackAttempt = { dash: true, attackId: 812, shieldUntil: -Infinity, nextTrail: 0 };
      }
      const event = match.step(idleInput(0), false, dash ? rival : undefined)
        .find(report => report.type === (guard ? 'guard' : 'hit'));
      assert.ok(event);
      assert.equal(event.dashAttack, dash);
      const result = { event, charge: match.gauges[0].charge, hp: defender.hp,
        speed: defender.body.linvel().z, lift: defender.body.linvel().y, stun: defender.guardUntil - match.time };
      if (dash) {
        const attempt = arm.attackAttempt;
        place();
        defender.grounded = true;
        defender.guardUntil = 0;
        arm.attackAttempt = attempt;
        const reports = match.step(idleInput(0), false, rival);
        assert.ok(!reports.some(report => ['hit', 'guard'].includes(report.type) && report.attackId === 812));
        assert.equal(match.gauges[0].charge, result.charge);
      }
      return result;
    } finally { match.free(); }
  }
  const normal = strike(false, false, 13);
  const dash = strike(true, false, 13);
  assert.ok(dash.event.damage > normal.event.damage && dash.event.force > normal.event.force && dash.speed > normal.speed);
  const plainGuard = strike(false, true, 13);
  const lightGuard = strike(true, true, 7);
  assert.ok(!lightGuard.event.launched && lightGuard.lift < 0.15 && lightGuard.charge === 1);
  for (const side of [0, 1]) {
    const strongGuard = strike(true, true, 13, side);
    assert.ok(strongGuard.event.launched && strongGuard.speed > plainGuard.speed && strongGuard.stun > plainGuard.stun);
    assert.equal(strongGuard.hp, 100);
    assert.equal(strongGuard.charge, 4);
  }
});

test('the dash punch sweep hits an opponent crossing the glove between fixed steps', async () => {
  await preparePhysics();
  const match = newMatch(() => 0.25);
  const [defender, attacker] = match.fighters;
  const arm = attacker.arms[0];
  try {
    contact(match, 20, { offset: -4 });
    const tip = armTip(arm).link.translation();
    const start = { x: tip.x, y: 0.86, z: tip.z + 2 };
    const end = { ...start, z: tip.z - 2 };
    defender.body.setBodyType(R.RigidBodyType.KinematicPositionBased, true);
    defender.body.setTranslation(start, true);
    defender.body.setNextKinematicTranslation(end);
    defender.grounded = false;
    defender.arms.forEach(shield => { shield.extension = 1; });
    arm.dashAttack = 'strike';
    arm.holding = true;
    arm.attackAttempt = { dash: true, attackId: 81, shieldUntil: -Infinity, nextTrail: 0 };
    const hit = match.step(idleInput(0), false, { ...idleInput(Math.PI), held: [true, false] })
      .find(report => report.type === 'hit');
    assert.equal(hit?.attackId, 81);
    assert.ok(hit.dashAttack && Math.abs(hit.point.z - tip.z) < 0.6);
    assert.ok(Math.abs(defender.body.translation().z - end.z) < 0.01);
    assert.ok(Math.abs(armTip(arm).link.translation().z - end.z) > 2);
  } finally { match.free(); }
});

test('LAN delivers one clash and an authoritative special cancellation to both seats', { timeout: 15_000 }, async () => {
  const server = await startLanServer({ port: 0, host: '127.0.0.1', makeMatch(random, options) {
    const match = newMatch(random, options);
    match.gauges[1].fill();
    for (const [fighter, z] of match.fighters.map((fighter, i) => [fighter, i ? -0.69 : 1.65])) {
      const offset = new Vector3(0, 0, z - fighter.body.translation().z);
      for (const body of [fighter.body, ...fighter.arms.flatMap(arm => arm.links.map(part => part.link))]) {
        body.setTranslation(new Vector3().copy(body.translation()).add(offset), true);
      }
    }
    return match;
  } });
  const origin = `http://127.0.0.1:${server.port}`;
  const host = client(origin, LAN_PUBLIC_ORIGIN), guest = client(origin, LAN_PUBLIC_ORIGIN);
  try {
    await Promise.all([host.open, guest.open]);
    host.send('create', { version: LAN_VERSION, id: '4962' });
    await host.get('connected');
    guest.send('join', { version: LAN_VERSION, id: '4962' });
    await guest.get('connected');
    host.send('ready', { character: 'yellow-piner' });
    guest.send('ready', { character: 'red-palun' });
    await host.get('state', e => e.state.time >= 0.06);
    const aim = { ...idleInput(0), pitch: -0.19 };
    host.send('input', { ...aim, sequence: 1 });
    const settled = await host.get('state', e => e.state.time >= 0.46 && e.state.fighters[0].pitch === aim.pitch);
    guest.send('input', { ...idleInput(Math.PI), sequence: 1, special: true });
    const windup = await host.get('combat', e => e.report.attack === 'tackle' && e.report.phase === 'windup');
    assert.equal(settled.state.fighters[1].charge, 8);
    assert.ok(windup);
    host.send('input', { ...aim, sequence: 2, held: [true, false] });
    const result = await host.get('combat', e => e.report.type === 'clash');
    assert.deepEqual(await guest.get('combat', e => e.eventId === result.eventId), result);
    assert.equal(result.report.attack, 'tackle');
    assert.equal(result.state.fighters[1].special, null);
    assert.equal(result.state.fighters[1].guardStunned, true);
    const earlierHits = host.events.filter(e => e.type === 'combat' && e.eventId < result.eventId
      && e.report.defender === 1 && ['hit', 'guard'].includes(e.report.type));
    const charge = new Map(earlierHits.map(({ report }) => [report.attackId, chargeForContact(report)]));
    assert.equal(result.state.fighters[1].charge, [...charge.values()].reduce((sum, amount) => sum + amount, 0));
    assert.equal(result.state.fighters[0].hp, 100);
    const later = await host.get('state', e => e.state.time > result.state.time + 0.35);
    assert.deepEqual(await guest.get('state', e => e.state.time === later.state.time), later);
    assert.equal(later.state.fighters[1].special, null);
    assert.equal(later.state.fighters[1].guardStunned, false);
    assert.equal(host.events.filter(e => e.type === 'combat' && e.report.type === 'clash').length, 1);
  } finally { await server.close(); }
});

test('two WebSocket peers share authoritative input, damage, intro, KO, three sets and exits', { timeout: 40_000 }, async () => {
  let match;
  const server = await startLanServer({ port: 0, host: '127.0.0.1', makeMatch(random, options) {
    match = newMatch(random, options);
    return match;
  } });
  const origin = `http://127.0.0.1:${server.port}`;
  const connections = [];
  const peer = async () => {
    const connection = client(origin, LAN_PUBLIC_ORIGIN);
    connections.push(connection);
    await connection.open;
    return connection;
  };
  try {
    const host = await peer();
    let guest = await peer();
    host.send('create', { version: LAN_VERSION, id: '0123' });
    const { id } = await host.get('connected');
    assert.equal(id, '0123');
    guest.send('create', { version: LAN_VERSION, id });
    await guest.get('error', event => event.message.includes('使用中'));
    guest.send('join', { version: LAN_VERSION, id: '0000' });
    await guest.get('error', event => event.message.includes('見つかりません'));
    guest.send('join', { version: LAN_VERSION, id });
    const guestDetails = await guest.get('connected');
    assert.equal(guestDetails.seat, 1);
    host.send('ready', { character: 'yellow-piner' });
    guest.send('select', { character: 'red-palun' });
    await host.get('lobby', e => e.seats[0]?.ready && e.seats[1]?.character === 'red-palun');
    assert.equal(host.events.some(e => e.type === 'start'), false);
    guest.send('ready', { character: 'yellow-piner' });
    const start = await host.get('start');
    assert.deepEqual(await guest.get('start'), start);
    assert.deepEqual(start.characters, ['yellow-piner', 'yellow-piner']);

    await host.get('state', e => e.state.time > 0.09);
    host.send('input', { ...readControls(new Set(['KeyD']), [false, false], 0.24, -0.48), sequence: 1, fighterId: 1 });
    guest.send('input', { ...readControls(new Set(), [true, false], 2.8, -0.32), sequence: 1, fighterId: 0, hp: 0 });
    const moved = await host.get('state', e => e.state.fighters[0].arms[1].extension > 0.2 && e.state.fighters[1].arms[0].extension > 0.2);
    assert.deepEqual(await guest.get('state', e => e.state.time === moved.state.time), moved);
    assert.ok(moved.state.fighters.every(fighter => fighter.grounded && fighter.velocity[1] === 0));
    assert.ok(Math.abs(moved.state.fighters[0].yaw - 0.24) < 1e-9);
    assert.equal(moved.state.fighters[1].hp, 100);
    assert.equal(moved.state.fighters[1].yaw, 2.8);
    assert.deepEqual(moved.state.fighters.map(fighter => fighter.pitch), [-0.48, -0.32]);
    assert.ok(moved.state.fighters[0].arms[0].extension < 0.1 && moved.state.fighters[1].arms[1].extension < 0.1);
    assert.deepEqual(moved.appliedInputs, [1, 1]);
    assert.deepEqual(moved.controls.map(input => input.held), [[false, true], [true, false]]);
    assert.equal(moved.state.fighters[0].arms[1].floorContactEnabled, true);
    assert.equal(moved.state.fighters[1].arms[0].floorContactEnabled, false);
    guest.socket.terminate();
    await host.get('interrupted');
    const stopped = match.time;
    await new Promise(resolve => setTimeout(resolve, 110));
    assert.equal(match.time, stopped);
    guest = await peer();
    guest.send('reconnect', { version: LAN_VERSION, id, token: 'wrong' });
    await guest.get('error');
    guest.send('reconnect', { version: LAN_VERSION, id, token: guestDetails.token });
    await guest.get('reconnected');
    const restored = await host.get('restored');
    assert.deepEqual(await guest.get('restored'), restored);
    assert.equal(restored.state.time, stopped);
    guest.send('pause');
    const initialPause = await host.get('pause');
    const frozen = match.time;
    host.send('resume');
    assert.equal(match.time, frozen);
    guest.send('resume');
    await host.get('resume');

    let sequence = 2, hostSequence = 2;
    let lastPause = initialPause.eventId;
    async function setup(speed, options = {}) {
      guest.send('pause');
      const pause = await host.get('pause', e => e.eventId > lastPause);
      lastPause = pause.eventId;
      contact(match, speed, options);
      guest.send('resume');
      guest.send('input', { ...idleInput(Math.PI), sequence: sequence++ });
    }
    await setup(14, { guard: true });
    const guard = await host.get('combat', e => e.eventId > lastPause && e.report.type === 'guard');
    assert.deepEqual(await guest.get('combat', e => e.eventId === guard.eventId), guard);
    const guarded = await host.get('state', e => e.state.fighters[0].charge === 1 && e.state.fighters[0].guardStunned);
    assert.deepEqual(await guest.get('state', e => e.state.time === guarded.state.time), guarded);
    assert.equal(guarded.state.fighters[1].charge, 0);
    assert.equal(guarded.state.fighters[0].grounded, true);
    assert.equal(guarded.state.fighters[0].velocity[1], 0);
    await host.get('state', e => e.state.time > guarded.state.time + 0.30);
    await setup(26, { guard: true, separation: 1.55 });
    const launchGuard = await host.get('combat', e => e.eventId > lastPause && e.report.type === 'guard');
    assert.equal(launchGuard.report.launched, true, JSON.stringify(launchGuard.report));
    assert.deepEqual(await guest.get('combat', e => e.eventId === launchGuard.eventId), launchGuard);
    const guardFlight = await host.get('state', e => e.state.fighters[0].phase === 'launch' && e.state.fighters[0].knockback?.guarded);
    assert.deepEqual(await guest.get('state', e => e.state.time === guardFlight.state.time), guardFlight);
    assert.equal(guardFlight.state.fighters[0].charge, 4);
    const recovered = await host.get('state', e => e.state.time > guardFlight.state.time && e.state.fighters[0].phase === 'ready');
    await host.get('state', e => e.state.time > recovered.state.time + 0.40);
    await setup(14);
    const strongHit = await host.get('combat', e => e.eventId > lastPause && e.report.type === 'hit'
      && e.report.defender === 0 && chargeForContact(e.report) === STRONG_CHARGE);
    assert.deepEqual(await guest.get('combat', e => e.eventId === strongHit.eventId), strongHit);
    assert.ok(Number.isFinite(strongHit.report.at));
    assert.equal(strongHit.report.launched, true);
    const flying = await host.get('state', e => e.state.time > strongHit.report.at
      && e.state.fighters[0].phase === 'launch' && e.state.fighters[0].velocity[1] > 0.5);
    assert.equal(flying.state.fighters[0].grounded, false);
    assert.deepEqual(await guest.get('state', e => e.state.time === flying.state.time), flying);
    const strong = await host.get('state', e => host.events.indexOf(e) > host.events.indexOf(strongHit));
    assert.deepEqual(await guest.get('state', e => e.state.time === strong.state.time), strong);
    const hits = host.events.slice(0, host.events.indexOf(strong)).filter(e => e.type === 'combat'
      && ['guard', 'hit'].includes(e.report.type) && e.report.defender === 0);
    const charges = new Map();
    for (const { report } of hits) {
      if (!charges.has(report.attackId)) charges.set(report.attackId, chargeForContact(report));
    }
    assert.equal(strong.state.fighters[0].charge, Math.min(4, [...charges.values()].reduce((a, b) => a + b, 0)));
    const gaugeReplica = createReplica(start.characters.map(findCharacter));
    gaugeReplica.push(strong.state, 0, true);
    assert.equal(gaugeReplica.render(0).gauges[0].selected?.id, 'impact');
    assert.equal(gaugeReplica.match.gauges[0].max, 4);
    assert.ok(strong.state.fighters[0].hp < 100);

    match.gauges[1].fill();
    guest.send('input', { ...idleInput(Math.PI), sequence: sequence++, special: true });
    const intro = await host.get('intro');
    assert.deepEqual(await guest.get('intro'), intro);
    assert.equal(intro.seat, 1);
    assert.equal(intro.state.fighters[1].charge, 0);
    await host.get('combat', e => e.report.type === 'special' && e.report.phase === 'reset');
    const upgraded = await host.get('state', e => e.state.fighters[1].arms[1].impactLevel === 1);
    assert.deepEqual(await guest.get('state', e => e.state.time === upgraded.state.time), upgraded);
    assert.equal(upgraded.state.fighters[1].arms[1].fistScale, 1);

    let ko;
    for (let set = 1; set <= 3; set++) {
      match.fighters[0].phase = 'ready';
      match.fighters[0].immuneUntil = 0;
      await setup(14, { lethal: true, separation: 2.45 });
      ko = await host.get('ko', e => !ko || e.eventId > ko.eventId);
      assert.deepEqual(await guest.get('ko', e => e.eventId === ko.eventId), ko);
      assert.equal(ko.state.winner, 1);
      assert.equal(decodeReplay(ko.replay).advance(0).poses.length, 2);
      const score = await host.get('score', e => e.scores[1] === set);
      assert.deepEqual(await guest.get('score', e => e.eventId === score.eventId), score);
      assert.ok(Math.abs(score.startAt - ko.startAt - decodeReplay(ko.replay).duration * 1000) < 0.001);
      assert.equal(score.final, set === 3);
      if (set < 3) {
        const reset = await host.get('start', e => e.set === set + 1);
        assert.ok(reset.startAt >= score.startAt + SET_CELEBRATION_DURATION * 1000);
        assert.deepEqual(reset.state.fighters.map(fighter => [fighter.hp, fighter.charge]), [[100, 0], [100, 0]]);
        assert.equal(reset.state.fighters[1].arms[1].impactLevel, 0);
        const fresh = e => e.state.time > 0.03 && e.state.fighters[0].hp === 100 && e.state.fighters[1].hp === 100;
        const { eventId: resetId } = reset;
        const stateAfterReset = (peer, predicate) => peer.get('state', e => predicate(e) && peer.events.indexOf(e)
          > peer.events.findIndex(message => message.eventId === resetId));
        await stateAfterReset(host, fresh);
        host.send('input', { ...readControls(new Set(['KeyA']), [false, false], 0.1, 0), sequence: hostSequence++ });
        guest.send('input', { ...readControls(new Set(['KeyD']), [false, false], 3, 0), sequence: sequence++ });
        const firstMoves = await stateAfterReset(host, e => e.state.fighters[0].arms[0].extension > 0.2 && e.state.fighters[1].arms[1].extension > 0.2);
        assert.deepEqual(await stateAfterReset(guest, e => e.state.time === firstMoves.state.time), firstMoves);
        host.send('input', { ...idleInput(0), sequence: hostSequence++ });
        guest.send('input', { ...idleInput(Math.PI), sequence: sequence++ });
        await stateAfterReset(host, e => e.state.time > firstMoves.state.time
          && e.state.fighters.every(fighter => fighter.arms.every(arm => arm.extension === 0)));
      }
    }
    const victory = await host.get('victory');
    assert.deepEqual(await guest.get('victory'), victory);
    assert.deepEqual(victory.scores, [0, 3]);
    const scores = host.events.filter(event => event.type === 'score');
    assert.equal(scores.length, 3);
    assert.ok(Math.abs(victory.startAt - scores.at(-1).startAt - SET_CELEBRATION_DURATION * 1000) < 0.001);
    const replay = decodeReplay(ko.replay);
    const frame = replay.advance(replay.duration);
    const rendered = createReplica(start.characters.map(findCharacter));
    rendered.push(ko.state, 0, true);
    const sides = rendered.render(0).fighters;
    const scene = { ...victory, fighters: sides, hit: frame.hit, poses: frame.poses, facing: frame.alternate };
    assert.equal(createVictory(scene).result, 'YOU LOSE');
    assert.equal(createVictory({ ...scene, perspective: 1 }).result, 'YOU WIN');

    guest.send('leave');
    assert.equal((await host.get('disconnected')).seat, 1);
    const nextHost = await peer(), nextGuest = await peer();
    nextHost.send('create', { version: LAN_VERSION, id });
    const next = await nextHost.get('connected');
    nextGuest.send('join', { version: LAN_VERSION, id: next.id });
    await nextGuest.get('connected');
    nextHost.send('leave');
    assert.equal((await nextGuest.get('disconnected')).seat, 0);
  } finally {
    for (const { socket } of connections) socket.terminate();
    await server.close();
  }
});
